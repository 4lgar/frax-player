/**
 * Export of a range (a set) as one stereo FLAC file, streamed while ffmpeg encodes it:
 * - `line`: the line track as recorded;
 * - `mix`: ambiance + line summed with the listener's gains (what the player plays).
 *
 * The FLAC muxer cannot seek back on a pipe, so its STREAMINFO says "length unknown".
 * The exact length is known here: `fixFlacLength` writes it into the header as it streams by,
 * so players show the duration and can seek.
 */
import { spawn } from 'node:child_process'
import { PassThrough, Transform, type Readable, type TransformCallback } from 'node:stream'
import { muteFilter, MUTE_FADE_SEC, type SampleRange } from './audio.ts'

export type ExportMode = 'line' | 'mix'

export interface ExportInput {
  file: string
  /** Linear gain applied to this track (1 = as recorded). */
  gain: number
  /** Samples of this track from `from` (already clamped to its length). */
  frames: number
  /** Silenced parts (redactions), in samples relative to `from`. */
  mute?: SampleRange[]
}

export interface ExportJob {
  from: number
  sampleRate: number
  inputs: ExportInput[]
  /** Tags written in the file. */
  metadata?: Record<string, string>
}

/** Length of the export in samples: the longest input (shorter ones end in silence). */
export const exportFrames = (job: ExportJob) => Math.max(0, ...job.inputs.map((i) => i.frames))

/** ffmpeg arguments writing the export as FLAC on stdout. */
export function exportArgs(job: ExportJob): string[] {
  const seek = (job.from / job.sampleRate).toFixed(9)
  const args = ['-v', 'error', '-nostdin']
  for (const i of job.inputs) args.push('-ss', seek, '-i', i.file)
  const chains = job.inputs.map((i, k) => {
    const gain = i.gain === 1 ? '' : `,volume=${i.gain.toFixed(6)}:precision=float`
    const silence = muteFilter(i.mute ?? [], i.frames, MUTE_FADE_SEC * job.sampleRate)
    return `[${k}:a]atrim=end_sample=${i.frames},aformat=channel_layouts=stereo${silence ? `,${silence}` : ''}${gain}[a${k}]`
  })
  const mix =
    job.inputs.length === 1
      ? 'anull'
      : `${job.inputs.map((_, k) => `[a${k}]`).join('')}amix=inputs=${job.inputs.length}:normalize=0:duration=longest:dropout_transition=0`
  const filter =
    job.inputs.length === 1 ? `${chains[0]!.replace(/\[a0\]$/, '[out]')}` : `${chains.join(';')};${mix}[out]`
  args.push('-filter_complex', filter, '-map', '[out]', '-ac', '2')
  for (const [k, v] of Object.entries(job.metadata ?? {})) args.push('-metadata', `${k}=${v}`)
  args.push('-c:a', 'flac', '-sample_fmt', 's16', '-compression_level', '5', '-f', 'flac', 'pipe:1')
  return args
}

/**
 * Starts ffmpeg and returns the FLAC stream (header fixed). The process is killed when `signal`
 * aborts; an ffmpeg failure destroys the stream with its stderr.
 */
export function exportStream(ffmpeg: string, job: ExportJob, signal: AbortSignal): Readable {
  const out = new PassThrough()
  const child = spawn(ffmpeg, exportArgs(job), { stdio: ['ignore', 'pipe', 'pipe'], signal })
  const err: Buffer[] = []
  child.stderr.on('data', (b: Buffer) => err.push(b))
  child.on('error', (e) => out.destroy(e))
  child.on('close', (code) => {
    if (code !== 0 && !signal.aborted) out.destroy(new Error(`ffmpeg exited with ${code}: ${Buffer.concat(err).toString().trim()}`))
  })
  child.stdout.pipe(fixFlacLength(exportFrames(job))).pipe(out)
  return out
}

/** Bytes before the end of STREAMINFO's "total samples" field: "fLaC" + block header + 18. */
const HEADER_BYTES = 4 + 4 + 18

/** Writes `frames` into the "total samples" field (36 bits) of the FLAC STREAMINFO block. */
export function fixFlacLength(frames: number): Transform {
  let head: Buffer | null = Buffer.alloc(0)
  return new Transform({
    transform(chunk: Buffer, _enc, done: TransformCallback) {
      if (!head) return done(null, chunk)
      head = Buffer.concat([head, chunk])
      if (head.length < HEADER_BYTES) return done()
      const buf = head
      head = null
      if (buf.toString('latin1', 0, 4) === 'fLaC' && (buf[4]! & 0x7f) === 0) {
        // STREAMINFO at byte 8: total samples = low 4 bits of byte 13, then bytes 14..17
        buf[8 + 13] = (buf[8 + 13]! & 0xf0) | (Math.floor(frames / 2 ** 32) & 0x0f)
        buf.writeUInt32BE(frames % 2 ** 32, 8 + 14)
      }
      done(null, buf)
    },
    flush(done) {
      done(null, head && head.length ? head : undefined)
    },
  })
}

/** `FRAX 2025-08-08 Mira Solenne (line).flac`, safe on every file system. */
export function exportFileName(date: string, name: string, mode: ExportMode): string {
  const clean = name.replace(/[\\/:*?"<>|\u0000-\u001f]+/g, ' ').replace(/\s+/g, ' ').trim() || 'set'
  return `FRAX ${date} ${clean} (${mode === 'line' ? 'line' : 'mix'}).flac`
}

/** Content-Disposition with an ASCII fallback and the UTF-8 name (RFC 6266 / 5987). */
export function contentDisposition(fileName: string): string {
  const ascii = fileName.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^\x20-\x7e]|["\\%]/g, '_')
  return `attachment; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(fileName).replace(/['()]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`)}`
}
