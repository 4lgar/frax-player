/** Client side of the server API (see server/app.ts). */
import type { Artist } from '@/components/ClockTransport/types'
import type { SpectrumLoader } from '@/components/SetlistEditor/types'

export type SliceFormat = 'flac' | 'wav'

export interface TrackInfo {
  name: string
  /** Length in samples. */
  frames: number
  /** Changes when the file is replaced; part of slice URLs so they can be cached. */
  version: string
}

export interface PlayerConfig {
  startDate: string
  utcOffsetMinutes: number
  sampleRate: number
  frames: number
  /** Seconds. */
  duration: number
  tracks: TrackInfo[]
  /** 'token': saving the setlist needs the SETLIST_TOKEN of the server. */
  setlistAuth: 'open' | 'token'
}

async function getJson<T>(url: string): Promise<T> {
  const res = await fetch(url)
  const body = await res.json().catch(() => ({}))
  if (!res.ok) throw new Error((body as { error?: string }).error ?? `${url}: HTTP ${res.status}`)
  return body as T
}

export const fetchConfig = () => getJson<PlayerConfig>('/api/config')
export const fetchSetlist = () => getJson<Artist[]>('/api/setlist')

export function sliceUrl(track: TrackInfo, from: number, frames: number, format: SliceFormat): string {
  const q = new URLSearchParams({ from: String(from), frames: String(frames), format, v: track.version })
  return `/api/audio/${encodeURIComponent(track.name)}?${q}`
}

export type ExportMode = 'line' | 'mix'

/**
 * Download URL of a set as one stereo FLAC: the line alone, or the mix with these linear gains.
 * The server streams it with a Content-Disposition, so a plain link downloads it.
 */
export function exportUrl(set: Artist, mode: ExportMode, gains: Record<string, number> = {}): string {
  const q = new URLSearchParams({ from: String(set.start), to: String(set.end), mode, name: set.name })
  if (mode === 'mix') for (const [track, g] of Object.entries(gains)) q.set(track, g.toFixed(6))
  return `/api/export?${q}`
}

export class HttpError extends Error {
  readonly status: number
  constructor(status: number, message: string) {
    super(message)
    this.status = status
  }
}

/** Saves the setlist; returns it as stored (sorted, normalized). */
export async function saveSetlist(setlist: Artist[], token: string): Promise<Artist[]> {
  const res = await fetch('/api/setlist', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: JSON.stringify(setlist),
  })
  const body = await res.json().catch(() => ({}))
  if (!res.ok) throw new HttpError(res.status, (body as { error?: string }).error ?? `HTTP ${res.status}`)
  return body as Artist[]
}

/** Spectrum provider for the SetlistEditor, backed by /api/spectrum. */
export function spectrumLoader(tracks: TrackInfo[]): SpectrumLoader {
  return async ({ lane, from, to, buckets, signal }) => {
    const track = tracks.find((t) => t.name === lane)
    const q = new URLSearchParams({ from: from.toFixed(3), to: to.toFixed(3), buckets: String(buckets), v: track?.version ?? '' })
    const res = await fetch(`/api/spectrum/${encodeURIComponent(lane)}?${q}`, { signal })
    if (res.status === 202) return { status: 'pending', progress: ((await res.json()) as { progress: number }).progress }
    if (!res.ok) throw new Error(((await res.json().catch(() => ({}))) as { error?: string }).error ?? `HTTP ${res.status}`)
    return { status: 'ready', bands: Number(res.headers.get('X-Spectrum-Bands')), data: new Uint8Array(await res.arrayBuffer()) }
  }
}
