/**
 * Who hears what. Enforced by the server on every slice and export (silence where the viewer has
 * no access), the client only adapts its interface.
 *
 * Each set has a listen scope and a download scope (private / members / public) plus grants to
 * chosen accounts. "members" = any logged-in account. Download implies listen.
 *
 * | Viewer     | Line                                  | Ambiance                                                | Sets downloadable        |
 * | ---------- | ------------------------------------- | ------------------------------------------------------- | ------------------------ |
 * | anonymous  | public sets only                      | none                                                    | download scope public    |
 * | user       | public + members sets + granted sets  | all, minus the redactions and the sets they cannot hear | public, members, granted |
 * | moderator+ | everything                            | everything                                              | all                      |
 *
 * A muted range is [start, end) in seconds since START_DATE; `end` may be Infinity.
 */
import { createHash } from 'node:crypto'
import { hasRole, type Viewer } from './auth.ts'
import type { TrackName } from './config.ts'
import type { Scope, SetRecord, Snapshot } from './store.ts'

export type Range = [start: number, end: number]

export interface SetRights {
  listen: boolean
  download: boolean
}

/** Rights of `viewer` on one set. Download implies listen. */
export function setRights(set: SetRecord, viewer: Viewer | null): SetRights {
  if (hasRole(viewer, 'moderator')) return { listen: true, download: true }
  const grant = viewer ? set.grants.find((g) => g.userId === viewer.id) : undefined
  const open = (scope: Scope) => scope === 'public' || (scope === 'members' && !!viewer)
  const download = open(set.downloadScope) || !!grant?.download
  return { listen: download || open(set.listenScope) || !!grant?.listen, download }
}

/** Sorted, merged ranges (overlapping or touching ones joined). */
export function mergeRanges(ranges: readonly Range[]): Range[] {
  const sorted = ranges.filter(([a, b]) => b > a).sort((x, y) => x[0] - y[0])
  const out: Range[] = []
  for (const [a, b] of sorted) {
    const last = out[out.length - 1]
    if (last && a <= last[1]) last[1] = Math.max(last[1], b)
    else out.push([a, b])
  }
  return out
}

/** Everything outside `ranges`, from 0 to Infinity. */
export function complement(ranges: readonly Range[]): Range[] {
  const out: Range[] = []
  let t = 0
  for (const [a, b] of mergeRanges(ranges)) {
    if (a > t) out.push([t, a])
    t = Math.max(t, b)
  }
  out.push([t, Infinity])
  return out
}

/** `ranges` minus `holes` (both merged first). */
export function subtractRanges(ranges: readonly Range[], holes: readonly Range[]): Range[] {
  const out: Range[] = []
  const cut = mergeRanges(holes)
  for (const [a, b] of mergeRanges(ranges)) {
    let t = a
    for (const [h0, h1] of cut) {
      if (h1 <= t || h0 >= b) continue
      if (h0 > t) out.push([t, h0])
      t = Math.max(t, h1)
    }
    if (t < b) out.push([t, b])
  }
  return out
}

/** What `viewer` must not hear on `track`: muted ranges, or 'all' (no access at all). */
export function mutedRanges(track: TrackName, viewer: Viewer | null, data: Snapshot): Range[] | 'all' {
  if (hasRole(viewer, 'moderator')) return []
  const allowed: Range[] = []
  const denied: Range[] = []
  for (const s of data.sets) (setRights(s, viewer).listen ? allowed : denied).push([s.start, s.end])
  if (track === 'ambiance') {
    if (!viewer) return 'all'
    // the ambiance of a set the viewer cannot hear is cut too (where it overlaps a set they can
    // hear, the set they can hear wins); between sets it plays, minus the redactions
    return mergeRanges([...data.redactions.map((r): Range => [r.start, r.end]), ...subtractRanges(denied, allowed)])
  }
  return allowed.length ? complement(allowed) : 'all'
}

export interface TrackAccess {
  name: TrackName
  /** 'partial': some ranges are silenced. */
  access: 'none' | 'partial' | 'full'
  /**
   * Changes whenever what the viewer hears changes. The client puts it in slice URLs, so slices
   * can be cached by the browser without serving stale silences (or stale sound).
   */
  key: string
}

export function trackAccess(track: TrackName, viewer: Viewer | null, data: Snapshot): TrackAccess {
  const muted = mutedRanges(track, viewer, data)
  if (muted === 'all') return { name: track, access: 'none', key: 'none' }
  if (!muted.length) return { name: track, access: 'full', key: 'full' }
  return { name: track, access: 'partial', key: rangesKey(muted) }
}

export const rangesKey = (muted: readonly Range[]) =>
  createHash('sha1').update(JSON.stringify(muted)).digest('base64url').slice(0, 12)

/**
 * The muted ranges reaching [from - margin, from + frames + margin) samples, in samples relative
 * to `from`, clamped to that window (so Infinity never leaves this function). The margin keeps
 * the ranges just outside the window, whose fades start inside it.
 */
export function rangesInWindow(muted: readonly Range[], sampleRate: number, from: number, frames: number, margin = 0): Range[] {
  const out: Range[] = []
  for (const [a, b] of muted) {
    const s = Math.round(a * sampleRate) - from
    const e = b === Infinity ? Infinity : Math.round(b * sampleRate) - from
    if (e <= -margin || s >= frames + margin) continue
    out.push([Math.max(-margin, s), Math.min(frames + margin, e)])
  }
  return out
}
