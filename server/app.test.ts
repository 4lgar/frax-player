// @vitest-environment node
/**
 * API tests on two short generated FLAC files (needs ffmpeg / ffprobe on the PATH) and the test
 * database TEST_DATABASE_URL (emptied here; `docker compose up -d db` creates it). Skipped without it.
 */
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { buildApp, prepareDb } from './app.ts'
import { loadConfig } from './config.ts'
import { createDb, type Db } from './db.ts'

const DB_URL = process.env.TEST_DATABASE_URL ?? ''
const SR = 44100
/** A click in the generated files: 0.5 in mono, upmixed to stereo at −3 dB. */
const CLICK = 11585

const dir = mkdtempSync(join(tmpdir(), 'frax-app-'))
const audioDir = join(dir, 'audio')
let app: ReturnType<typeof buildApp>
let db: Db

/** `seconds` of stereo audio, with a click every second (so offsets are checkable). */
function makeFlac(file: string, seconds: number) {
  execFileSync('ffmpeg', [
    '-v', 'error', '-y',
    '-f', 'lavfi', '-i', `aevalsrc='if(lt(mod(n\\,${SR})\\,10)\\,0.5\\,0)':s=${SR}:d=${seconds}`,
    '-ac', '2', '-c:a', 'flac', '-sample_fmt', 's16', file,
  ])
}

/** Left channel of a WAV or FLAC payload. */
function left(payload: Buffer, name: string): Int16Array {
  const out = join(dir, name)
  writeFileSync(out, payload)
  const raw = execFileSync('ffmpeg', ['-v', 'error', '-i', out, '-f', 's16le', '-ac', '2', '-'])
  const pcm = new Int16Array(raw.buffer, raw.byteOffset, raw.length / 2)
  return pcm.filter((_, i) => i % 2 === 0)
}
/** Level of the click at each second of a decoded slice starting at 0. */
const clicks = (l: Int16Array) => Array.from({ length: Math.ceil(l.length / SR) }, (_, s) => l[s * SR] ?? 0)

