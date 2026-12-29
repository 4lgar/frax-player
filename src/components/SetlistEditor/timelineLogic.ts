/**
 * Pure logic for SetlistEditor (no Vue, no DOM): time ↔ pixels, zoom / pan, ruler ticks,
 * set editing, snapping, hit testing, wall-clock time fields.
 * Wall-clock conversions reuse ClockTransport's clockMath, so every component shows the same times.
 */
import { formatTimestamp, timestampToWall, type ClockConfig } from '../ClockTransport/clockMath'
import type { Artist, TimeView } from './types'

/** Narrowest view: 10 s across the timeline. */
export const MIN_SPAN = 10
/** Grab zone of a set edge, in px. */
export const HANDLE_PX = 6
/** Snapping distance, in px. */
export const SNAP_PX = 8

// ---------------------------------------------------------------- time ↔ pixels
export function timeToX(t: number, view: TimeView, width: number): number {
  return ((t - view.start) / Math.max(1e-9, view.end - view.start)) * width
}

export function xToTime(x: number, view: TimeView, width: number): number {
  return view.start + (x / Math.max(1, width)) * (view.end - view.start)
}

/** Keeps a view inside [0, duration], with a span in [MIN_SPAN, duration]. */
export function clampView(view: TimeView, duration: number): TimeView {
  const span = Math.min(Math.max(view.end - view.start, Math.min(MIN_SPAN, duration)), duration)
  const start = Math.min(Math.max(0, view.start), Math.max(0, duration - span))
  return { start, end: start + span }
}

/** Zooms by `factor` (< 1 = closer) keeping `anchor` (seconds) at the same place. */
export function zoomView(view: TimeView, factor: number, anchor: number, duration: number): TimeView {
  const k = Math.min(1, Math.max(0, (anchor - view.start) / Math.max(1e-9, view.end - view.start)))
  const span = (view.end - view.start) * factor
  return clampView({ start: anchor - span * k, end: anchor - span * k + span }, duration)
}

export function panView(view: TimeView, seconds: number, duration: number): TimeView {
  return clampView({ start: view.start + seconds, end: view.end + seconds }, duration)
}

/** View of `span` seconds centered on `t`. */
export function centerView(t: number, span: number, duration: number): TimeView {
  return clampView({ start: t - span / 2, end: t + span / 2 }, duration)
}

/** Precision of times placed with the pointer: 0.1 s when zoomed in enough, else 1 s. */
export function roundTime(t: number, view: TimeView, width: number): number {
  const pxPerSecond = width / Math.max(1e-9, view.end - view.start)
  return pxPerSecond >= 20 ? Math.round(t * 10) / 10 : Math.round(t)
}

// ---------------------------------------------------------------- ruler
const STEPS = [1, 2, 5, 10, 15, 30, 60, 120, 300, 600, 900, 1800, 3600, 7200, 10800, 21600, 43200, 86400]

export interface RulerTick {
  t: number
  x: number
  label: string
  /** Midnight: the label is the day. */
  day: boolean
}

/** Ticks at round wall-clock times, at least `minPx` apart. */
export function rulerTicks(view: TimeView, width: number, cfg: ClockConfig, locale = 'fr-CH', minPx = 80): RulerTick[] {
  const span = view.end - view.start
  if (!(span > 0 && width > 0)) return []
  const step = STEPS.find((s) => (s / span) * width >= minPx) ?? 86400
  // Round wall-clock times: align on the wall clock (offset applied), then back to timestamps.
  const wallStart = timestampToWall(view.start, cfg)
  const first = Math.ceil(wallStart / step) * step - wallStart + view.start
  const ticks: RulerTick[] = []
  const free = { ...cfg, duration: Number.MAX_SAFE_INTEGER }
  for (let t = first; t <= view.end + 1e-6; t += step) {
    const wall = Math.round(timestampToWall(t, cfg))
    const day = wall % 86400 === 0
    const label = day
      ? formatTimestamp(t, free, locale, { weekday: 'short', day: 'numeric' })
      : formatTimestamp(t, free, locale, step < 60 ? { hour: '2-digit', minute: '2-digit', second: '2-digit' } : { hour: '2-digit', minute: '2-digit' })
    ticks.push({ t, x: timeToX(t, view, width), label, day })
  }
  return ticks
}

// ---------------------------------------------------------------- sets
/** Replaces one set (immutable). */
export function updateSet(list: readonly Artist[], index: number, patch: Partial<Artist>): Artist[] {
  return list.map((a, i) => (i === index ? { ...a, ...patch } : a))
}

export function removeSet(list: readonly Artist[], index: number): Artist[] {
  return list.filter((_, i) => i !== index)
}

