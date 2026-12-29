/**
 * Pure logic for Tracklist (no Vue, no DOM): day grouping, progress, time labels.
 * Wall-clock conversions reuse ClockTransport's clockMath, so both show the same times.
 */
import { createClockConfig, formatTimestamp, timestampToParts, type ClockConfig } from '../ClockTransport/clockMath'
import type { Artist, DateInput } from '../ClockTransport/types'

export interface DayGroup {
  /** 0-based day index since the day of startDate. */
  day: number
  /** e.g. "vendredi 12 juin". */
  label: string
  artists: Artist[]
}

/** Clock config for formatting only (the upper bound does not matter here). */
export function tracklistConfig(startDate: DateInput, utcOffsetMinutes: number | null = null): ClockConfig {
  return createClockConfig({ startDate, endDate: startDate, utcOffsetMinutes })
}

/** Artists sorted by start. Wall-clock times are not clamped: the config has no upper bound. */
export function sortArtists(artists: readonly Artist[]): Artist[] {
  return [...artists].sort((a, b) => a.start - b.start)
}

/** "HH:MM" wall-clock time of a timestamp. */
export function timeLabel(ts: number, cfg: ClockConfig, locale = 'fr-CH'): string {
  return formatTimestamp(ts, unbounded(cfg), locale, { hour: '2-digit', minute: '2-digit' })
}

/** Sorted artists grouped by the calendar day of their start. */
export function groupByDay(artists: readonly Artist[], cfg: ClockConfig, locale = 'fr-CH'): DayGroup[] {
  const groups: DayGroup[] = []
  const free = unbounded(cfg)
  for (const a of sortArtists(artists)) {
    const day = timestampToParts(a.start, free).dayIndex
    let g = groups.at(-1)
    if (!g || g.day !== day) {
      g = {
        day,
        label: formatTimestamp(a.start, free, locale, { weekday: 'long', day: 'numeric', month: 'long' }),
        artists: [],
      }
      groups.push(g)
    }
    g.artists.push(a)
  }
  return groups
}

/** Progress of `ts` within a set, in [0, 1]. */
export function progressOf(artist: Artist, ts: number): number {
  if (!Number.isFinite(ts)) return 0
  return Math.min(1, Math.max(0, (ts - artist.start) / Math.max(1, artist.end - artist.start)))
}

/** Same config without the upper bound, so formatting never clamps a timestamp. */
function unbounded(cfg: ClockConfig): ClockConfig {
  return { ...cfg, duration: Number.MAX_SAFE_INTEGER }
}
