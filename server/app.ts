/**
 * HTTP API + static client:
 *   GET /api/config                               recording start, offset, rate, length, track versions
 *   GET /api/setlist                              [{ name, start, end, color? }] in seconds since the start
 *   PUT /api/setlist                              save it (Bearer SETLIST_TOKEN when set)
 *   GET /api/audio/:track?from=&frames=&format=   slice of a track (samples), FLAC (default) or WAV
 *   GET /api/spectrum/:track?from=&to=&buckets=   spectrum rows (see spectrum.ts), 202 while analysing
 *   GET /api/export?from=&to=&mode=&ambiance=&line=&name=   a range as one stereo FLAC download
 *   GET /*                                        built client (dist/), when present
 */
import { existsSync } from 'node:fs'
import { stat } from 'node:fs/promises'
import { join } from 'node:path'
import fastifyStatic from '@fastify/static'
import Fastify, { type FastifyInstance } from 'fastify'
import { limiter, probe, slice, type AudioInfo, type SliceFormat } from './audio.ts'
import { TRACKS, type Config, type TrackName } from './config.ts'
import { contentDisposition, exportFileName, exportFrames, exportStream, type ExportInput, type ExportMode } from './export.ts'
import { aggregate, detailSpectrum, SpectrumStore } from './analysis.ts'
import { parseSetlist, serializeSetlist, setlistReader, writeSetlist } from './setlist.ts'
import { BANDS, ROW } from './spectrum.ts'

/** Upper bound for one audio request (60 s at 48 kHz), to keep responses small. */
const MAX_FRAMES = 48_000 * 60
const MAX_BUCKETS = 4000
/** Windows up to this length (s) are analysed directly when the overview (1 row / s) is too coarse. */
const MAX_DETAIL_SECONDS = 20 * 60
/** Longest export (s): a set, not the whole recording. */
const MAX_EXPORT_SECONDS = 12 * 3600
/** Highest gain accepted for an export track (+12 dB, the top of the faders is lower). */
const MAX_EXPORT_GAIN = 4
/** Exports running at once (each one is an ffmpeg encoding for a minute or so); others wait. */
const MAX_EXPORTS = 2

export interface PlayerConfig {
  startDate: string
  utcOffsetMinutes: number
  sampleRate: number
  /** Length of the longest track, in samples. */
  frames: number
  /** Same, in seconds. */
  duration: number
  /** Per track: length and a version that changes when the file is replaced (cache key of slices). */
  tracks: { name: TrackName; frames: number; version: string }[]
  /** How the setlist can be saved: freely, or with a token. */
  setlistAuth: 'open' | 'token'
}

