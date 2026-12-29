/**
 * Accounts and login sessions.
 * - Roles are nested: an admin is also a moderator and a user, a moderator is also a user.
 * - Passwords: scrypt (node:crypto), stored as "scrypt$N$r$p$salt$hash".
 * - Sessions: a random token in an httpOnly cookie; the database keeps its SHA-256 only.
 *   Looked up on every request (audio slices too), so viewers are cached a few seconds.
 */
import { createHash, randomBytes, scrypt as scryptCb, timingSafeEqual, type ScryptOptions } from 'node:crypto'
import { toSqlTime, type Db } from './db.ts'

export const ROLES = ['user', 'moderator', 'admin'] as const
export type Role = (typeof ROLES)[number]

/** The logged-in account making a request; `null` for anonymous visitors. */
export interface Viewer {
  id: number
  username: string
  displayName: string | null
  role: Role
}

/** True if `viewer` has `role` or a role above it. Anonymous visitors have none. */
export function hasRole(viewer: Viewer | null | undefined, role: Role): boolean {
  return !!viewer && ROLES.indexOf(viewer.role) >= ROLES.indexOf(role)
}

export const isRole = (v: unknown): v is Role => typeof v === 'string' && (ROLES as readonly string[]).includes(v)

// ---------------------------------------------------------------- passwords
const SCRYPT = { N: 16384, r: 8, p: 1 }
const KEY_LEN = 64
export const MIN_PASSWORD = 8

function scrypt(password: string, salt: Buffer, keylen: number, opts: ScryptOptions): Promise<Buffer> {
  return new Promise((resolve, reject) => scryptCb(password, salt, keylen, opts, (err, key) => (err ? reject(err) : resolve(key))))
}

export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16)
  const key = await scrypt(password, salt, KEY_LEN, SCRYPT)
  return `scrypt$${SCRYPT.N}$${SCRYPT.r}$${SCRYPT.p}$${salt.toString('base64')}$${key.toString('base64')}`
}

export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  const [algo, n, r, p, salt, hash] = stored.split('$')
  if (algo !== 'scrypt' || !salt || !hash) return false
  const expected = Buffer.from(hash, 'base64')
  const key = await scrypt(password, Buffer.from(salt, 'base64'), expected.length, { N: Number(n), r: Number(r), p: Number(p) })
  return timingSafeEqual(key, expected)
}

/** Compared against when the username is unknown, so both cases take as long. */
const DUMMY_HASH = hashPassword(randomBytes(12).toString('hex'))

// ---------------------------------------------------------------- sessions
export const SESSION_COOKIE = 'frax_session'
export const SESSION_DAYS = 30
const VIEWER_CACHE_MS = 15_000

const tokenHash = (token: string) => createHash('sha256').update(token).digest()

interface UserRow {
  id: number
  username: string
  display_name: string | null
  role: Role
  password_hash: string
  disabled: number
  pending: number
}
const viewerOf = (r: UserRow): Viewer => ({ id: r.id, username: r.username, displayName: r.display_name, role: r.role })

export class Auth {
  private cache = new Map<string, { at: number; viewer: Viewer | null }>()
  private readonly db: Db

  constructor(db: Db) {
    this.db = db
  }

  /**
   * Checks the credentials; on success opens a session and returns its token. 'pending': right
   * password, but the account (created by sign-up) is not approved yet. A disabled account and
   * a wrong password look the same (null).
   */
  async login(username: string, password: string): Promise<{ token: string; viewer: Viewer } | 'pending' | null> {
    const [row] = await this.db.query<UserRow[]>(
      'SELECT id, username, display_name, role, password_hash, disabled, pending FROM users WHERE username = ?',
      [username],
    )
    const ok = await verifyPassword(password, row?.password_hash ?? (await DUMMY_HASH))
    if (row && ok && row.pending) return 'pending'
    if (!row || !ok || row.disabled) return null
    const token = randomBytes(32).toString('base64url')
    const expires = Date.now() + SESSION_DAYS * 86_400_000
    await this.db.query('INSERT INTO sessions (token_hash, user_id, expires_at) VALUES (?, ?, ?)', [tokenHash(token), row.id, toSqlTime(expires)])
    // now and then, drop the expired sessions
    if (Math.random() < 0.05) await this.db.query('DELETE FROM sessions WHERE expires_at < UTC_TIMESTAMP(3)')
    return { token, viewer: viewerOf(row) }
  }

  async logout(token: string): Promise<void> {
    this.cache.delete(token)
    await this.db.query('DELETE FROM sessions WHERE token_hash = ?', [tokenHash(token)])
  }

  /** The account of a session token (cached briefly), `null` if the session is unknown or expired. */
  async viewer(token: string | undefined): Promise<Viewer | null> {
    if (!token) return null
    const hit = this.cache.get(token)
    if (hit && Date.now() - hit.at < VIEWER_CACHE_MS) return hit.viewer
    const [row] = await this.db.query<UserRow[]>(
      `SELECT u.id, u.username, u.display_name, u.role, u.password_hash, u.disabled, u.pending
         FROM sessions s JOIN users u ON u.id = s.user_id
        WHERE s.token_hash = ? AND s.expires_at > UTC_TIMESTAMP(3) AND u.disabled = 0`,
      [tokenHash(token)],
    )
    const viewer = row ? viewerOf(row) : null
    if (this.cache.size > 5000) this.cache.clear()
    this.cache.set(token, { at: Date.now(), viewer })
    return viewer
  }

  /** After a change of role, password or status: cached viewers are dropped, sessions too if asked. */
  async userChanged(userId: number, { endSessions = false } = {}): Promise<void> {
    this.cache.clear()
    if (endSessions) await this.db.query('DELETE FROM sessions WHERE user_id = ?', [userId])
  }

  /** Creates the first admin from the environment when there is no admin at all. */
  async ensureAdmin(username: string, password: string): Promise<'created' | 'exists' | 'missing'> {
    const [{ n }] = await this.db.query<{ n: number }[]>("SELECT COUNT(*) AS n FROM users WHERE role = 'admin' AND disabled = 0")
    if (n > 0) return 'exists'
    if (!username || !password) return 'missing'
    await this.db.query(
      `INSERT INTO users (username, password_hash, role) VALUES (?, ?, 'admin')
       ON DUPLICATE KEY UPDATE password_hash = VALUES(password_hash), role = 'admin', disabled = 0`,
      [username, await hashPassword(password)],
    )
    return 'created'
  }
}

/** Failed logins per client address: at most `max` in `windowMs`, then 429 until the window ends. */
export function loginThrottle(max = 10, windowMs = 15 * 60_000) {
  const failures = new Map<string, { count: number; until: number }>()
  return {
    blocked(key: string): boolean {
      const f = failures.get(key)
      if (f && f.until < Date.now()) failures.delete(key)
      return (failures.get(key)?.count ?? 0) >= max
    },
    failed(key: string) {
      const f = failures.get(key)
      if (f && f.until >= Date.now()) f.count++
      else failures.set(key, { count: 1, until: Date.now() + windowMs })
      if (failures.size > 10_000) failures.clear()
    },
    succeeded(key: string) {
      failures.delete(key)
    },
  }
}
