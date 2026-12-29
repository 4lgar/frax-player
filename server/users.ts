/**
 * Account management for the admin portal, sign-up by visitors and password change by the
 * account itself. A signed-up account is disabled and pending until approved (manual validation,
 * by a moderator or an admin).
 */
import { hashPassword, isRole, MIN_PASSWORD, verifyPassword, type Auth, type Role } from './auth.ts'
import type { Db } from './db.ts'
import { InputError } from './store.ts'

export interface UserRecord {
  id: number
  username: string
  displayName: string | null
  role: Role
  disabled: boolean
  /** Created by sign-up, waiting for approval (also disabled until then). */
  pending: boolean
  createdAt: string
  /** When it was approved, for an account created by sign-up. */
  approvedAt: string | null
  /** Name of who approved it. */
  approvedBy: string | null
}

const USERNAME = /^[\p{L}\p{N}._@+-]{2,64}$/u

function username(v: unknown): string {
  const u = typeof v === 'string' ? v.trim() : ''
  if (!USERNAME.test(u)) throw new InputError("L'identifiant doit faire 2 à 64 caractères : lettres, chiffres, . _ @ + -")
  return u
}
function displayName(v: unknown): string | null {
  if (v === undefined || v === null) return null
  if (typeof v !== 'string') throw new InputError('Le nom affiché doit être un texte')
  return v.trim().slice(0, 120) || null
}
function password(v: unknown): string {
  if (typeof v !== 'string' || v.length < MIN_PASSWORD) throw new InputError(`Le mot de passe doit faire au moins ${MIN_PASSWORD} caractères`)
  if (v.length > 200) throw new InputError('Mot de passe trop long')
  return v
}
function role(v: unknown): Role {
  if (!isRole(v)) throw new InputError('Rôle inconnu (user, moderator ou admin)')
  return v
}

const duplicate = (err: unknown): never => {
  if ((err as { errno?: number }).errno === 1062) throw new InputError('Cet identifiant existe déjà')
  throw err
}

export class Users {
  private readonly db: Db
  private readonly auth: Auth

  constructor(db: Db, auth: Auth) {
    this.db = db
    this.auth = auth
  }

  async list(): Promise<UserRecord[]> {
    const rows = await this.db.query<
      { id: number; username: string; display_name: string | null; role: Role; disabled: number; pending: number; created_at: string; approved_at: string | null; approver: string | null }[]
    >(
      `SELECT u.id, u.username, u.display_name, u.role, u.disabled, u.pending, u.created_at, u.approved_at,
              COALESCE(a.display_name, a.username) AS approver
         FROM users u LEFT JOIN users a ON a.id = u.approved_by
        ORDER BY u.username`,
    )
    const iso = (s: string) => `${s.replace(' ', 'T')}Z`
    return rows.map((r) => ({
      id: r.id,
      username: r.username,
      displayName: r.display_name,
      role: r.role,
      disabled: !!r.disabled,
      pending: !!r.pending,
      createdAt: iso(r.created_at),
      approvedAt: r.approved_at ? iso(r.approved_at) : null,
      approvedBy: r.approver,
    }))
  }

  /** Sign-up by a visitor: a plain user, disabled and pending until approved. */
  async signup(body: Record<string, unknown>): Promise<void> {
    await this.db
      .query('INSERT INTO users (username, password_hash, role, disabled, pending) VALUES (?, ?, ?, 1, 1)', [
        username(body.username),
        await hashPassword(password(body.password)),
        'user',
      ])
      .catch(duplicate)
  }

  /** Approves a signed-up account: it can log in from now on. */
  async approve(id: number, by: number): Promise<UserRecord> {
    const { affectedRows } = await this.db.query<{ affectedRows: number }>(
      'UPDATE users SET disabled = 0, pending = 0, approved_at = UTC_TIMESTAMP(3), approved_by = ? WHERE id = ? AND pending = 1',
      [by, id],
    )
    if (!affectedRows) throw new InputError('Ce compte n’est pas en attente de validation')
    await this.auth.userChanged(id)
    return (await this.list()).find((u) => u.id === id)!
  }

