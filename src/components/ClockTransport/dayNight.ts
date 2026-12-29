/**
 * Day/night indicator shown in the day hand's diamond: pure helpers + SVG icon paths
 * (geometric, black & white, in the spirit of a Venetian sun mask and a crescent moon).
 * Icons are centered on (0, 0) and fit in a circle of radius ~8.
 */
import { timestampToParts, type ClockConfig } from './clockMath'

/** [sunrise, sunset] in wall-clock hours (fractions allowed, e.g. 5.5 = 05:30). */
export type DaylightRange = [number, number]

/** True when the wall time at `ts` is within [sunrise, sunset). Handles ranges wrapping midnight. */
export function isDaytime(ts: number, cfg: ClockConfig, [sunrise, sunset]: DaylightRange): boolean {
  const p = timestampToParts(ts, cfg)
  const h = p.hours + p.minutes / 60 + p.seconds / 3600
  return sunrise <= sunset ? h >= sunrise && h < sunset : h >= sunrise || h < sunset
}

const f = (n: number) => (Math.abs(n) < 5e-4 ? 0 : n).toFixed(3)

/**
 * Star polygon of `rays` triangular rays, alternating long and short tips,
 * with bases on `base` radius (Venetian sun outline).
 */
export function sunRaysPath(rays = 8, base = 4.2, long = 8, short = 6.2): string {
  const pts: string[] = []
  for (let i = 0; i < rays * 2; i++) {
    const tip = i % 2 === 0
    const r = tip ? (i % 4 === 0 ? long : short) : base
    const a = (i * Math.PI) / rays
    pts.push(`${f(r * Math.sin(a))} ${f(-r * Math.cos(a))}`)
  }
  return `M ${pts.join(' L ')} Z`
}

/** Crescent: outer half-circle of radius `r`, carved by an arc of radius `inner` (> r). */
export function crescentPath(r = 6.5, inner = 7.6): string {
  return `M 0 ${-r} A ${r} ${r} 0 0 0 0 ${r} A ${inner} ${inner} 0 0 1 0 ${-r} Z`
}

/** Four-pointed sparkle centered on (cx, cy). */
export function sparklePath(cx: number, cy: number, r = 2.4, waist = 0.55): string {
  const p = (x: number, y: number) => `${f(cx + x)} ${f(cy + y)}`
  return `M ${p(0, -r)} L ${p(waist, -waist)} L ${p(r, 0)} L ${p(waist, waist)} L ${p(0, r)} L ${p(-waist, waist)} L ${p(-r, 0)} L ${p(-waist, -waist)} Z`
}
