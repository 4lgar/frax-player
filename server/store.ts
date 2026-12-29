/**
 * The setlist (sets, who may listen / download them, and per-user grants) and the redactions of the ambiance,
 * in the database. Read on nearly every request (audio slices check access), so a snapshot is
 * kept in memory: refreshed after each save here, and every SNAPSHOT_MS for edits made elsewhere.
 * Times are seconds since START_DATE here, UTC datetimes in the database.
 */
import { readFile } from 'node:fs/promises'
import { fromSqlTime, toSqlTime, transaction, type Db } from './db.ts'
import { parseEntry, parseSetlist, secondsOf } from './setlist.ts'

const SNAPSHOT_MS = 30_000

/** Who may listen to / download a set beyond its grants: nobody, logged-in accounts, everyone. */
export const SCOPES = ['private', 'members', 'public'] as const
export type Scope = (typeof SCOPES)[number]
const isScope = (v: unknown): v is Scope => typeof v === 'string' && (SCOPES as readonly string[]).includes(v)
/** The wider of two scopes. */
export const widest = (a: Scope, b: Scope): Scope => (SCOPES.indexOf(a) >= SCOPES.indexOf(b) ? a : b)

export interface Grant {
  userId: number
  listen: boolean
  download: boolean
}

export interface SetRecord {
  id: number
  name: string
  start: number
  end: number
  color?: string
  /** Listening, beyond the grants. Never narrower than `downloadScope` (download implies listen). */
  listenScope: Scope
  /** Downloading, beyond the grants. */
  downloadScope: Scope
  grants: Grant[]
}

export interface Redaction {
  id: number
  start: number
  end: number
  note?: string
}

export interface Snapshot {
  sets: SetRecord[]
  redactions: Redaction[]
}

/** A set sent by the admin portal: `id` for an existing set, none for a new one. */
export type SetInput = Omit<SetRecord, 'id'> & { id?: number }
export type RedactionInput = Omit<Redaction, 'id'> & { id?: number }

export class Store {
  private snap: { at: number; data: Promise<Snapshot> } | undefined
  private readonly db: Db
  private readonly origin: number

  constructor(db: Db, startDate: string) {
    this.db = db
    this.origin = Date.parse(startDate)
  }

  private sec = (sql: string) => (fromSqlTime(sql) - this.origin) / 1000
  private sql = (seconds: number) => toSqlTime(this.origin + seconds * 1000)

  /** Sets (sorted by start) and redactions, from the snapshot. */
  snapshot(): Promise<Snapshot> {
    if (!this.snap || Date.now() - this.snap.at > SNAPSHOT_MS) {
      const data = this.load()
      data.catch(() => (this.snap = undefined))
      this.snap = { at: Date.now(), data }
    }
    return this.snap.data
  }

  private async load(): Promise<Snapshot> {
    const [sets, grants, redactions] = await Promise.all([
      this.db.query<Record<string, never>[]>(
        'SELECT id, name, starts_at, ends_at, color, listen_scope, download_scope FROM sets ORDER BY starts_at, id',
      ),
      this.db.query<{ set_id: number; user_id: number; can_listen: number; can_download: number }[]>(
        'SELECT set_id, user_id, can_listen, can_download FROM set_access ORDER BY set_id, user_id',
      ),
      this.db.query<{ id: number; starts_at: string; ends_at: string; note: string | null }[]>(
        'SELECT id, starts_at, ends_at, note FROM redactions ORDER BY starts_at, id',
      ),
    ])
    const bySet = new Map<number, Grant[]>()
    for (const g of grants) {
      const list = bySet.get(g.set_id) ?? []
      list.push({ userId: g.user_id, listen: !!g.can_listen || !!g.can_download, download: !!g.can_download })
      bySet.set(g.set_id, list)
    }
    return {
      sets: sets.map((r) => ({
        id: r.id as number,
        name: r.name as string,
        start: this.sec(r.starts_at),
        end: this.sec(r.ends_at),
        ...(r.color ? { color: r.color as string } : {}),
        listenScope: widest(r.listen_scope as Scope, r.download_scope as Scope),
        downloadScope: r.download_scope as Scope,
        grants: bySet.get(r.id as number) ?? [],
      })),
      redactions: redactions.map((r) => ({
        id: r.id,
        start: this.sec(r.starts_at),
        end: this.sec(r.ends_at),
        ...(r.note ? { note: r.note } : {}),
      })),
    }
  }

