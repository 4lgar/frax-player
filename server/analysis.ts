/**
 * Spectrum of each track for the setlist editor:
 * - an overview, one row per second for the whole file, computed once in the background
 *   (ffmpeg decodes to 16 kHz mono, a few minutes for ~2 days of audio) and cached on disk;
 * - details for zoomed-in windows, computed on the fly from a short slice.
 */
import { spawn } from 'node:child_process'
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { AudioInfo } from './audio.ts'
import { aggregate, ANALYSIS_RATE, ROW, SpectrumAnalyzer } from './spectrum.ts'

export type SpectrumStatus =
  | { state: 'running'; progress: number }
  | { state: 'ready'; table: Uint8Array }
  | { state: 'error'; error: string }

/** Decodes `file` (optionally a window) to mono float samples at ANALYSIS_RATE, chunk by chunk. */
async function decode(
  ffmpeg: string,
  file: string,
  onSamples: (s: Float32Array) => void,
  window?: { from: number; duration: number },
  signal?: AbortSignal,
): Promise<void> {
  const seek = window ? ['-ss', window.from.toFixed(3), '-t', window.duration.toFixed(3)] : []
  const args = ['-v', 'error', '-nostdin', ...seek, '-i', file, '-ac', '1', '-ar', String(ANALYSIS_RATE), '-f', 'f32le', 'pipe:1']
  const child = spawn(ffmpeg, args, { stdio: ['ignore', 'pipe', 'pipe'], signal })
  let rest = Buffer.alloc(0)
  const err: Buffer[] = []
  child.stderr.on('data', (b: Buffer) => err.push(b))
  child.stdout.on('data', (chunk: Buffer) => {
    const buf = rest.length ? Buffer.concat([rest, chunk]) : chunk
    const usable = buf.length - (buf.length % 4)
    // Copy into an aligned buffer: Float32Array needs a 4-byte aligned offset.
    const aligned = new Float32Array(usable / 4)
    new Uint8Array(aligned.buffer).set(buf.subarray(0, usable))
    onSamples(aligned)
    rest = Buffer.from(buf.subarray(usable))
  })
  await new Promise<void>((resolve, reject) => {
    child.on('error', reject)
    child.on('close', (code) =>
      code === 0 ? resolve() : reject(new Error(`ffmpeg exited with ${code}: ${Buffer.concat(err).toString().trim()}`)),
    )
  })
}

/** Rows for `buckets` columns over [from, to) seconds of `file`, analysed directly. */
export async function detailSpectrum(
  ffmpeg: string,
  file: string,
  from: number,
  to: number,
  buckets: number,
  signal?: AbortSignal,
): Promise<Uint8Array> {
  const out = new Uint8Array(buckets * ROW)
  const analyzer = new SpectrumAnalyzer(((to - from) * ANALYSIS_RATE) / buckets, (row, i) => {
    if (i < buckets) out.set(row, i * ROW)
  })
  await decode(ffmpeg, file, (s) => analyzer.push(s), { from, duration: to - from }, signal)
  analyzer.end()
  return out
}

export class SpectrumStore {
  private readonly ffmpeg: string
  private readonly cacheDir: string
  private status = new Map<string, { version: string; status: SpectrumStatus }>()
  /** One overview analysis at a time: they are CPU heavy. */
  private queue: Promise<void> = Promise.resolve()
  log: (msg: string) => void = () => {}

  constructor(ffmpeg: string, cacheDir: string) {
    this.ffmpeg = ffmpeg
    this.cacheDir = cacheDir
  }

  /** Status of a track's overview; starts its analysis (or loads the cache) when needed. */
  get(track: string, file: string, info: AudioInfo, version: string): SpectrumStatus {
    const entry = this.status.get(track)
    if (entry?.version === version) return entry.status
    const status: SpectrumStatus = { state: 'running', progress: 0 }
    this.status.set(track, { version, status })
    this.queue = this.queue.then(() => this.build(track, file, info, version))
    return status
  }

  private set(track: string, version: string, status: SpectrumStatus) {
    if (this.status.get(track)?.version === version) this.status.set(track, { version, status })
  }

  private async build(track: string, file: string, info: AudioInfo, version: string): Promise<void> {
    const cache = join(this.cacheDir, `${track}-${version}.spectrum`)
    try {
      const table = new Uint8Array(await readFile(cache))
      this.set(track, version, { state: 'ready', table })
      return
    } catch {
      // not cached yet
    }
    const seconds = Math.ceil(info.frames / info.sampleRate)
    const table = new Uint8Array(seconds * ROW)
    const t0 = Date.now()
    this.log(`spectrum ${track}: analysing ${seconds} s of audio`)
    try {
      const running = { state: 'running' as const, progress: 0 }
      this.set(track, version, running)
      const analyzer = new SpectrumAnalyzer(ANALYSIS_RATE, (row, i) => {
        if (i < seconds) table.set(row, i * ROW)
        running.progress = Math.min(1, (i + 1) / seconds)
      })
      await decode(this.ffmpeg, file, (s) => analyzer.push(s))
      analyzer.end()
      await mkdir(this.cacheDir, { recursive: true })
      await writeFile(`${cache}.part`, table)
      await rename(`${cache}.part`, cache)
      this.set(track, version, { state: 'ready', table })
      this.log(`spectrum ${track}: done in ${Math.round((Date.now() - t0) / 1000)} s`)
    } catch (err) {
      this.set(track, version, { state: 'error', error: (err as Error).message })
      this.log(`spectrum ${track}: ${(err as Error).message}`)
    }
  }
}

export { aggregate }
