/**
 * Reads the two big FLAC files with ffmpeg: probing (length, rate) and sample-accurate slices.
 * A slice is decoded from `from` (input seeking + accurate seek), trimmed to `frames`, and
 * re-encoded as a small standalone FLAC (lossless, ~half the size of WAV) or 16-bit WAV.
 */
import { spawn } from 'node:child_process'
import { stat } from 'node:fs/promises'

export interface AudioInfo {
  sampleRate: number
  channels: number
  /** Length in samples per channel. */
  frames: number
  /** File modification time, used to version cached slices. */
  mtimeMs: number
}

export type SliceFormat = 'flac' | 'wav'

/** [start, end) in samples. */
export type SampleRange = [start: number, end: number]

/** Length of the fade around a silenced range (s), so cuts do not click. Outside the range: nothing of it leaks. */
export const MUTE_FADE_SEC = 0.03

/**
 * Filter silencing `ranges` (samples, relative to the first sample of the filter's input), with a
 * linear fade of `fade` samples outside each range. `null` when there is nothing to silence.
 */
export function muteFilter(ranges: readonly SampleRange[], frames: number, fade: number): string | null {
  const hits = ranges.filter(([a, b]) => b > a && b > -fade && a < frames + fade)
  if (!hits.length) return null
  if (hits.some(([a, b]) => a <= 0 && b >= frames)) return 'volume=0'
  const r = Math.max(1, Math.round(fade))
  // per sample: gain 0 inside [a, b), ramps to 1 over r samples outside it
  const gain = hits.map(([a, b]) => `clip(max((${a})-n\\,n-(${b - 1}))/${r}\\,0\\,1)`).join('*')
  return `aeval=exprs=val(ch)*${gain}:channel_layout=same`
}

/** Runs a command, returns stdout. Rejects with stderr on a non-zero exit. */
function run(cmd: string, args: string[], signal?: AbortSignal): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const child = spawn(cmd, args, { stdio: ['ignore', 'pipe', 'pipe'], signal })
    const out: Buffer[] = []
    const err: Buffer[] = []
    child.stdout.on('data', (b: Buffer) => out.push(b))
    child.stderr.on('data', (b: Buffer) => err.push(b))
    child.on('error', reject)
    child.on('close', (code) => {
      if (code === 0) resolve(Buffer.concat(out))
      else reject(new Error(`${cmd} exited with ${code}: ${Buffer.concat(err).toString().trim()}`))
    })
  })
}

/** Length and format of an audio file. */
export async function probe(ffprobe: string, file: string): Promise<AudioInfo> {
  const { mtimeMs } = await stat(file)
  const json = JSON.parse(
    (
      await run(ffprobe, [
        '-v', 'error',
        '-select_streams', 'a:0',
        '-show_entries', 'stream=sample_rate,channels,duration_ts,time_base,duration:format=duration',
        '-of', 'json',
        file,
      ])
    ).toString(),
  ) as { streams?: Record<string, string | number>[]; format?: { duration?: string } }
  const s = json.streams?.[0]
  if (!s) throw new Error(`${file}: no audio stream`)
  const sampleRate = Number(s.sample_rate)
  const channels = Number(s.channels)
  // FLAC streams use a 1/sampleRate time base, so duration_ts is the exact sample count.
  const exact = s.time_base === `1/${sampleRate}` ? Number(s.duration_ts) : Number.NaN
  const seconds = Number(s.duration ?? json.format?.duration)
  const frames = Number.isFinite(exact) && exact > 0 ? exact : Math.round(seconds * sampleRate)
  if (!(sampleRate > 0 && channels > 0 && frames > 0)) throw new Error(`${file}: cannot read length / rate`)
  return { sampleRate, channels, frames, mtimeMs }
}

/** `frames` stereo samples from `from` (samples), as a standalone FLAC or WAV file, `mute` silenced. */
export async function slice(
  ffmpeg: string,
  file: string,
  info: AudioInfo,
  from: number,
  frames: number,
  format: SliceFormat,
  signal?: AbortSignal,
  /** Silenced parts, in samples relative to `from`. */
  mute: readonly SampleRange[] = [],
): Promise<Buffer> {
  const silence = muteFilter(mute, frames, MUTE_FADE_SEC * info.sampleRate)
  const input = [
    '-v', 'error', '-nostdin',
    '-ss', (from / info.sampleRate).toFixed(9),
    '-i', file,
    '-af', `atrim=end_sample=${frames}${silence ? `,${silence}` : ''}`,
    '-ac', '2',
  ]
  if (format === 'flac') {
    return run(ffmpeg, [...input, '-c:a', 'flac', '-sample_fmt', 's16', '-compression_level', '1', '-f', 'flac', 'pipe:1'], signal)
  }
  const pcm = await run(ffmpeg, [...input, '-c:a', 'pcm_s16le', '-f', 's16le', 'pipe:1'], signal)
  return Buffer.concat([wavHeader(pcm.length, info.sampleRate), pcm])
}

/** 44-byte header of a 16-bit stereo PCM WAV file. */
export function wavHeader(dataBytes: number, sampleRate: number): Buffer {
  const h = Buffer.alloc(44)
  h.write('RIFF', 0)
  h.writeUInt32LE(36 + dataBytes, 4)
  h.write('WAVE', 8)
  h.write('fmt ', 12)
  h.writeUInt32LE(16, 16)
  h.writeUInt16LE(1, 20) // PCM
  h.writeUInt16LE(2, 22)
  h.writeUInt32LE(sampleRate, 24)
  h.writeUInt32LE(sampleRate * 4, 28)
  h.writeUInt16LE(4, 32)
  h.writeUInt16LE(16, 34)
  h.write('data', 36)
  h.writeUInt32LE(dataBytes, 40)
  return h
}

/** Limits concurrent work (ffmpeg processes). */
export function limiter(max: number) {
  let active = 0
  const queue: (() => void)[] = []
  return async function <T>(task: () => Promise<T>): Promise<T> {
    if (active >= max) await new Promise<void>((r) => queue.push(r))
    active++
    try {
      return await task()
    } finally {
      active--
      queue.shift()?.()
    }
  }
}
