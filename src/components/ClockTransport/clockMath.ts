/**
 * Pure timestamp <-> angle conversions for ClockTransport.
 *
 * Conventions:
 * - timestamp: seconds since the recording start (`startDate`), the player's unit.
 * - "wall" seconds: seconds since the Unix epoch shifted by the UTC offset, so that
 *   `wall % 86400` is the time of day shown on the clock.
 * - angles: degrees, 0 = 12 o'clock, growing clockwise.
 */
import type { DateInput, HandAngles, HandName } from './types'

export const SECONDS_PER_MINUTE = 60
export const SECONDS_PER_HOUR = 3600
export const SECONDS_PER_DAY = 86400

export interface ClockConfig {
  /** Epoch seconds of timestamp 0. */
  startEpoch: number
  /** Max timestamp (endDate - startDate), >= 0. */
  duration: number
  /** UTC offset applied to compute wall-clock time, in seconds. */
  offsetSeconds: number
  /** 12 or 24 hours per hour-hand revolution. */
  hourCycle: 12 | 24
  /** Wall seconds of the midnight that starts the first day on the dial. */
  firstMidnightWall: number
  /** Number of calendar days spanned by [startDate, endDate] (>= 1). */
  dayCount: number
}

export interface ClockConfigInput {
  startDate: DateInput
  endDate: DateInput
  /** Minutes east of UTC (e.g. 120 for CEST). `null` = browser offset at startDate. */
  utcOffsetMinutes?: number | null
  hourCycle?: 12 | 24
}

export interface TimeParts {
  /** 0-based day index on the dial (0 = day of startDate). */
  dayIndex: number
  hours: number
  minutes: number
  seconds: number
}

export function toEpochSeconds(input: DateInput): number {
  const ms = input instanceof Date ? input.getTime() : typeof input === 'number' ? input : Date.parse(input)
  if (!Number.isFinite(ms)) throw new RangeError(`Invalid date: ${String(input)}`)
  return ms / 1000
}

export function createClockConfig(input: ClockConfigInput): ClockConfig {
  const startEpoch = toEpochSeconds(input.startDate)
  const endEpoch = toEpochSeconds(input.endDate)
  const offsetMinutes =
    input.utcOffsetMinutes ?? -new Date(startEpoch * 1000).getTimezoneOffset()
  const offsetSeconds = offsetMinutes * 60
  const duration = Math.max(0, endEpoch - startEpoch)
  const startWall = startEpoch + offsetSeconds
  const endWall = startWall + duration
  const firstDay = Math.floor(startWall / SECONDS_PER_DAY)
  // An end exactly at midnight does not open a new day.
  const lastDay = Math.ceil(endWall / SECONDS_PER_DAY) - 1
  return {
    startEpoch,
    duration,
    offsetSeconds,
    hourCycle: input.hourCycle ?? 12,
    firstMidnightWall: firstDay * SECONDS_PER_DAY,
    dayCount: Math.max(1, lastDay - firstDay + 1),
  }
}

export function clampTimestamp(ts: number, cfg: ClockConfig): number {
  if (!Number.isFinite(ts)) return 0
  return Math.min(cfg.duration, Math.max(0, ts))
}

export function timestampToWall(ts: number, cfg: ClockConfig): number {
  return cfg.startEpoch + cfg.offsetSeconds + ts
}

/** Seconds elapsed since the first midnight on the dial. */
function sinceFirstMidnight(ts: number, cfg: ClockConfig): number {
  return timestampToWall(ts, cfg) - cfg.firstMidnightWall
}

function mod(n: number, m: number): number {
  return ((n % m) + m) % m
}

export function normalizeAngle(deg: number): number {
  return mod(deg, 360)
}

/** Shortest signed rotation from `from` to `to`, in (-180, 180]. */
export function angleDelta(from: number, to: number): number {
  const d = mod(to - from, 360)
  return d > 180 ? d - 360 : d
}

/** Seconds represented by one full revolution of a hand. */
export function handPeriod(hand: HandName, cfg: ClockConfig): number {
  switch (hand) {
    case 'second':
      return SECONDS_PER_MINUTE
    case 'minute':
      return SECONDS_PER_HOUR
    case 'hour':
      return cfg.hourCycle * SECONDS_PER_HOUR
    case 'day':
      return cfg.dayCount * SECONDS_PER_DAY
  }
}

export function timestampToParts(ts: number, cfg: ClockConfig): TimeParts {
  const t = sinceFirstMidnight(clampTimestamp(ts, cfg), cfg)
  const dayIndex = Math.floor(t / SECONDS_PER_DAY)
  const ofDay = Math.floor(t - dayIndex * SECONDS_PER_DAY)
  return {
    dayIndex,
    hours: Math.floor(ofDay / SECONDS_PER_HOUR),
    minutes: Math.floor((ofDay % SECONDS_PER_HOUR) / SECONDS_PER_MINUTE),
    seconds: ofDay % SECONDS_PER_MINUTE,
  }
}

