/**
 * Pure SVG geometry for the square dial.
 * Angles in degrees, 0 = up, clockwise. Coordinates centered on (0, 0), y down.
 * A "radius" `r` is the half-side of a square centered on (0, 0).
 */

/** Point at distance `r` from the center at `angle`. */
export function polar(r: number, angle: number): { x: number; y: number } {
  const rad = (angle * Math.PI) / 180
  return { x: r * Math.sin(rad), y: -r * Math.cos(rad) }
}

/** Distance from the center to the square of half-side `r` along `angle` (r·√2 in the corners). */
export function boundaryRadius(r: number, angle: number): number {
  const rad = (angle * Math.PI) / 180
  return r / Math.max(Math.abs(Math.sin(rad)), Math.abs(Math.cos(rad)))
}

/** Point where the ray at `angle` meets the square of half-side `r`. */
export function boundaryPoint(r: number, angle: number): { x: number; y: number } {
  return polar(boundaryRadius(r, angle), angle)
}

const f = (n: number) => (Math.abs(n) < 5e-4 ? 0 : n).toFixed(3)

/** Clockwise polyline along the square of half-side `r`, from `a0` to `a1`, through the corners crossed. */
export function ringPath(r: number, a0: number, a1: number): string {
  const end = a0 + Math.min(360, Math.max(0, a1 - a0))
  const angles = [a0]
  for (let c = Math.floor((a0 - 45) / 90) * 90 + 45 + 90; c < end; c += 90) if (c > a0) angles.push(c)
  angles.push(end)
  return angles
    .map((a, i) => {
      const p = boundaryPoint(r, a)
      return `${i ? 'L' : 'M'} ${f(p.x)} ${f(p.y)}`
    })
    .join(' ')
}

export type Edge = 'top' | 'right' | 'bottom' | 'left'

/** Edge of the square crossed by the ray at `angle`. */
export function edgeAt(angle: number): Edge {
  const a = ((angle % 360) + 360) % 360
  return a < 45 || a >= 315 ? 'top' : a < 135 ? 'right' : a < 225 ? 'bottom' : 'left'
}

/** Rotation keeping a label upright and aligned with the edge at `angle`. */
export function labelRotation(angle: number): number {
  const edge = edgeAt(angle)
  return edge === 'right' ? 90 : edge === 'left' ? -90 : 0
}

/** Tick segment ending on the square of half-side `r`, of constant length along the ray. */
export function tick(r: number, length: number, angle: number) {
  const outer = boundaryRadius(r, angle)
  const p1 = polar(outer - length, angle)
  const p2 = polar(outer, angle)
  return { x1: p1.x, y1: p1.y, x2: p2.x, y2: p2.y }
}
