/**
 * MariaDB: connection pool from DATABASE_URL, and the schema migrations (server/migrations/*.sql,
 * applied once each, in name order, recorded in schema_migrations).
 * Datetimes travel as UTC strings ("2025-08-08 14:30:00.000"): the session time zone is UTC and
 * the driver does not convert them (dateStrings).
 */
import { readdir, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import mariadb, { type Pool, type PoolConnection } from 'mariadb'

export type Db = Pool

const MIGRATIONS_DIR = join(import.meta.dirname, 'migrations')

/** `mariadb://user:password@host:port/database?connectionLimit=5` (`mysql://` works too). */
export function createDb(url: string): Db {
  const u = new URL(url)
  if (u.protocol !== 'mariadb:' && u.protocol !== 'mysql:') throw new Error(`DATABASE_URL must start with mariadb:// (got ${u.protocol})`)
  const database = decodeURIComponent(u.pathname.slice(1))
  if (!database) throw new Error('DATABASE_URL has no database name')
  return mariadb.createPool({
    host: u.hostname,
    port: Number(u.port || 3306),
    user: decodeURIComponent(u.username),
    password: decodeURIComponent(u.password),
    database,
    connectionLimit: Number(u.searchParams.get('connectionLimit') ?? 5),
    dateStrings: true,
    bigIntAsNumber: true,
    insertIdAsNumber: true,
    initSql: "SET time_zone = '+00:00'",
  })
}

/** Applies the migrations not applied yet. Returns their names. */
export async function migrate(db: Db, dir = MIGRATIONS_DIR): Promise<string[]> {
  const conn = await db.getConnection()
  try {
    // Two servers starting together (rolling deploy) must not both migrate.
    await conn.query("SELECT GET_LOCK('frax_migrate', 60)")
    await conn.query(
      'CREATE TABLE IF NOT EXISTS schema_migrations (version VARCHAR(100) NOT NULL PRIMARY KEY, applied_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3))',
    )
    const done = new Set((await conn.query<{ version: string }[]>('SELECT version FROM schema_migrations')).map((r) => r.version))
    const files = (await readdir(dir)).filter((f) => f.endsWith('.sql')).sort()
    const applied: string[] = []
    for (const file of files) {
      const version = file.replace(/\.sql$/, '')
      if (done.has(version)) continue
      for (const sql of splitSql(await readFile(join(dir, file), 'utf8'))) await conn.query(sql)
      await conn.query('INSERT INTO schema_migrations (version) VALUES (?)', [version])
      applied.push(version)
    }
    return applied
  } finally {
    await conn.query("SELECT RELEASE_LOCK('frax_migrate')").catch(() => undefined)
    await conn.release()
  }
}

/** Statements of a migration file: `--` comment lines dropped, split on `;` at the end of a line. */
export function splitSql(text: string): string[] {
  return text
    .split('\n')
    .filter((l) => !l.trim().startsWith('--'))
    .join('\n')
    .split(/;\s*$/m)
    .map((s) => s.trim())
    .filter(Boolean)
}

/** Runs `fn` in a transaction (committed if it resolves, rolled back if it throws). */
export async function transaction<T>(db: Db, fn: (conn: PoolConnection) => Promise<T>): Promise<T> {
  const conn = await db.getConnection()
  try {
    await conn.beginTransaction()
    const result = await fn(conn)
    await conn.commit()
    return result
  } catch (err) {
    await conn.rollback().catch(() => undefined)
    throw err
  } finally {
    await conn.release()
  }
}

/** Epoch ms → "YYYY-MM-DD HH:MM:SS.mmm" (UTC), for DATETIME(3) columns. */
export const toSqlTime = (ms: number): string => new Date(Math.round(ms)).toISOString().replace('T', ' ').slice(0, 23)

/** DATETIME(3) string (UTC) → epoch ms. */
export const fromSqlTime = (s: string): number => Date.parse(`${s.replace(' ', 'T')}Z`)
