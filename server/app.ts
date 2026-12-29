/**
 * HTTP API + static client. Access rules: see access.ts (who hears what) and auth.ts (roles).
 *   GET  /api/config                              recording start, offset, rate, length, track versions
 *   GET  /api/session                             the logged-in account (or null) and what it hears of each track
 *   POST /api/auth/login | /api/auth/logout       open / close a session (httpOnly cookie)
 *   POST /api/auth/signup                         create an account, pending until approved by a moderator
 *   POST /api/account/password                    change one's own password
 *   GET  /api/setlist                             [{ id, name, start, end, color?, canListen, canDownload }]
 *   GET  /api/audio/:track?from=&frames=&format=&v=&k=   slice of a track (silenced where not allowed)
 *   GET  /api/export?set=&mode=&ambiance=&line=   a set as one stereo FLAC download
 *   GET  /api/spectrum/:track?from=&to=&buckets=  spectrum rows (moderators, for the editors)
 *   admin portal:
 *   GET/PUT /api/admin/setlist                    sets with their listen / download scopes and grants (admins)
 *   GET/PUT /api/admin/redactions                 redactions of the ambiance (moderators)
 *   GET /api/admin/users, POST …/:id/approve      accounts, approval of sign-ups (moderators)
 *   POST /api/admin/users, PATCH …/:id            create, edit accounts (admins)
 *   DELETE /api/admin/users/:id                   delete (admins; moderators: plain user accounts only)
 *   GET/POST /api/comments                        comments pinned to moments (logged-in users)
 *   GET /api/admin/comments, DELETE …/:id         all comments, with their authors (moderators)
 *   GET  /*                                       built client (dist/), when present
 */
import { existsSync } from 'node:fs'
import { stat } from 'node:fs/promises'
import { join } from 'node:path'
import fastifyCookie from '@fastify/cookie'
import fastifyStatic from '@fastify/static'
import Fastify, { type FastifyInstance, type FastifyReply, type FastifyRequest } from 'fastify'
import { mutedRanges, rangesInWindow, setRights, trackAccess, type TrackAccess } from './access.ts'
import { limiter, MUTE_FADE_SEC, probe, slice, type AudioInfo, type SliceFormat } from './audio.ts'
import { Auth, hasRole, loginThrottle, SESSION_COOKIE, SESSION_DAYS, type Role, type Viewer } from './auth.ts'
import { TRACKS, type Config, type TrackName } from './config.ts'
import { migrate, type Db } from './db.ts'
import { contentDisposition, exportFileName, exportFrames, exportStream, type ExportInput, type ExportMode } from './export.ts'
import { aggregate, detailSpectrum, SpectrumStore } from './analysis.ts'
import { BANDS, ROW } from './spectrum.ts'
import { Comments, type Comment } from './comments.ts'
import { InputError, parseRedactionInputs, parseSetInputs, Store, type Snapshot } from './store.ts'
import { NotFound, Users } from './users.ts'

/** Upper bound for one audio request (60 s at 48 kHz), to keep responses small. */
const MAX_FRAMES = 48_000 * 60
const MAX_BUCKETS = 4000
/** Windows up to this length (s) are analysed directly when the overview (1 row / s) is too coarse. */
const MAX_DETAIL_SECONDS = 20 * 60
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
}

export interface Session {
  user: Viewer | null
  tracks: TrackAccess[]
}

/** A set as a viewer sees it on the clock: every set is shown, the rights say what they can do. */
export interface PublicSet {
  id: number
  name: string
  start: number
  end: number
  color?: string
  canListen: boolean
  canDownload: boolean
}

declare module 'fastify' {
  interface FastifyRequest {
    viewer: Viewer | null
  }
}