  /**
   * Deletion by a moderator: only plain user accounts (refusing a sign-up, or removing the author
   * of unwanted comments). Their comments and grants go with them (cascade).
   */
  async removeByModerator(id: number): Promise<void> {
    const { affectedRows } = await this.db.query<{ affectedRows: number }>("DELETE FROM users WHERE id = ? AND role = 'user'", [id])
    if (!affectedRows) throw new InputError('Un modérateur ne peut supprimer que des comptes utilisateur')
    await this.auth.userChanged(id)
  }

  async create(body: Record<string, unknown>): Promise<UserRecord> {
    const values = [username(body.username), displayName(body.displayName), await hashPassword(password(body.password)), role(body.role ?? 'user'), body.disabled === true]
    const { insertId } = await this.db
      .query<{ insertId: number }>('INSERT INTO users (username, display_name, password_hash, role, disabled) VALUES (?, ?, ?, ?, ?)', values)
      .catch(duplicate)
    return (await this.list()).find((u) => u.id === insertId)!
  }

  /** Changes the given fields. An admin cannot demote, disable or delete themself (no lock-out). */
  async update(id: number, body: Record<string, unknown>, by: number): Promise<UserRecord> {
    const sets: string[] = []
    const values: unknown[] = []
    let endSessions = false
    if ('username' in body) sets.push('username = ?'), values.push(username(body.username))
    if ('displayName' in body) sets.push('display_name = ?'), values.push(displayName(body.displayName))
    if ('password' in body && body.password !== '') {
      sets.push('password_hash = ?'), values.push(await hashPassword(password(body.password)))
      endSessions = id !== by
    }
    if ('role' in body) {
      const r = role(body.role)
      if (id === by && r !== 'admin') throw new InputError('Vous ne pouvez pas retirer votre propre rôle admin')
      sets.push('role = ?'), values.push(r)
    }
    if ('disabled' in body) {
      if (id === by && body.disabled) throw new InputError('Vous ne pouvez pas désactiver votre propre compte')
      if (body.disabled !== true) {
        // activating a pending account approves it (MariaDB assigns left to right: before pending = 0)
        sets.push('approved_at = IF(pending = 1, UTC_TIMESTAMP(3), approved_at)', 'approved_by = IF(pending = 1, ?, approved_by)', 'pending = 0')
        values.push(by)
      }
      sets.push('disabled = ?'), values.push(body.disabled === true)
      endSessions ||= body.disabled === true
    }
    if (sets.length) {
      const { affectedRows } = await this.db
        .query<{ affectedRows: number }>(`UPDATE users SET ${sets.join(', ')} WHERE id = ?`, [...values, id])
        .catch(duplicate)
      if (!affectedRows) throw new NotFound()
      await this.auth.userChanged(id, { endSessions })
    }
    const user = (await this.list()).find((u) => u.id === id)
    if (!user) throw new NotFound()
    return user
  }

  async remove(id: number, by: number): Promise<void> {
    if (id === by) throw new InputError('Vous ne pouvez pas supprimer votre propre compte')
    const { affectedRows } = await this.db.query<{ affectedRows: number }>('DELETE FROM users WHERE id = ?', [id])
    if (!affectedRows) throw new NotFound()
    await this.auth.userChanged(id)
  }

  /** The account changes its own password: the current one is required. */
  async changeOwnPassword(id: number, current: unknown, next: unknown): Promise<void> {
    const [row] = await this.db.query<{ password_hash: string }[]>('SELECT password_hash FROM users WHERE id = ?', [id])
    if (!row || typeof current !== 'string' || !(await verifyPassword(current, row.password_hash))) {
      throw new InputError('Mot de passe actuel incorrect')
    }
    await this.db.query('UPDATE users SET password_hash = ? WHERE id = ?', [await hashPassword(password(next)), id])
  }
}

export class NotFound extends Error {
  constructor() {
    super('Compte introuvable')
  }
}
