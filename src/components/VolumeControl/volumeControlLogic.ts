/**
 * Pure logic for VolumeControl (no Vue, no DOM). Volumes are in dB; the bottom of a fader is silence.
 * Everything non-trivial lives here and is covered by volumeControlLogic.test.ts.
 */

/** Pull of the 0 dB detent, in dB: a fader released this close to 0 lands on 0. */
export const DETENT_DB = 0.75

/** Bounds a volume to [min, max] and to the step grid; NaN becomes 0 dB (clamped). */
export function clampDb(db: number, min: number, max: number, step = 0): number {
  const v = Number.isFinite(db) ? db : 0
  const stepped = step > 0 ? Math.round(v / step) * step : v
  return Math.min(max, Math.max(min, stepped))
}

/** dB → linear gain for a GainNode; the bottom of the fader (`min`) is silence. */
export function dbToGain(db: number, min = -40): number {
  return db <= min ? 0 : 10 ** (db / 20)
}

/** "−6.0 dB", "+3.5 dB", "0.0 dB", or "−∞" at the bottom. */
export function formatDb(db: number, min = -40): string {
  if (db <= min) return '−∞'
  const rounded = Math.round(db * 10) / 10
  const sign = rounded > 0 ? '+' : rounded < 0 ? '−' : ''
  return `${sign}${Math.abs(rounded).toFixed(1)} dB`
}

/** Position of a volume on the fader, in [0, 1]. */
export function dbToRatio(db: number, min: number, max: number): number {
  if (max <= min) return 0
  return Math.min(1, Math.max(0, (db - min) / (max - min)))
}

/** Graduations every `every` dB from 0 in both directions, plus the ends. 0 dB is major. */
export function faderTicks(min: number, max: number, every = 6): { db: number; ratio: number; major: boolean }[] {
  const values = new Set<number>([min, max])
  if (every > 0) {
    for (let db = 0; db <= max; db += every) values.add(db)
    for (let db = -every; db >= min; db -= every) values.add(db)
  }
  return [...values]
    .filter((db) => db >= min && db <= max)
    .sort((a, b) => a - b)
    .map((db) => ({ db, ratio: dbToRatio(db, min, max), major: db === 0 }))
}

/** Applies a horizontal drag of `dx` px on a fader `width` px wide (relative move, unbounded accumulator). */
export function dragDb(accum: number, dx: number, width: number, min: number, max: number): number {
  if (width <= 0) return accum
  return accum + (dx / width) * (max - min)
}

/** Value shown for a dragged accumulator: clamped, stepped, and caught by the 0 dB detent. */
export function settleDb(accum: number, min: number, max: number, step: number): number {
  const v = Math.abs(accum) < DETENT_DB && min < 0 && max > 0 ? 0 : accum
  return clampDb(v, min, max, step)
}