  private refresh() {
    this.snap = undefined
    return this.snapshot()
  }

  /**
   * Replaces the whole setlist: sets with an `id` are updated, without one created, the others
   * deleted (with their grants). Grants of each set are replaced by the ones given.
   */
  async saveSets(input: SetInput[]): Promise<Snapshot> {
    await transaction(this.db, async (conn) => {
      const existing = new Set((await conn.query<{ id: number }[]>('SELECT id FROM sets FOR UPDATE')).map((r) => r.id))
      const kept = new Set(input.flatMap((s) => (s.id !== undefined ? [s.id] : [])))
      for (const id of existing) if (!kept.has(id)) await conn.query('DELETE FROM sets WHERE id = ?', [id])
      for (const s of input) {
        const values = [s.name, this.sql(s.start), this.sql(s.end), s.color ?? null, widest(s.listenScope, s.downloadScope), s.downloadScope]
        let id = s.id
        if (id !== undefined) {
          if (!existing.has(id)) throw new InputError(`set ${id} does not exist (deleted meanwhile?)`)
          await conn.query('UPDATE sets SET name = ?, starts_at = ?, ends_at = ?, color = ?, listen_scope = ?, download_scope = ? WHERE id = ?', [...values, id])
          await conn.query('DELETE FROM set_access WHERE set_id = ?', [id])
        } else {
          id = (await conn.query<{ insertId: number }>(
            'INSERT INTO sets (name, starts_at, ends_at, color, listen_scope, download_scope) VALUES (?, ?, ?, ?, ?, ?)',
            values,
          )).insertId
        }
        if (s.grants.length) {
          await conn.batch(
            'INSERT INTO set_access (set_id, user_id, can_listen, can_download) VALUES (?, ?, ?, ?)',
            s.grants.map((g) => [id, g.userId, g.listen || g.download, g.download]),
          )
        }
      }
    }).catch(rethrowForeignKey)
    return this.refresh()
  }

  /** Replaces all the redactions (same rules as saveSets). `userId` is recorded as the author. */
  async saveRedactions(input: RedactionInput[], userId: number): Promise<Snapshot> {
    await transaction(this.db, async (conn) => {
      const existing = new Set((await conn.query<{ id: number }[]>('SELECT id FROM redactions FOR UPDATE')).map((r) => r.id))
      const kept = new Set(input.flatMap((r) => (r.id !== undefined ? [r.id] : [])))
      for (const id of existing) if (!kept.has(id)) await conn.query('DELETE FROM redactions WHERE id = ?', [id])
      for (const r of input) {
        const values = [this.sql(r.start), this.sql(r.end), r.note ?? null]
        if (r.id !== undefined) {
          if (!existing.has(r.id)) throw new InputError(`redaction ${r.id} does not exist (deleted meanwhile?)`)
          // only touched when something changed, so updated_by names whoever really edited it
          await conn.query(
            `UPDATE redactions SET starts_at = ?, ends_at = ?, note = ?, updated_by = ?
              WHERE id = ? AND NOT (starts_at <=> ? AND ends_at <=> ? AND note <=> ?)`,
            [...values, userId, r.id, ...values],
          )
        } else {
          await conn.query('INSERT INTO redactions (starts_at, ends_at, note, created_by, updated_by) VALUES (?, ?, ?, ?, ?)', [...values, userId, userId])
        }
      }
    })
    return this.refresh()
  }

