/**
 * Comments: logged-in users pin a short text to a moment of the recording (seconds since the
 * start, like the sets). Everyone logged in reads them, except inside the sets they cannot listen
 * to; moderators read them all and delete them (or their author's account).
 */
import { fromSqlTime, toSqlTime, type Db } from './db.ts'
import { InputError } from './store.ts'

export const COMMENT_MAX = 1000
/** Upper bound of a comment's moment: far beyond any recording (the length is only known from the audio). */
const AT_MAX = 366 * 86_400

export interface Comment {
  id: number
  /** Seconds since the start of the recording. */
  at: number
  body: string
  /** Display name (or username) of the author. */
  author: string
  userId: number
  createdAt: string
}
/** For moderators: also the author's account. */
export interface AdminComment extends Comment {
  username: string
  role: string
}

interface Row {
  id: number
  user_id: number
  at: string
  body: string
  created_at: string
  username: string
  display_name: string | null
  role: string
}

export class Comments {
  private readonly db: Db
  private readonly origin: number

  constructor(db: Db, startDate: string) {
    this.db = db
    this.origin = Date.parse(startDate)
  }

  async list(): Promise<AdminComment[]> {
    const rows = await this.db.query<Row[]>(
      `SELECT c.id, c.user_id, c.at, c.body, c.created_at, u.username, u.display_name, u.role
         FROM comments c JOIN users u ON u.id = c.user_id
        ORDER BY c.at, c.id`,
    )
    return rows.map((r) => ({
      id: r.id,
      at: (fromSqlTime(r.at) - this.origin) / 1000,
      body: r.body,
      author: r.display_name || r.username,
      userId: r.user_id,
      createdAt: `${r.created_at.replace(' ', 'T')}Z`,
      username: r.username,
      role: r.role,
    }))
  }

  async add(userId: number, input: { at?: unknown; body?: unknown }): Promise<number> {
    const at = input.at
    if (typeof at !== 'number' || !Number.isFinite(at) || at < 0 || at > AT_MAX) {
      throw new InputError('Moment du commentaire invalide')
    }
    const body = typeof input.body === 'string' ? input.body.trim() : ''
    if (!body) throw new InputError('Le commentaire est vide')
    if ([...body].length > COMMENT_MAX) throw new InputError(`Commentaire trop long (${COMMENT_MAX} caractères au plus)`)
    const { insertId } = await this.db.query<{ insertId: number }>('INSERT INTO comments (user_id, at, body) VALUES (?, ?, ?)', [
      userId,
      toSqlTime(this.origin + at * 1000),
      body,
    ])
    return insertId
  }

  async remove(id: number): Promise<boolean> {
    const { affectedRows } = await this.db.query<{ affectedRows: number }>('DELETE FROM comments WHERE id = ?', [id])
    return affectedRows > 0
  }
}