export function buildApp(config: Config, opts: { db: Db; logger?: boolean }): FastifyInstance {
  const app = Fastify({ logger: opts.logger ?? false, trustProxy: config.trustProxy })
  const auth = new Auth(opts.db)
  const store = new Store(opts.db, config.startDate)
  const users = new Users(opts.db, auth)
  const comments = new Comments(opts.db, config.startDate)
  const throttle = loginThrottle()
  /** Sign-ups per client address: 5 an hour. */
  const signups = loginThrottle(5, 60 * 60_000)
  const limit = limiter(config.maxSlicers)
  const limitExports = limiter(MAX_EXPORTS)
  const spectra = new SpectrumStore(config.ffmpeg, config.cacheDir)
  spectra.log = (msg) => app.log.info(msg)
  const versionOf = (i: AudioInfo) => String(Math.round(i.mtimeMs))

  app.register(fastifyCookie)
  app.decorateRequest('viewer', null)
  app.addHook('onRequest', async (req) => {
    if (req.url.startsWith('/api/')) req.viewer = await auth.viewer(req.cookies[SESSION_COOKIE])
  })
  app.setErrorHandler((err, req, reply) => {
    if (err instanceof InputError) return reply.code(400).send({ error: err.message })
    if (err instanceof NotFound) return reply.code(404).send({ error: err.message })
    const status = (err as { statusCode?: number }).statusCode ?? 500
    if (status >= 500) req.log.error(err)
    return reply.code(status).send({ error: (err as Error).message })
  })

  /** preHandler: 401 for anonymous visitors, 403 below `role`. */
  const requireRole = (role: Role) => async (req: FastifyRequest, reply: FastifyReply) => {
    if (!req.viewer) return reply.code(401).send({ error: 'Connexion requise' })
    if (!hasRole(req.viewer, role)) return reply.code(403).send({ error: 'Accès refusé' })
  }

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

  const session = (viewer: Viewer | null, data: Snapshot): Session => ({
    user: viewer,
    tracks: TRACKS.map((t) => trackAccess(t, viewer, data)),
  })

  // ---------------------------------------------------------------- recording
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
    }
    // Starts (or resumes from the cache) the spectrum analyses the editors will need.
    TRACKS.forEach((t, i) => spectra.get(t, fileOf(t), infos[i]!, versionOf(infos[i]!)))
    return reply.header('Cache-Control', 'no-cache').send(body)
  })

  // ---------------------------------------------------------------- session
  const sessionCookie = { path: '/', httpOnly: true, sameSite: 'lax', secure: 'auto' } as const

  app.get('/api/session', async (req, reply) =>
    reply.header('Cache-Control', 'private, no-store').send(session(req.viewer, await store.snapshot())),
  )

  app.post<{ Body: { username?: unknown; password?: unknown } }>('/api/auth/login', async (req, reply) => {
    const { username, password } = req.body ?? {}
    if (typeof username !== 'string' || typeof password !== 'string' || !username || !password) {
      return reply.code(400).send({ error: 'Identifiant et mot de passe requis' })
    }
    if (throttle.blocked(req.ip)) return reply.code(429).send({ error: 'Trop de tentatives, réessayez dans un quart d’heure' })
    const result = await auth.login(username.trim(), password)
    if (result === 'pending') {
      return reply.code(403).send({ error: 'Votre compte est en attente de validation (manuelle, par un modérateur)' })
    }
    if (!result) {
      throttle.failed(req.ip)
      return reply.code(401).send({ error: 'Identifiant ou mot de passe incorrect' })
    }
    throttle.succeeded(req.ip)
    app.log.info(`login: ${result.viewer.username} (${result.viewer.role})`)
    return reply
      .setCookie(SESSION_COOKIE, result.token, { ...sessionCookie, maxAge: SESSION_DAYS * 86_400 })
      .header('Cache-Control', 'private, no-store')
      .send(session(result.viewer, await store.snapshot()))
  })

  app.post<{ Body: Record<string, unknown> }>('/api/auth/signup', async (req, reply) => {
    if (signups.blocked(req.ip)) return reply.code(429).send({ error: 'Trop de comptes créés depuis cette adresse, réessayez plus tard' })
    await users.signup(req.body ?? {})
    signups.failed(req.ip) // counts the sign-up
    app.log.info(`sign-up: ${String(req.body?.username).trim()} (pending)`)
    return reply.code(201).send({ status: 'pending' })
  })

  app.post('/api/auth/logout', async (req, reply) => {
    const token = req.cookies[SESSION_COOKIE]
    if (token) await auth.logout(token)
    return reply.clearCookie(SESSION_COOKIE, sessionCookie).send(session(null, await store.snapshot()))
  })

  app.post<{ Body: { current?: unknown; password?: unknown } }>(
    '/api/account/password',
    { preHandler: requireRole('user') },
    async (req, reply) => {
      await users.changeOwnPassword(req.viewer!.id, req.body?.current, req.body?.password)
      return reply.code(204).send()
    },
  )

  // ---------------------------------------------------------------- setlist
  app.get('/api/setlist', async (req, reply) => {
    const { sets } = await store.snapshot()
    const body: PublicSet[] = sets.map((s) => {
      const rights = setRights(s, req.viewer)
      return { id: s.id, name: s.name, start: s.start, end: s.end, ...(s.color ? { color: s.color } : {}), canListen: rights.listen, canDownload: rights.download }
    })
    return reply.header('Cache-Control', 'private, no-cache').send(body)
  })

  // ---------------------------------------------------------------- comments
  /** The comments a viewer reads: all for moderators, else none inside the sets they cannot listen to. */
  async function visibleComments(viewer: Viewer): Promise<Comment[]> {
    const [all, { sets }] = await Promise.all([comments.list(), store.snapshot()])
    const closed = sets.filter((s) => !setRights(s, viewer).listen)
    return all
      .filter((c) => !closed.some((s) => c.at >= s.start && c.at < s.end))
      .map(({ id, at, body, author, userId, createdAt }) => ({ id, at, body, author, userId, createdAt }))
  }
  app.get('/api/comments', { preHandler: requireRole('user') }, async (req, reply) =>
    reply.header('Cache-Control', 'private, no-store').send(await visibleComments(req.viewer!)),
  )
  app.post<{ Body: { at?: unknown; body?: unknown } }>('/api/comments', { preHandler: requireRole('user') }, async (req, reply) => {
    const id = await comments.add(req.viewer!.id, req.body ?? {})
    const created = (await comments.list()).find((c) => c.id === id)!
    const { username: _u, role: _r, ...comment } = created
    return reply.code(201).send(comment)
  })
  app.get('/api/admin/comments', { preHandler: requireRole('moderator') }, async (_req, reply) =>
    reply.header('Cache-Control', 'no-store').send(await comments.list()),
  )
  app.delete<{ Params: { id: string } }>('/api/admin/comments/:id', { preHandler: requireRole('moderator') }, async (req, reply) => {
    if (!(await comments.remove(Number(req.params.id)))) throw new NotFound()
    return reply.code(204).send()
  })

  // ---------------------------------------------------------------- admin portal
  app.get('/api/admin/setlist', { preHandler: requireRole('admin') }, async (_req, reply) =>
    reply.header('Cache-Control', 'no-store').send((await store.snapshot()).sets),
  )
  app.put('/api/admin/setlist', { preHandler: requireRole('admin'), bodyLimit: 1 << 20 }, async (req, reply) => {
    const { sets } = await store.saveSets(parseSetInputs(req.body, config.startDate))
    app.log.info(`setlist saved by ${req.viewer!.username}: ${sets.length} sets`)
    return reply.send(sets)
  })

  app.get('/api/admin/redactions', { preHandler: requireRole('moderator') }, async (_req, reply) =>
    reply.header('Cache-Control', 'no-store').send((await store.snapshot()).redactions),
  )
  app.put('/api/admin/redactions', { preHandler: requireRole('moderator'), bodyLimit: 1 << 20 }, async (req, reply) => {
    const { redactions } = await store.saveRedactions(parseRedactionInputs(req.body, config.startDate), req.viewer!.id)
    app.log.info(`redactions saved by ${req.viewer!.username}: ${redactions.length}`)
    return reply.send(redactions)
  })

  app.get('/api/admin/users', { preHandler: requireRole('moderator') }, async (_req, reply) =>
    reply.header('Cache-Control', 'no-store').send(await users.list()),
  )
  app.post<{ Body: Record<string, unknown> }>('/api/admin/users', { preHandler: requireRole('admin') }, async (req, reply) =>
    reply.code(201).send(await users.create(req.body ?? {})),
  )
  app.patch<{ Params: { id: string }; Body: Record<string, unknown> }>(
    '/api/admin/users/:id',
    { preHandler: requireRole('admin') },
    async (req, reply) => reply.send(await users.update(Number(req.params.id), req.body ?? {}, req.viewer!.id)),
  )
  app.post<{ Params: { id: string } }>('/api/admin/users/:id/approve', { preHandler: requireRole('moderator') }, async (req, reply) => {
    const user = await users.approve(Number(req.params.id), req.viewer!.id)
    app.log.info(`account ${user.username} approved by ${req.viewer!.username}`)
    return reply.send(user)
  })
  app.delete<{ Params: { id: string } }>('/api/admin/users/:id', { preHandler: requireRole('moderator') }, async (req, reply) => {
    // admins delete any account (but their own); moderators plain user accounts (sign-ups, authors of comments)
    if (hasRole(req.viewer, 'admin')) await users.remove(Number(req.params.id), req.viewer!.id)
    else await users.removeByModerator(Number(req.params.id))
    return reply.code(204).send()
  })

  // ---------------------------------------------------------------- spectrum (editors only)
  app.get<{ Params: { track: string }; Querystring: Record<string, string | undefined> }>(
    '/api/spectrum/:track',
    { logLevel: 'warn', preHandler: requireRole('moderator') },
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
          .header('Cache-Control', immutable && req.query.v ? 'private, max-age=31536000, immutable' : 'private, no-cache')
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

  // ---------------------------------------------------------------- audio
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
      const data = await store.snapshot()
      const muted = mutedRanges(track, req.viewer, data)
      if (muted === 'all') return reply.code(req.viewer ? 403 : 401).send({ error: `No access to the ${track} track` })
      let audio: AudioInfo
      try {
        audio = await info(track)
      } catch (err) {
        return reply.code(503).send({ error: `Audio file unavailable: ${(err as Error).message}` })
      }
      const count = Math.min(frames, audio.frames - from)
      if (count <= 0) return reply.code(416).send({ error: 'from is past the end of the track' })
      const fade = Math.round(MUTE_FADE_SEC * audio.sampleRate)
      const mute = rangesInWindow(muted, audio.sampleRate, from, count, fade)

      // Stops ffmpeg when the client gives up (seek, pause) before the slice is ready.
      const abort = new AbortController()
      reply.raw.on('close', () => !reply.raw.writableFinished && abort.abort())
      try {
        const body = await limit(() =>
          abort.signal.aborted
            ? Promise.reject(new Error('aborted'))
            : slice(config.ffmpeg, fileOf(track), audio, from, count, format, abort.signal, mute),
        )
        // A slice never changes for a given file version (`v`) and access key (`k`, what this
        // viewer hears): then the browser may keep it. Per viewer, so never in shared caches.
        const cacheable = req.query.v && req.query.k === trackAccess(track, req.viewer, data).key
        return reply
          .header('Content-Type', format === 'flac' ? 'audio/flac' : 'audio/wav')
          .header('Cache-Control', cacheable ? 'private, max-age=31536000, immutable' : 'private, no-cache')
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
    if (mode !== 'line' && mode !== 'mix') return reply.code(400).send({ error: 'mode must be line or mix' })
    const data = await store.snapshot()
    const set = data.sets.find((s) => s.id === Number(q.set))
    if (!set) return reply.code(404).send({ error: 'Unknown set' })
    if (!setRights(set, req.viewer).download) {
      return reply.code(req.viewer ? 403 : 401).send({ error: 'This set cannot be downloaded with your access' })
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
    const start = Math.round(set.start * sampleRate)
    const frames = Math.round(set.end * sampleRate) - start
    const fade = Math.round(MUTE_FADE_SEC * sampleRate)
    const inputs: ExportInput[] = []
    TRACKS.forEach((t, i) => {
      const count = Math.min(frames, infos[i]!.frames - start)
      if (!(gains[t] > 0 && count > 0)) return
      // The set itself may be downloaded: the line is whole; the ambiance keeps its redactions.
      const muted = t === 'line' ? [] : mutedRanges(t, req.viewer, data)
      if (muted === 'all') return
      inputs.push({ file: fileOf(t), gain: gains[t], frames: count, mute: rangesInWindow(muted, sampleRate, start, count, fade) })
    })
    if (!inputs.length) return reply.code(416).send({ error: 'Nothing to export (silent or past the end)' })

    const localStart = new Date(Date.parse(config.startDate) + set.start * 1000 + config.utcOffsetMinutes * 60_000)
    const fileName = exportFileName(localStart.toISOString().slice(0, 10), set.name, mode)
    const job = {
      from: start,
      sampleRate,
      inputs,
      metadata: { title: `${set.name} (${mode === 'line' ? 'line' : 'mix'})`, album: 'FRAX', date: localStart.toISOString().slice(0, 10) },
    }

    // The slot is held until the download ends; the client leaving kills ffmpeg.
    const abort = new AbortController()
    reply.raw.on('close', () => abort.abort())
    await limitExports(async () => {
      if (abort.signal.aborted) return
      const stream = exportStream(config.ffmpeg, job, abort.signal)
      const ended = new Promise<void>((resolve) => stream.on('close', resolve))
      stream.on('error', (err) => !abort.signal.aborted && app.log.error(err))
      app.log.info(`export ${fileName} by ${req.viewer?.username ?? 'anonymous'}: ${(exportFrames(job) / sampleRate).toFixed(0)} s`)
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

/**
 * Opens the database and brings it up to date: migrations, first admin, one-time import of the
 * legacy setlist.json. Called once at startup, before buildApp.
 */
export async function prepareDb(config: Config, db: Db, log: (msg: string) => void): Promise<void> {
  const applied = await migrate(db)
  if (applied.length) log(`database migrations applied: ${applied.join(', ')}`)
  const admin = await new Auth(db).ensureAdmin(config.adminUsername, config.adminPassword)
  if (admin === 'created') log(`admin account "${config.adminUsername}" created`)
  if (admin === 'missing') log('no admin account yet: set ADMIN_USERNAME and ADMIN_PASSWORD, then restart')
  const imported = await new Store(db, config.startDate).importLegacy(config.setlistFile, config.startDate)
  if (imported) log(`${imported} sets imported from ${config.setlistFile} (public)`)
}
