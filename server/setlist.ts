/**
 * The setlist: a JSON array in a volume, re-read whenever the file changes (no restart needed).
 * Entries give `start` / `end` either in seconds since START_DATE or as ISO datetimes, and an
 * optional color:
 *   [{ "name": "Mira", "start": "2025-08-08T22:00:00+02:00", "end": "2025-08-09T00:00:00+02:00", "color": "#e4572e" },
 *    { "name": "Brume", "start": 27000, "end": 34200 }]
 * The editor saves it with ISO datetimes (readable and editable by hand).
 */
import { copyFile, mkdir, readdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises'
import { basename, dirname, join } from 'node:path'

/** Same shape as the client's Artist: seconds since the start of the recording. */
export interface SetlistEntry {
  name: string
  start: number
  end: number
  color?: string
}

const COLOR = /^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/i
/** Previous versions kept next to the file, in setlist-history/. */
const HISTORY_KEEP = 30

/** Validates and normalizes raw JSON. Throws with the index of the first bad entry. */
export function parseSetlist(raw: unknown, startDate: string): SetlistEntry[] {
  if (!Array.isArray(raw)) throw new Error('setlist must be a JSON array')
  const origin = Date.parse(startDate)
  const seconds = (v: unknown, i: number, key: string): number => {
    if (typeof v === 'number' && Number.isFinite(v)) return v
    if (typeof v === 'string' && Number.isFinite(Date.parse(v))) return (Date.parse(v) - origin) / 1000
    throw new Error(`setlist[${i}].${key} must be seconds or an ISO datetime`)
  }
  return raw
    .map((e: unknown, i) => {
      if (typeof e !== 'object' || e === null) throw new Error(`setlist[${i}] must be an object`)
      const { name, start, end, color } = e as Record<string, unknown>
      if (typeof name !== 'string' || !name.trim()) throw new Error(`setlist[${i}].name must be a non-empty string`)
      const entry: SetlistEntry = { name: name.trim(), start: seconds(start, i, 'start'), end: seconds(end, i, 'end') }
      if (entry.end <= entry.start) throw new Error(`setlist[${i}] ends before it starts`)
      if (color !== undefined && color !== null && color !== '') {
        if (typeof color !== 'string' || !COLOR.test(color)) throw new Error(`setlist[${i}].color must be #rgb or #rrggbb`)
        entry.color = color.toLowerCase()
      }
      return entry
    })
    .sort((a, b) => a.start - b.start)
}

/** Reads the setlist file, cached by modification time. A missing file is an empty setlist. */
export function setlistReader(file: string, startDate: string): () => Promise<SetlistEntry[]> {
  let cache: { mtimeMs: number; entries: SetlistEntry[] } | undefined
  return async () => {
    let mtimeMs: number
    try {
      mtimeMs = (await stat(file)).mtimeMs
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === 'ENOENT') return []
      throw err
    }
    if (cache?.mtimeMs !== mtimeMs) {
      const text = await readFile(file, 'utf8')
      cache = { mtimeMs, entries: parseSetlist(text.trim() ? JSON.parse(text) : [], startDate) }
    }
    return cache.entries
  }
}

/** ISO datetime of `seconds` after `startDate`, written in the given UTC offset ("…T22:00:00+02:00"). */
export function isoAt(startDate: string, seconds: number, offsetMinutes: number): string {
  const ms = Math.round(Date.parse(startDate) + seconds * 1000)
  const local = new Date(ms + offsetMinutes * 60_000).toISOString() // UTC fields = wall-clock fields
  const frac = ms % 1000 === 0 ? '' : local.slice(19, 23)
  const sign = offsetMinutes < 0 ? '-' : '+'
  const abs = Math.abs(offsetMinutes)
  const off = `${sign}${String(Math.floor(abs / 60)).padStart(2, '0')}:${String(abs % 60).padStart(2, '0')}`
  return `${local.slice(0, 19)}${frac}${off}`
}

/** JSON text of a setlist, with ISO datetimes. */
export function serializeSetlist(entries: readonly SetlistEntry[], startDate: string, offsetMinutes: number): string {
  const rows = entries.map((e) => ({
    name: e.name,
    start: isoAt(startDate, e.start, offsetMinutes),
    end: isoAt(startDate, e.end, offsetMinutes),
    ...(e.color ? { color: e.color } : {}),
  }))
  return `${JSON.stringify(rows, null, 2)}\n`
}

/** Replaces the file atomically; the previous version goes to setlist-history/ (last HISTORY_KEEP kept). */
export async function writeSetlist(file: string, text: string): Promise<void> {
  const dir = dirname(file)
  const historyDir = join(dir, 'setlist-history')
  await mkdir(dir, { recursive: true })
  try {
    await mkdir(historyDir, { recursive: true })
    const stamp = new Date().toISOString().replace(/[:.]/g, '-')
    await copyFile(file, join(historyDir, `${basename(file, '.json')}-${stamp}.json`))
    const old = (await readdir(historyDir)).sort()
    for (const f of old.slice(0, Math.max(0, old.length - HISTORY_KEEP))) await rm(join(historyDir, f))
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== 'ENOENT') throw err
  }
  await writeFile(`${file}.part`, text)
  await rename(`${file}.part`, file)
}
