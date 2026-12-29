/**
 * Validation of setlist entries, as sent by the admin portal or found in the legacy setlist.json
 * (imported once into the database, see store.ts). `start` / `end` are seconds since START_DATE
 * or ISO datetimes, `color` is optional:
 *   [{ "name": "Mira", "start": "2025-08-08T22:00:00+02:00", "end": "2025-08-09T00:00:00+02:00", "color": "#e4572e" },
 *    { "name": "Brume", "start": 27000, "end": 34200 }]
 */

/** Same shape as the client's Artist: seconds since the start of the recording. */
export interface SetlistEntry {
  name: string
  start: number
  end: number
  color?: string
}

const COLOR = /^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/i

/** Seconds since `startDate` of a number (seconds) or an ISO datetime. Throws with `label`. */
export function secondsOf(v: unknown, startDate: string, label: string): number {
  if (typeof v === 'number' && Number.isFinite(v)) return v
  if (typeof v === 'string' && Number.isFinite(Date.parse(v))) return (Date.parse(v) - Date.parse(startDate)) / 1000
  throw new Error(`${label} must be seconds or an ISO datetime`)
}

/** One entry, validated and normalized. `label` names it in errors ("setlist[3]"). */
export function parseEntry(e: unknown, startDate: string, label: string): SetlistEntry {
  if (typeof e !== 'object' || e === null) throw new Error(`${label} must be an object`)
  const { name, start, end, color } = e as Record<string, unknown>
  if (typeof name !== 'string' || !name.trim()) throw new Error(`${label}.name must be a non-empty string`)
  if (name.trim().length > 200) throw new Error(`${label}.name is too long (200 characters at most)`)
  const entry: SetlistEntry = {
    name: name.trim(),
    start: secondsOf(start, startDate, `${label}.start`),
    end: secondsOf(end, startDate, `${label}.end`),
  }
  if (entry.end <= entry.start) throw new Error(`${label} ends before it starts`)
  if (color !== undefined && color !== null && color !== '') {
    if (typeof color !== 'string' || !COLOR.test(color)) throw new Error(`${label}.color must be #rgb or #rrggbb`)
    entry.color = expandColor(color)
  }
  return entry
}

/** "#ABC" → "#aabbcc" (the database keeps 7 characters). */
function expandColor(c: string): string {
  const l = c.toLowerCase()
  return l.length === 4 ? `#${l[1]}${l[1]}${l[2]}${l[2]}${l[3]}${l[3]}` : l
}

/** Validates and normalizes raw JSON. Throws with the index of the first bad entry. */
export function parseSetlist(raw: unknown, startDate: string): SetlistEntry[] {
  if (!Array.isArray(raw)) throw new Error('setlist must be a JSON array')
  return raw.map((e: unknown, i) => parseEntry(e, startDate, `setlist[${i}]`)).sort((a, b) => a.start - b.start)
}