  /**
   * One-time import of the legacy setlist.json (before the database): its sets become public
   * (listen + download), as they were. Skipped once done, or when the database already has sets.
   */
  async importLegacy(file: string, startDate: string): Promise<number> {
    const MARK = 'import-setlist-json'
    const [done] = await this.db.query<unknown[]>('SELECT 1 FROM schema_migrations WHERE version = ?', [MARK])
    if (done) return 0
    let text: string
    try {
      text = await readFile(file, 'utf8')
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === 'ENOENT') return 0
      throw err
    }
    const [{ n }] = await this.db.query<{ n: number }[]>('SELECT COUNT(*) AS n FROM sets')
    const entries = n > 0 || !text.trim() ? [] : parseSetlist(JSON.parse(text), startDate)
    if (entries.length) await this.saveSets(entries.map((e) => ({ ...e, listenScope: 'public', downloadScope: 'public', grants: [] })))
    await this.db.query('INSERT INTO schema_migrations (version) VALUES (?)', [MARK])
    return entries.length
  }
}

/** A request the client can fix (400), as opposed to a server failure. */
export class InputError extends Error {}

function rethrowForeignKey(err: unknown): never {
  // ER_NO_REFERENCED_ROW_2: a grant names a user that does not exist
  if ((err as { errno?: number }).errno === 1452) throw new InputError('a grant names an unknown user')
  throw err
}

// ---------------------------------------------------------------- request bodies
const bool = (v: unknown) => v === true || v === 1
const optionalId = (v: unknown, label: string): number | undefined => {
  if (v === undefined || v === null) return undefined
  if (!Number.isInteger(v) || (v as number) < 1) throw new InputError(`${label}.id must be a positive integer`)
  return v as number
}

/** Body of PUT /api/admin/setlist. */
export function parseSetInputs(raw: unknown, startDate: string): SetInput[] {
  if (!Array.isArray(raw)) throw new InputError('setlist must be a JSON array')
  return raw.map((e: unknown, i) => {
    const label = `setlist[${i}]`
    let base
    try {
      base = parseEntry(e, startDate, label)
    } catch (err) {
      throw new InputError((err as Error).message)
    }
    const o = e as Record<string, unknown>
    const grants = o.grants ?? []
    if (!Array.isArray(grants)) throw new InputError(`${label}.grants must be an array`)
    const seen = new Set<number>()
    const scope = (key: 'listenScope' | 'downloadScope', legacy: 'publicListen' | 'publicDownload'): Scope => {
      const v = o[key]
      if (v === undefined || v === null) return bool(o[legacy]) ? 'public' : 'private' // older clients / exports
      if (!isScope(v)) throw new InputError(`${label}.${key} must be one of ${SCOPES.join(', ')}`)
      return v
    }
    const downloadScope = scope('downloadScope', 'publicDownload')
    return {
      ...base,
      id: optionalId(o.id, label),
      listenScope: widest(scope('listenScope', 'publicListen'), downloadScope),
      downloadScope,
      grants: grants.flatMap((g: unknown, k): Grant[] => {
        const { userId, listen, download } = (g ?? {}) as Record<string, unknown>
        if (!Number.isInteger(userId)) throw new InputError(`${label}.grants[${k}].userId must be an integer`)
        if (seen.has(userId as number)) throw new InputError(`${label}.grants: user ${userId} appears twice`)
        seen.add(userId as number)
        // a grant giving nothing is no grant
        return bool(listen) || bool(download) ? [{ userId: userId as number, listen: true, download: bool(download) }] : []
      }),
    }
  })
}

/** Body of PUT /api/admin/redactions. */
export function parseRedactionInputs(raw: unknown, startDate: string): RedactionInput[] {
  if (!Array.isArray(raw)) throw new InputError('redactions must be a JSON array')
  return raw.map((e: unknown, i) => {
    const label = `redactions[${i}]`
    if (typeof e !== 'object' || e === null) throw new InputError(`${label} must be an object`)
    const o = e as Record<string, unknown>
    let start: number, end: number
    try {
      start = secondsOf(o.start, startDate, `${label}.start`)
      end = secondsOf(o.end, startDate, `${label}.end`)
    } catch (err) {
      throw new InputError((err as Error).message)
    }
    if (end <= start) throw new InputError(`${label} ends before it starts`)
    const note = typeof o.note === 'string' ? o.note.trim().slice(0, 200) : ''
    return { id: optionalId(o.id, label), start, end, ...(note ? { note } : {}) }
  })
}