/** Moves a set by `delta` seconds, keeping its length, inside [0, duration]. */
export function moveSet(set: Artist, delta: number, duration: number): Pick<Artist, 'start' | 'end'> {
  const len = set.end - set.start
  const start = Math.min(Math.max(0, set.start + delta), Math.max(0, duration - len))
  return { start, end: start + len }
}

/** Moves one edge to `t`, keeping at least `minLen` seconds and staying inside [0, duration]. */
export function resizeSet(set: Artist, edge: 'in' | 'out', t: number, duration: number, minLen = 1): Pick<Artist, 'start' | 'end'> {
  if (edge === 'in') return { start: Math.min(Math.max(0, t), set.end - minLen), end: set.end }
  return { start: set.start, end: Math.max(Math.min(duration, t), set.start + minLen) }
}

/** Nearest candidate within `tolerance` of `t`, else `t`. */
export function snapTime(t: number, candidates: readonly number[], tolerance: number): number {
  let best = t
  let bestDist = tolerance
  for (const c of candidates) {
    const d = Math.abs(c - t)
    if (d <= bestDist) {
      best = c
      bestDist = d
    }
  }
  return best
}

/** Edges of every set except `skip`, to snap to. */
export function snapCandidates(list: readonly Artist[], skip: number, extra: readonly number[] = []): number[] {
  const out = [...extra]
  list.forEach((a, i) => i !== skip && out.push(a.start, a.end))
  return out
}

export type HitPart = 'in' | 'out' | 'body'

/** Set under `x` px: its edges first (the topmost set wins), then its body. */
export function hitTest(list: readonly Artist[], x: number, view: TimeView, width: number, handle = HANDLE_PX): { index: number; part: HitPart } | null {
  for (let i = list.length - 1; i >= 0; i--) {
    const a = list[i]!
    const x0 = timeToX(a.start, view, width)
    const x1 = timeToX(a.end, view, width)
    // Narrow sets: keep a body zone in the middle.
    const h = Math.min(handle, Math.max(2, (x1 - x0) / 3))
    if (Math.abs(x - x0) <= h) return { index: i, part: 'in' }
    if (Math.abs(x - x1) <= h) return { index: i, part: 'out' }
  }
  for (let i = list.length - 1; i >= 0; i--) {
    const a = list[i]!
    if (x >= timeToX(a.start, view, width) && x <= timeToX(a.end, view, width)) return { index: i, part: 'body' }
  }
  return null
}

/** The palette color used the least (first one on ties). */
export function nextColor(list: readonly Artist[], palette: readonly string[]): string {
  const used = new Map(palette.map((c) => [c.toLowerCase(), 0]))
  for (const a of list) {
    const k = a.color?.toLowerCase()
    if (k && used.has(k)) used.set(k, used.get(k)! + 1)
  }
  let best = palette[0] ?? '#ffffff'
  let min = Infinity
  for (const c of palette) {
    const n = used.get(c.toLowerCase())!
    if (n < min) {
      min = n
      best = c
    }
  }
  return best
}

/** Default end of a set started at `t`: the next set's start, at most `len` later, inside the recording. */
export function defaultEnd(list: readonly Artist[], t: number, duration: number, len = 3600): number {
  const next = list.map((a) => a.start).filter((s) => s > t)
  return Math.max(t + 1, Math.min(duration, t + len, ...next))
}

// ---------------------------------------------------------------- wall-clock fields
/** "22:14:05" or "22:14:05.5" (tenths only when not whole). */
export function formatTimeOfDay(t: number, cfg: ClockConfig): string {
  const wall = timestampToWall(t, cfg)
  const sod = ((wall % 86400) + 86400) % 86400
  const tenths = Math.round(sod * 10) % 10
  const s = Math.floor(Math.round(sod * 10) / 10)
  const pad = (n: number) => String(n).padStart(2, '0')
  const base = `${pad(Math.floor(s / 3600) % 24)}:${pad(Math.floor((s % 3600) / 60))}:${pad(s % 60)}`
  return tenths ? `${base}.${tenths}` : base
}

/** "22:14", "22:14:05", "22:14:05.5" → seconds of the day; null when invalid. */
export function parseTimeOfDay(text: string): number | null {
  const m = /^\s*(\d{1,2})[:h](\d{2})(?::(\d{2})(?:[.,](\d))?)?\s*$/.exec(text)
  if (!m) return null
  const [h, mi, s, d] = [Number(m[1]), Number(m[2]), Number(m[3] ?? 0), Number(m[4] ?? 0)]
  if (h > 23 || mi > 59 || s > 59) return null
  return h * 3600 + mi * 60 + s + d / 10
}

/** `t` moved to another time of the same wall-clock day. */
export function withTimeOfDay(t: number, sod: number, cfg: ClockConfig): number {
  const wall = timestampToWall(t, cfg)
  const current = ((wall % 86400) + 86400) % 86400
  return t - current + sod
}