export function buildApp(config: Config, opts: { logger?: boolean } = {}): FastifyInstance {
  const app = Fastify({ logger: opts.logger ?? false })
  const readSetlist = setlistReader(config.setlistFile, config.startDate)
  const limit = limiter(config.maxSlicers)
  const limitExports = limiter(MAX_EXPORTS)
  const spectra = new SpectrumStore(config.ffmpeg, config.cacheDir)
  spectra.log = (msg) => app.log.info(msg)
  const versionOf = (i: AudioInfo) => String(Math.round(i.mtimeMs))

  // Probing is cached per file and redone when the file changes (replaced in the volume).
  const probes = new Map<TrackName, { mtimeMs: number; info: Promise<AudioInfo> }>()
  const fileOf = (track: TrackName) => join(config.audioDir, config.files[track])
  async function info(track: TrackName): Promise<AudioInfo> {
    const { mtimeMs } = await stat(fileOf(track))
    let entry = probes.get(track)
    if (entry?.mtimeMs !== mtimeMs) {
      entry = { mtimeMs, info: probe(config.ffprobe, fileOf(track)) }
      entry.info.catch(() => probes.delete(track))
      probes.set(track, entry)
    }
    return entry.info
  }

  app.get('/api/config', async (_req, reply) => {
    let infos: AudioInfo[]
    try {
      infos = await Promise.all(TRACKS.map(info))
    } catch (err) {
      app.log.error(err)
      return reply.code(503).send({ error: `Audio files unavailable: ${(err as Error).message}` })
    }
    const sampleRate = infos[0]!.sampleRate
    if (infos.some((i) => i.sampleRate !== sampleRate)) {
      return reply.code(500).send({ error: 'Both tracks must have the same sample rate' })
    }
    const frames = Math.max(...infos.map((i) => i.frames))
    const body: PlayerConfig = {
      startDate: config.startDate,
      utcOffsetMinutes: config.utcOffsetMinutes,
      sampleRate,
      frames,
      duration: frames / sampleRate,
      tracks: TRACKS.map((name, i) => ({ name, frames: infos[i]!.frames, version: versionOf(infos[i]!) })),
      setlistAuth: config.setlistToken ? 'token' : 'open',
    }
    // Starts (or resumes from the cache) the spectrum analyses the editor will need.
    TRACKS.forEach((t, i) => spectra.get(t, fileOf(t), infos[i]!, versionOf(infos[i]!)))
    return reply.header('Cache-Control', 'no-cache').send(body)
  })

  app.get('/api/setlist', async (_req, reply) => {
    try {
      return reply.header('Cache-Control', 'no-cache').send(await readSetlist())
    } catch (err) {
      app.log.error(err)
      return reply.code(500).send({ error: `Invalid setlist: ${(err as Error).message}` })
    }
  })

  app.put('/api/setlist', { bodyLimit: 1 << 20 }, async (req, reply) => {
    if (config.setlistToken && req.headers.authorization !== `Bearer ${config.setlistToken}`) {
      return reply.code(401).send({ error: 'Token required to save the setlist' })
    }
    let entries
    try {
      entries = parseSetlist(req.body, config.startDate)
    } catch (err) {
      return reply.code(400).send({ error: (err as Error).message })
    }
    try {
      await writeSetlist(config.setlistFile, serializeSetlist(entries, config.startDate, config.utcOffsetMinutes))
    } catch (err) {
      app.log.error(err)
      return reply.code(500).send({ error: `Cannot write the setlist: ${(err as Error).message}` })
    }
    app.log.info(`setlist saved: ${entries.length} sets`)
    return reply.send(await readSetlist())
  })

  app.get<{ Params: { track: string }; Querystring: Record<string, string | undefined> }>(
    '/api/spectrum/:track',
    { logLevel: 'warn' },
    async (req, reply) => {
      const track = req.params.track as TrackName
      if (!TRACKS.includes(track)) return reply.code(404).send({ error: `Unknown track ${req.params.track}` })
      const from = Number(req.query.from)
      const to = Number(req.query.to)
      const buckets = Number(req.query.buckets)
      if (!(from >= 0 && to > from) || !Number.isInteger(buckets) || buckets < 1 || buckets > MAX_BUCKETS) {
        return reply.code(400).send({ error: `need 0 <= from < to, buckets in [1, ${MAX_BUCKETS}]` })
      }
      let audio: AudioInfo
      try {
        audio = await info(track)
      } catch (err) {
        return reply.code(503).send({ error: `Audio file unavailable: ${(err as Error).message}` })
      }
      const duration = audio.frames / audio.sampleRate
      const end = Math.min(to, duration)
      if (end <= from) return reply.code(416).send({ error: 'from is past the end of the track' })
      const send = (rows: Uint8Array, immutable: boolean) =>
        reply
          .header('Content-Type', 'application/octet-stream')
          .header('X-Spectrum-Bands', String(BANDS))
          .header('Cache-Control', immutable && req.query.v ? 'public, max-age=31536000, immutable' : 'no-cache')
          .send(Buffer.from(rows.buffer, rows.byteOffset, rows.byteLength))

      if ((end - from) / buckets < 1 && end - from <= MAX_DETAIL_SECONDS) {
        const abort = new AbortController()
        reply.raw.on('close', () => !reply.raw.writableFinished && abort.abort())
        try {
          const n = Math.max(1, Math.round((buckets * (end - from)) / (to - from)))
          const rows = await limit(() => detailSpectrum(config.ffmpeg, fileOf(track), from, end, n, abort.signal))
          return send(padRows(rows, buckets), true)
        } catch (err) {
          if (abort.signal.aborted) return reply
          app.log.error(err)
          return reply.code(500).send({ error: (err as Error).message })
        }
      }
      const status = spectra.get(track, fileOf(track), audio, versionOf(audio))
      if (status.state === 'running') return reply.code(202).header('Cache-Control', 'no-cache').send({ status: 'pending', progress: status.progress })
      if (status.state === 'error') return reply.code(500).send({ error: `Spectrum analysis failed: ${status.error}` })
      const n = Math.max(1, Math.round((buckets * (end - from)) / (to - from)))
      return send(padRows(aggregate(status.table, from, end, n), buckets), true)
    },
  )

  app.get<{ Params: { track: string }; Querystring: Record<string, string | undefined> }>(
    '/api/audio/:track',
    // Called every few seconds by each listener: only problems are logged.
    { logLevel: 'warn' },
    async (req, reply) => {
      const track = req.params.track as TrackName
      if (!TRACKS.includes(track)) return reply.code(404).send({ error: `Unknown track ${req.params.track}` })
      const from = Number(req.query.from)
      const frames = Number(req.query.frames)
      const format: SliceFormat = req.query.format === 'wav' ? 'wav' : 'flac'
      if (!Number.isInteger(from) || from < 0 || !Number.isInteger(frames) || frames < 1 || frames > MAX_FRAMES) {
        return reply.code(400).send({ error: `from must be an integer >= 0, frames in [1, ${MAX_FRAMES}]` })
      }
      let audio: AudioInfo
      try {
        audio = await info(track)
      } catch (err) {
        return reply.code(503).send({ error: `Audio file unavailable: ${(err as Error).message}` })
      }
      const count = Math.min(frames, audio.frames - from)
      if (count <= 0) return reply.code(416).send({ error: 'from is past the end of the track' })

      // Stops ffmpeg when the client gives up (seek, pause) before the slice is ready.
      const abort = new AbortController()
      reply.raw.on('close', () => !reply.raw.writableFinished && abort.abort())
      try {
        const body = await limit(() =>
          abort.signal.aborted
            ? Promise.reject(new Error('aborted'))
            : slice(config.ffmpeg, fileOf(track), audio, from, count, format, abort.signal),
        )
        return reply
          .header('Content-Type', format === 'flac' ? 'audio/flac' : 'audio/wav')
          // Slices never change for a given file version (the client passes it as `v`).
          .header('Cache-Control', req.query.v ? 'public, max-age=31536000, immutable' : 'no-cache')
          .send(body)
      } catch (err) {
        if (abort.signal.aborted) return reply
        app.log.error(err)
        return reply.code(500).send({ error: (err as Error).message })
      }
    },
  )

  app.get<{ Querystring: Record<string, string | undefined> }>('/api/export', async (req, reply) => {
    const q = req.query
    const mode = q.mode as ExportMode
    const from = Number(q.from)
    const to = Number(q.to)
    if (mode !== 'line' && mode !== 'mix') return reply.code(400).send({ error: 'mode must be line or mix' })
    if (!(from >= 0 && to > from && to - from <= MAX_EXPORT_SECONDS)) {
      return reply.code(400).send({ error: `need 0 <= from < to, at most ${MAX_EXPORT_SECONDS} s` })
    }
    const gains: Record<TrackName, number> = { ambiance: 0, line: 1 }
    if (mode === 'mix') {
      for (const t of TRACKS) {
        const g = Number(q[t] ?? 1)
        if (!(g >= 0 && g <= MAX_EXPORT_GAIN)) return reply.code(400).send({ error: `${t} gain must be in [0, ${MAX_EXPORT_GAIN}]` })
        gains[t] = g
      }
    }
    let infos: AudioInfo[]
    try {
      infos = await Promise.all(TRACKS.map(info))
    } catch (err) {
      return reply.code(503).send({ error: `Audio files unavailable: ${(err as Error).message}` })
    }
    const sampleRate = infos[0]!.sampleRate
    const start = Math.round(from * sampleRate)
    const frames = Math.round(to * sampleRate) - start
    const inputs: ExportInput[] = []
    TRACKS.forEach((t, i) => {
      const count = Math.min(frames, infos[i]!.frames - start)
      if (gains[t] > 0 && count > 0) inputs.push({ file: fileOf(t), gain: gains[t], frames: count })
    })
    if (!inputs.length) return reply.code(416).send({ error: 'Nothing to export (silent or past the end)' })

    const name = (q.name ?? '').slice(0, 120)
    const localStart = new Date(Date.parse(config.startDate) + from * 1000 + config.utcOffsetMinutes * 60_000)
    const fileName = exportFileName(localStart.toISOString().slice(0, 10), name, mode)
    const job = {
      from: start,
      sampleRate,
      inputs,
      metadata: { title: `${name || 'Set'} (${mode === 'line' ? 'line' : 'mix'})`, album: 'FRAX', date: localStart.toISOString().slice(0, 10) },
    }

    // The slot is held until the download ends; the client leaving kills ffmpeg.
    const abort = new AbortController()
    reply.raw.on('close', () => abort.abort())
    await limitExports(async () => {
      if (abort.signal.aborted) return
      const stream = exportStream(config.ffmpeg, job, abort.signal)
      const ended = new Promise<void>((resolve) => stream.on('close', resolve))
      stream.on('error', (err) => !abort.signal.aborted && app.log.error(err))
      app.log.info(`export ${fileName}: ${(exportFrames(job) / sampleRate).toFixed(0)} s`)
      void reply
        .header('Content-Type', 'audio/flac')
        .header('Content-Disposition', contentDisposition(fileName))
        .header('Cache-Control', 'no-store')
        .send(stream)
      await ended
    })
    return reply
  })

  if (existsSync(join(config.staticDir, 'index.html'))) {
    app.register(fastifyStatic, { root: config.staticDir, wildcard: false })
    // Single page: anything that is not an API route or a file gets the page.
    app.setNotFoundHandler((req, reply) =>
      req.method === 'GET' && !req.url.startsWith('/api/')
        ? reply.header('Cache-Control', 'no-cache').sendFile('index.html')
        : reply.code(404).send({ error: 'Not found' }),
    )
  }

  return app
}

/** Rows for the requested range; the part past the end of the track stays silent. */
function padRows(rows: Uint8Array, buckets: number): Uint8Array {
  if (rows.length >= buckets * ROW) return rows
  const out = new Uint8Array(buckets * ROW)
  out.set(rows)
  return out
}