/** Angles of the four hands. Hands sweep continuously (no tick), like a real clock. */
export function timestampToAngles(ts: number, cfg: ClockConfig): HandAngles {
  const t = sinceFirstMidnight(clampTimestamp(ts, cfg), cfg)
  const angle = (hand: HandName) => normalizeAngle((mod(t, handPeriod(hand, cfg)) / handPeriod(hand, cfg)) * 360)
  return {
    // The day hand never wraps: [0, dayCount days) maps to [0, 360).
    day: (t / handPeriod('day', cfg)) * 360,
    hour: angle('hour'),
    minute: angle('minute'),
    second: angle('second'),
  }
}

/**
 * Applies a hand rotation (from one pointer angle to the next) to a timestamp.
 * The rotation is converted to seconds using the hand period, so carries happen
 * naturally: dragging the minute hand past 12 o'clock moves the hour, etc.
 * The result is clamped to [0, duration].
 */
export function applyHandRotation(
  ts: number,
  hand: HandName,
  fromAngle: number,
  toAngle: number,
  cfg: ClockConfig,
): number {
  const delta = angleDelta(fromAngle, toAngle)
  return clampTimestamp(ts + (delta / 360) * handPeriod(hand, cfg), cfg)
}

/**
 * Angle of a point relative to a center, 0 = up, clockwise (screen coordinates, y down).
 */
export function pointToAngle(x: number, y: number, cx: number, cy: number): number {
  return normalizeAngle((Math.atan2(x - cx, cy - y) * 180) / Math.PI)
}

/**
 * Angles drawn by the hands for the "X" intro logo: the four arms of the
 * Josefin Slab Bold "X" (see xGlyph.ts), ~33° off the vertical.
 */
export const X_ANGLES: HandAngles = { day: 327, hour: 33, minute: 213, second: 147 }

/**
 * Target angles reached by rotating each hand from `from` to `to` in the given direction
 * (+1 clockwise, -1 counter-clockwise). Returns the unwrapped end angles so that
 * interpolating linearly between `from` and the result spins the hand the expected way.
 * With `linearDay`, the day hand travels the exact difference (it never wraps on a seek).
 */
export function unwrapTowards(
  from: HandAngles,
  to: HandAngles,
  direction: 1 | -1,
  { linearDay = false }: { linearDay?: boolean } = {},
): HandAngles {
  const out = {} as HandAngles
  for (const hand of Object.keys(from) as HandName[]) {
    if (hand === 'day' && linearDay) {
      out.day = to.day
      continue
    }
    const raw = mod(to[hand] - from[hand], 360)
    const travel = direction === 1 ? raw : raw === 0 ? 0 : raw - 360
    out[hand] = from[hand] + travel
  }
  return out
}

export function lerpAngles(a: HandAngles, b: HandAngles, t: number): HandAngles {
  return {
    day: a.day + (b.day - a.day) * t,
    hour: a.hour + (b.hour - a.hour) * t,
    minute: a.minute + (b.minute - a.minute) * t,
    second: a.second + (b.second - a.second) * t,
  }
}

export function easeInOutCubic(t: number): number {
  const x = Math.min(1, Math.max(0, t))
  return x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2
}

/** Formats a timestamp as a readable wall-clock datetime in the recording's offset. */
export function formatTimestamp(
  ts: number,
  cfg: ClockConfig,
  locale = 'fr-CH',
  options: Intl.DateTimeFormatOptions = {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  },
): string {
  // Shifting by the offset and formatting in UTC renders the wall time without needing a tz name.
  const wallMs = timestampToWall(clampTimestamp(ts, cfg), cfg) * 1000
  return new Intl.DateTimeFormat(locale, { ...options, timeZone: 'UTC' }).format(wallMs)
}

/** Label of the n-th day on the dial (e.g. "ven. 14"). */
export function dayLabel(dayIndex: number, cfg: ClockConfig, locale = 'fr-CH'): string {
  const ms = (cfg.firstMidnightWall + dayIndex * SECONDS_PER_DAY) * 1000
  return new Intl.DateTimeFormat(locale, { weekday: 'short', timeZone: 'UTC' }).format(ms)
}

/** "+1j 05:42:10" style elapsed duration. */
export function formatElapsed(ts: number): string {
  const s = Math.max(0, Math.floor(ts))
  const d = Math.floor(s / SECONDS_PER_DAY)
  const h = Math.floor((s % SECONDS_PER_DAY) / SECONDS_PER_HOUR)
  const m = Math.floor((s % SECONDS_PER_HOUR) / SECONDS_PER_MINUTE)
  const sec = s % SECONDS_PER_MINUTE
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${d > 0 ? `${d}j ` : ''}${pad(h)}:${pad(m)}:${pad(sec)}`
}

/** Artist playing at `ts`, if any (start inclusive, end exclusive). */
export function artistAt<A extends { start: number; end: number }>(artists: readonly A[], ts: number): A | undefined {
  return artists.find((a) => ts >= a.start && ts < a.end)
}