/** Cookie of a logged-in session. */
async function login(username: string, password: string): Promise<string> {
  const res = await app.inject({ method: 'POST', url: '/api/auth/login', payload: { username, password } })
  expect(res.statusCode).toBe(200)
  const cookie = res.cookies.find((c) => c.name === 'frax_session')!
  expect(cookie.httpOnly).toBe(true)
  return `frax_session=${cookie.value}`
}
const as = (cookie: string | undefined, url: string, method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE' = 'GET', payload?: unknown) =>
  app.inject({ method, url, headers: cookie ? { cookie } : {}, ...(payload === undefined ? {} : { payload: payload as object }) })

let admin: string
let moderator: string
let alice: string
let bob: string
let ids: Record<string, number> = {}

describe.skipIf(!DB_URL)('API (database)', () => {
  beforeAll(async () => {
    mkdirSync(audioDir)
    makeFlac(join(audioDir, 'amb.flac'), 4)
    makeFlac(join(audioDir, 'line.flac'), 5)
    // legacy file: imported once, as public sets
    writeFileSync(join(dir, 'setlist.json'), JSON.stringify([{ name: 'Mira', start: '2025-08-08T16:30:01.500+02:00', end: 3.5 }]))
    db = createDb(DB_URL)
    const conn = await db.getConnection()
    await conn.query('SET FOREIGN_KEY_CHECKS = 0')
    for (const t of ['comments', 'set_access', 'sessions', 'redactions', 'sets', 'users', 'schema_migrations']) await conn.query(`DROP TABLE IF EXISTS ${t}`)
    await conn.query('SET FOREIGN_KEY_CHECKS = 1')
    await conn.release()
    const config = loadConfig({
      AUDIO_DIR: audioDir,
      AMBIANCE_FILE: 'amb.flac',
      SETLIST_FILE: join(dir, 'setlist.json'),
      CACHE_DIR: join(dir, 'cache'),
      STATIC_DIR: join(dir, 'none'),
      ADMIN_USERNAME: 'root',
      ADMIN_PASSWORD: 'root-password',
    })
    await prepareDb(config, db, () => undefined)
    app = buildApp(config, { db })
    admin = await login('root', 'root-password')
    for (const [username, role] of [['modo', 'moderator'], ['alice', 'user'], ['bob', 'user']] as const) {
      const res = await as(admin, '/api/admin/users', 'POST', { username, password: `${username}-password`, role })
      expect(res.statusCode).toBe(201)
      ids[username] = res.json().id
    }
    moderator = await login('modo', 'modo-password')
    alice = await login('alice', 'alice-password')
    bob = await login('bob', 'bob-password')
  })
  afterAll(async () => {
    await app?.close()
    await db?.end()
  })

  describe('sessions and roles', () => {
    it('anonymous: no account, no ambiance, the line of the public sets', async () => {
      const body = (await as(undefined, '/api/session')).json()
      expect(body.user).toBeNull()
      expect(body.tracks.map((t: { access: string }) => t.access)).toEqual(['none', 'partial'])
    })

    it('refuses bad credentials', async () => {
      const bad = await app.inject({ method: 'POST', url: '/api/auth/login', payload: { username: 'alice', password: 'nope' } })
      expect(bad.statusCode).toBe(401)
      expect((await app.inject({ method: 'POST', url: '/api/auth/login', payload: {} })).statusCode).toBe(400)
    })

    it('nests the roles: admin ⊃ moderator ⊃ user', async () => {
      expect((await as(alice, '/api/session')).json().user).toMatchObject({ username: 'alice', role: 'user' })
      expect((await as(alice, '/api/admin/redactions')).statusCode).toBe(403)
      expect((await as(undefined, '/api/admin/redactions')).statusCode).toBe(401)
      expect((await as(moderator, '/api/admin/redactions')).statusCode).toBe(200)
      expect((await as(moderator, '/api/admin/users')).statusCode).toBe(200) // to approve sign-ups
      expect((await as(moderator, '/api/admin/users', 'POST', { username: 'zed', password: 'zed-password' })).statusCode).toBe(403)
      expect((await as(admin, '/api/admin/redactions')).statusCode).toBe(200)
      expect((await as(admin, '/api/admin/users')).statusCode).toBe(200)
    })

    it('logout ends the session', async () => {
      const cookie = await login('bob', 'bob-password')
      await as(cookie, '/api/auth/logout', 'POST')
      expect((await as(cookie, '/api/session')).json().user).toBeNull()
    })
  })

  describe('users', () => {
    it('validates accounts and protects the admin from locking themself out', async () => {
      expect((await as(admin, '/api/admin/users', 'POST', { username: 'alice', password: 'whatever1' })).statusCode).toBe(400)
      expect((await as(admin, '/api/admin/users', 'POST', { username: 'x y', password: 'whatever1' })).statusCode).toBe(400)
      expect((await as(admin, '/api/admin/users', 'POST', { username: 'carl', password: 'short' })).statusCode).toBe(400)
      const me = (await as(admin, '/api/session')).json().user.id
      expect((await as(admin, `/api/admin/users/${me}`, 'PATCH', { role: 'user' })).statusCode).toBe(400)
      expect((await as(admin, `/api/admin/users/${me}`, 'DELETE')).statusCode).toBe(400)
    })

    it('disabling an account ends its sessions', async () => {
      const res = await as(admin, '/api/admin/users', 'POST', { username: 'carl', password: 'carl-password' })
      const carl = await login('carl', 'carl-password')
      await as(admin, `/api/admin/users/${res.json().id}`, 'PATCH', { disabled: true })
      expect((await as(carl, '/api/session')).json().user).toBeNull()
      expect((await app.inject({ method: 'POST', url: '/api/auth/login', payload: { username: 'carl', password: 'carl-password' } })).statusCode).toBe(401)
      expect((await as(admin, `/api/admin/users/${res.json().id}`, 'DELETE')).statusCode).toBe(204)
    })

    it('sign-up: pending until a moderator approves it; moderators may refuse, not edit', async () => {
      const signup = (username: string, password = `${username}-password`) =>
        app.inject({ method: 'POST', url: '/api/auth/signup', payload: { username, password } })
      const tryLogin = (username: string) =>
        app.inject({ method: 'POST', url: '/api/auth/login', payload: { username, password: `${username}-password` } })
      expect((await signup('dora')).statusCode).toBe(201)
      expect((await signup('dora')).statusCode).toBe(400) // taken
      expect((await signup('x', 'short')).statusCode).toBe(400)
      const pending = await tryLogin('dora')
      expect(pending.statusCode).toBe(403)
      expect(pending.json().error).toContain('attente')
      // wrong password: no hint that the account exists
      expect((await app.inject({ method: 'POST', url: '/api/auth/login', payload: { username: 'dora', password: 'nope-nope' } })).statusCode).toBe(401)

      const list = (await as(moderator, '/api/admin/users')).json()
      const dora = list.find((u: { username: string }) => u.username === 'dora')
      expect(dora).toMatchObject({ role: 'user', disabled: true, pending: true, approvedAt: null })
      expect((await as(alice, `/api/admin/users/${dora.id}/approve`, 'POST')).statusCode).toBe(403)
      expect((await as(moderator, `/api/admin/users/${dora.id}`, 'PATCH', { role: 'admin' })).statusCode).toBe(403)
      const approved = await as(moderator, `/api/admin/users/${dora.id}/approve`, 'POST')
      expect(approved.json()).toMatchObject({ disabled: false, pending: false, approvedBy: 'modo' })
      expect((await as(moderator, `/api/admin/users/${dora.id}/approve`, 'POST')).statusCode).toBe(400) // not pending any more
      expect((await tryLogin('dora')).statusCode).toBe(200)
      // a moderator deletes plain user accounts only
      expect((await as(moderator, `/api/admin/users/${ids.root ?? 1}`, 'DELETE')).statusCode).toBe(400)
      await signup('eve')
      const eve = (await as(moderator, '/api/admin/users')).json().find((u: { username: string }) => u.username === 'eve')
      expect((await as(moderator, `/api/admin/users/${eve.id}`, 'DELETE')).statusCode).toBe(204)
      // an admin activating a pending account approves it
      await signup('fred')
      const fred = (await as(admin, '/api/admin/users')).json().find((u: { username: string }) => u.username === 'fred')
      expect((await as(admin, `/api/admin/users/${fred.id}`, 'PATCH', { disabled: false })).json()).toMatchObject({ pending: false, approvedBy: 'root' })
      for (const u of [dora, fred]) await as(admin, `/api/admin/users/${u.id}`, 'DELETE')
    })

    it('an account changes its own password with the current one', async () => {
      expect((await as(bob, '/api/account/password', 'POST', { current: 'nope', password: 'new-password' })).statusCode).toBe(400)
      expect((await as(bob, '/api/account/password', 'POST', { current: 'bob-password', password: 'bob-password2' })).statusCode).toBe(204)
      bob = await login('bob', 'bob-password2')
    })
  })

  describe('setlist and access', () => {
    it('imported the legacy setlist.json once, as public', async () => {
      const sets = (await as(admin, '/api/admin/setlist')).json()
      expect(sets).toEqual([{ id: expect.any(Number), name: 'Mira', start: 1.5, end: 3.5, listenScope: 'public', downloadScope: 'public', grants: [] }])
      ids.mira = sets[0].id
    })

    it('saves sets, scopes and grants (admins only)', async () => {
      const payload = [
        { id: ids.mira, name: 'Mira', start: 1.5, end: 3.5, listenScope: 'public', downloadScope: 'private', grants: [{ userId: ids.alice, listen: true, download: true }] },
        { name: 'Brume', start: 3.5, end: 5, color: '#2EC4B6', grants: [{ userId: ids.bob, listen: true, download: false }] },
      ]
      expect((await as(moderator, '/api/admin/setlist', 'PUT', payload)).statusCode).toBe(403)
      const res = await as(admin, '/api/admin/setlist', 'PUT', payload)
      expect(res.statusCode).toBe(200)
      const saved = res.json()
      expect(saved[1]).toMatchObject({ name: 'Brume', color: '#2ec4b6', listenScope: 'private', downloadScope: 'private', grants: [{ userId: ids.bob, listen: true, download: false }] })
      ids.brume = saved[1].id
      expect((await as(admin, '/api/admin/setlist', 'PUT', [{ name: 'X', start: 0, end: 1, grants: [{ userId: 99999, listen: true }] }])).statusCode).toBe(400)
      expect((await as(admin, '/api/admin/setlist', 'PUT', [{ name: 'X', start: 2, end: 1 }])).statusCode).toBe(400)
    })

    it('validates the scopes, accepts the older public flags, opens members sets to every account', async () => {
      const before = (await as(admin, '/api/admin/setlist')).json()
      const put = (set: object) => as(admin, '/api/admin/setlist', 'PUT', [{ name: 'X', start: 0, end: 1, ...set }])
      expect((await put({ listenScope: 'friends' })).statusCode).toBe(400)
      // download wider than listen: listen follows
      expect((await put({ listenScope: 'private', downloadScope: 'members' })).json()[0]).toMatchObject({ listenScope: 'members', downloadScope: 'members' })
      expect((await put({ publicListen: true })).json()[0]).toMatchObject({ listenScope: 'public', downloadScope: 'private' })
      await put({ listenScope: 'members' })
      const rights = async (cookie?: string) => (await as(cookie, '/api/setlist')).json()[0].canListen
      expect([await rights(), await rights(alice), await rights(bob)]).toEqual([false, true, true])
      // back to the setlist of the other tests
      const restored = await as(admin, '/api/admin/setlist', 'PUT', before.map(({ id: _, ...set }: { id: number }) => set))
      expect(restored.statusCode).toBe(200)
      for (const set of restored.json()) ids[set.name.toLowerCase()] = set.id
    })

    it('gives every viewer the sets with their own rights', async () => {
      const rights = async (cookie?: string) =>
        (await as(cookie, '/api/setlist')).json().map((s: { name: string; canListen: boolean; canDownload: boolean }) => [s.name, s.canListen, s.canDownload])
      expect(await rights()).toEqual([['Mira', true, false], ['Brume', false, false]])
      expect(await rights(alice)).toEqual([['Mira', true, true], ['Brume', false, false]])
      expect(await rights(bob)).toEqual([['Mira', true, false], ['Brume', true, false]])
      expect(await rights(moderator)).toEqual([['Mira', true, true], ['Brume', true, true]])
    })
  })

  describe('comments', () => {
    it('logged-in users comment; they read all but those inside sets closed to them', async () => {
      const sets = (await as(moderator, '/api/setlist')).json() as { name: string; start: number; end: number }[]
      const mira = sets.find((s) => s.name === 'Mira')!
      const brume = sets.find((s) => s.name === 'Brume')!
      expect((await as(undefined, '/api/comments')).statusCode).toBe(401)
      expect((await as(undefined, '/api/comments', 'POST', { at: mira.start, body: 'hi' })).statusCode).toBe(401)
      expect((await as(alice, '/api/comments', 'POST', { at: mira.start, body: '   ' })).statusCode).toBe(400)
      expect((await as(alice, '/api/comments', 'POST', { at: -1, body: 'x' })).statusCode).toBe(400)
      expect((await as(alice, '/api/comments', 'POST', { at: mira.start, body: 'x'.repeat(1001) })).statusCode).toBe(400)
      const created = await as(alice, '/api/comments', 'POST', { at: mira.start + 0.5, body: '  Quel début !  ' })
      expect(created.statusCode).toBe(201)
      expect(created.json()).toMatchObject({ at: mira.start + 0.5, body: 'Quel début !', author: 'alice' })
      await as(bob, '/api/comments', 'POST', { at: (brume.start + brume.end) / 2, body: 'Dans la brume' })

      const bodies = async (cookie: string) => (await as(cookie, '/api/comments')).json().map((c: { body: string }) => c.body)
      expect(await bodies(alice)).toEqual(['Quel début !']) // Brume is closed to alice
      expect(await bodies(bob)).toEqual(['Quel début !', 'Dans la brume'])
      expect(await bodies(moderator)).toEqual(['Quel début !', 'Dans la brume'])
      expect((await as(alice, '/api/comments')).json()[0].username).toBeUndefined()

      // moderation
      expect((await as(alice, '/api/admin/comments')).statusCode).toBe(403)
      const all = (await as(moderator, '/api/admin/comments')).json()
      expect(all.map((c: { username: string }) => c.username)).toEqual(['alice', 'bob'])
      expect((await as(moderator, `/api/admin/comments/${all[0].id}`, 'DELETE')).statusCode).toBe(204)
      expect((await as(moderator, `/api/admin/comments/${all[0].id}`, 'DELETE')).statusCode).toBe(404)
      expect(await bodies(bob)).toEqual(['Dans la brume'])

      // deleting the author deletes their comments
      const res = await as(admin, '/api/admin/users', 'POST', { username: 'troll', password: 'troll-password' })
      const troll = await login('troll', 'troll-password')
      await as(troll, '/api/comments', 'POST', { at: mira.start, body: 'spam' })
      expect((await as(moderator, '/api/admin/comments')).json()).toHaveLength(2)
      expect((await as(moderator, `/api/admin/users/${ids.modo}`, 'DELETE')).statusCode).toBe(400) // not a plain user
      expect((await as(moderator, `/api/admin/users/${res.json().id}`, 'DELETE')).statusCode).toBe(204)
      expect((await as(moderator, '/api/admin/comments')).json().map((c: { body: string }) => c.body)).toEqual(['Dans la brume'])
      expect((await as(troll, '/api/comments')).statusCode).toBe(401) // sessions gone too
    })
  })

  describe('audio', () => {
    it('GET /api/config gives rate, length and track versions', async () => {
      const body = (await as(undefined, '/api/config')).json()
      expect(body).toMatchObject({ startDate: '2025-08-08T16:30:00+02:00', utcOffsetMinutes: 120, sampleRate: SR, frames: 5 * SR, duration: 5 })
      expect(body.tracks.map((t: { name: string; frames: number }) => [t.name, t.frames])).toEqual([['ambiance', 4 * SR], ['line', 5 * SR]])
    })

    it('returns sample-accurate WAV slices', async () => {
      const res = await as(moderator, '/api/audio/line?from=44095&frames=1000&format=wav')
      expect(res.headers['content-type']).toBe('audio/wav')
      const pcm = new Int16Array(res.rawPayload.buffer.slice(res.rawPayload.byteOffset + 44, res.rawPayload.byteOffset + res.rawPayload.length))
      expect(pcm.length).toBe(2000)
      expect(pcm.findIndex((v) => v !== 0) / 2).toBe(5) // the click at sample 44100
    })

    it('line: silence outside the sets the viewer may hear', async () => {
      const url = `/api/audio/line?from=0&frames=${5 * SR}&format=wav`
      // anonymous: Mira (1.5–3.5 s) only
      expect(clicks(left((await as(undefined, url)).rawPayload, 'anon.wav'))).toEqual([0, 0, CLICK, CLICK, 0])
      // bob: Mira (public) + Brume (granted, 3.5–5 s)
      expect(clicks(left((await as(bob, url)).rawPayload, 'bob.wav'))).toEqual([0, 0, CLICK, CLICK, CLICK])
      expect(clicks(left((await as(moderator, url)).rawPayload, 'modo.wav'))).toEqual([CLICK, CLICK, CLICK, CLICK, CLICK])
    })

    it('ambiance: none for anonymous, redacted for users, whole for moderators', async () => {
      const save = await as(moderator, '/api/admin/redactions', 'PUT', [{ start: 0.5, end: 1.5, note: 'phone call' }])
      expect(save.statusCode).toBe(200)
      expect(save.json()).toEqual([{ id: expect.any(Number), start: 0.5, end: 1.5, note: 'phone call' }])
      expect((await as(alice, '/api/admin/redactions', 'PUT', [])).statusCode).toBe(403)

      const url = `/api/audio/ambiance?from=0&frames=${4 * SR}&format=wav`
      expect((await as(undefined, url)).statusCode).toBe(401)
      expect(clicks(left((await as(alice, url)).rawPayload, 'alice-amb.wav'))).toEqual([CLICK, 0, CLICK, CLICK])
      expect(clicks(left((await as(admin, url)).rawPayload, 'admin-amb.wav'))).toEqual([CLICK, CLICK, CLICK, CLICK])
    })

    it('slices are cacheable only under the access key of the viewer', async () => {
      const key = (await as(alice, '/api/session')).json().tracks[0].key
      const url = (k: string) => `/api/audio/ambiance?from=0&frames=100&v=1&k=${k}`
      expect((await as(alice, url(key))).headers['cache-control']).toBe('private, max-age=31536000, immutable')
      expect((await as(alice, url('full'))).headers['cache-control']).toBe('private, no-cache')
    })

    it('rejects bad audio requests', async () => {
      expect((await as(admin, '/api/audio/drums?from=0&frames=10')).statusCode).toBe(404)
      expect((await as(admin, '/api/audio/line?from=-1&frames=10')).statusCode).toBe(400)
      expect((await as(admin, '/api/audio/line?from=0&frames=99999999')).statusCode).toBe(400)
      expect((await as(admin, '/api/audio/line?from=999999999&frames=10')).statusCode).toBe(416)
    })
  })

  describe('export', () => {
    function decode(payload: Buffer, name: string) {
      const out = join(dir, name)
      writeFileSync(out, payload)
      const declared = Number(execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'stream=duration_ts', '-of', 'csv=p=0', out]).toString())
      return { declared, left: left(payload, name) }
    }

    it('follows the download rights of the set', async () => {
      const url = (set: number) => `/api/export?set=${set}&mode=line`
      expect((await as(undefined, url(ids.mira!))).statusCode).toBe(401) // public listen only
      expect((await as(bob, url(ids.brume!))).statusCode).toBe(403) // granted listen only
      expect((await as(undefined, '/api/export?set=99999&mode=line')).statusCode).toBe(404)
      const res = await as(alice, url(ids.mira!))
      expect(res.statusCode).toBe(200)
      expect(res.headers['content-disposition']).toContain(`filename="FRAX 2025-08-08 Mira (line).flac"`)
      const { declared, left: l } = decode(res.rawPayload, 'line-export.flac')
      expect(l.length).toBe(2 * SR)
      expect(declared).toBe(l.length)
      expect(l.findIndex((v) => v !== 0)).toBe(SR / 2) // the click at 2 s
      expect(l[SR / 2]).toBe(CLICK)
    })

    it('mixes with the gains; the ambiance keeps its redactions for users', async () => {
      // a set over the redaction (0.5–1.5 s), granted to alice
      const sets = (await as(admin, '/api/admin/setlist')).json()
      sets.push({ name: 'Early', start: 0, end: 2, grants: [{ userId: ids.alice, listen: true, download: true }] })
      const early = (await as(admin, '/api/admin/setlist', 'PUT', sets)).json().find((s: { name: string }) => s.name === 'Early').id
      const url = `/api/export?set=${early}&mode=mix&ambiance=0.5&line=0.25`
      const user = decode((await as(alice, url)).rawPayload, 'mix-user.flac').left
      expect(user[0]).toBeCloseTo(CLICK * 0.75, -1)
      expect(user[SR]).toBeCloseTo(CLICK * 0.25, -1) // ambiance redacted at 1 s: line only
      const modo = decode((await as(moderator, url)).rawPayload, 'mix-modo.flac').left
      expect(modo[SR]).toBeCloseTo(CLICK * 0.75, -1)
      expect((await as(alice, `/api/export?set=${early}&mode=mix&line=9`)).statusCode).toBe(400)
      expect((await as(alice, `/api/export?set=${early}&mode=wav`)).statusCode).toBe(400)
    })

    it("cuts the ambiance during the sets a user cannot hear", async () => {
      // Early (0–2 s) is alice's only; bob hears Mira (1.5–3.5 s), so Early is cut for him up to 1.5 s
      const url = `/api/audio/ambiance?from=0&frames=${4 * SR}&format=wav`
      expect(clicks(left((await as(bob, url)).rawPayload, 'bob-amb.wav'))).toEqual([0, 0, CLICK, CLICK])
      expect(clicks(left((await as(alice, url)).rawPayload, 'alice-amb2.wav'))).toEqual([CLICK, 0, CLICK, CLICK])
    })
  })

  describe('spectrum', () => {
    it('is for moderators; answers 202 while analysing, then the overview rows', async () => {
      expect((await as(alice, '/api/spectrum/line?from=0&to=5&buckets=5')).statusCode).toBe(403)
      let res = await as(moderator, '/api/spectrum/line?from=0&to=5&buckets=5')
      for (let i = 0; i < 100 && res.statusCode === 202; i++) {
        await new Promise((r) => setTimeout(r, 50))
        res = await as(moderator, '/api/spectrum/line?from=0&to=5&buckets=5')
      }
      expect(res.statusCode).toBe(200)
      expect(res.headers['x-spectrum-bands']).toBe('32')
      expect(res.rawPayload.length).toBe(5 * 33)
      for (let r = 0; r < 5; r++) expect(res.rawPayload[r * 33]).toBeGreaterThan(200)
      expect(readdirSync(join(dir, 'cache')).some((f) => f.startsWith('line-'))).toBe(true)
    })

    it('analyses zoomed-in windows directly, and pads past the end', async () => {
      const res = await as(moderator, '/api/spectrum/ambiance?from=3.5&to=4.5&buckets=10')
      expect(res.statusCode).toBe(200)
      const peaks = Array.from({ length: 10 }, (_, i) => res.rawPayload[i * 33]!)
      expect(peaks.slice(5).every((p) => p === 0)).toBe(true)
      expect((await as(moderator, '/api/spectrum/line?from=0&to=1&buckets=0')).statusCode).toBe(400)
    })
  })
})
