/** Client side of the server API (see server/app.ts). The session cookie goes with every request (same origin). */
import type { Artist } from '@/components/ClockTransport/types'
import type { SpectrumLoader } from '@/components/SetlistEditor/types'

export type SliceFormat = 'flac' | 'wav'
export type Role = 'user' | 'moderator' | 'admin'
export const ROLES: Role[] = ['user', 'moderator', 'admin']
export const ROLE_LABELS: Record<Role, string> = { user: 'Utilisateur', moderator: 'Modérateur', admin: 'Admin' }

/** Roles are nested: an admin is also a moderator and a user. */
export const hasRole = (user: User | null | undefined, role: Role) => !!user && ROLES.indexOf(user.role) >= ROLES.indexOf(role)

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
}

export interface User {
  id: number
  username: string
  displayName: string | null
  role: Role
}

export interface TrackAccess {
  name: string
  /** 'none': not served to this viewer; 'partial': silenced where they have no access. */
  access: 'none' | 'partial' | 'full'
  /** Changes when what the viewer hears changes: part of slice URLs. */
  key: string
}

export interface Session {
  user: User | null
  tracks: TrackAccess[]
}

/** A set on the clock, with what the viewer may do with it. */
export interface PlayerSet extends Artist {
  id: number
  canListen: boolean
  canDownload: boolean
}

export class HttpError extends Error {
  readonly status: number
  constructor(status: number, message: string) {
    super(message)
    this.status = status
  }
}

async function request<T>(method: string, url: string, body?: unknown): Promise<T> {
  const res = await fetch(url, {
    method,
    headers: body === undefined ? {} : { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
  const data = res.status === 204 ? {} : await res.json().catch(() => ({}))
  if (!res.ok) throw new HttpError(res.status, (data as { error?: string }).error ?? `${url}: HTTP ${res.status}`)
  return data as T
}
const getJson = <T>(url: string) => request<T>('GET', url)

export const fetchConfig = () => getJson<PlayerConfig>('/api/config')
export const fetchSetlist = () => getJson<PlayerSet[]>('/api/setlist')
export const fetchSession = () => getJson<Session>('/api/session')
export const login = (username: string, password: string) => request<Session>('POST', '/api/auth/login', { username, password })
export const logout = () => request<Session>('POST', '/api/auth/logout')
export const changePassword = (current: string, password: string) => request<void>('POST', '/api/account/password', { current, password })
/** Creates an account, disabled until a moderator approves it (manual validation). */
export const signup = (username: string, password: string) => request<{ status: 'pending' }>('POST', '/api/auth/signup', { username, password })

/** A track as the player streams it: the file, and the access key of this viewer. */
export interface StreamTrack extends TrackInfo {
  key: string
}

export function sliceUrl(track: StreamTrack, from: number, frames: number, format: SliceFormat): string {
  const q = new URLSearchParams({ from: String(from), frames: String(frames), format, v: track.version, k: track.key })
  return `/api/audio/${encodeURIComponent(track.name)}?${q}`
}

export type ExportMode = 'line' | 'mix'

/**
 * Download URL of a set as one stereo FLAC: the line alone, or the mix with these linear gains.
 * The server streams it with a Content-Disposition, so a plain link downloads it.
 */
export function exportUrl(set: PlayerSet, mode: ExportMode, gains: Record<string, number> = {}): string {
  const q = new URLSearchParams({ set: String(set.id), mode })
  if (mode === 'mix') for (const [track, g] of Object.entries(gains)) q.set(track, g.toFixed(6))
  return `/api/export?${q}`
}

/** Spectrum provider for the editors, backed by /api/spectrum (moderators). */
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

// ---------------------------------------------------------------- admin portal
export interface Grant {
  userId: number
  listen: boolean
  download: boolean
}

/** Who may listen to / download a set beyond its grants: nobody else, logged-in accounts, everyone. */
export type Scope = 'private' | 'members' | 'public'
export const SCOPES: Scope[] = ['private', 'members', 'public']
export const SCOPE_LABELS: Record<Scope, string> = { private: 'Privé', members: 'Connectés', public: 'Public' }
export const widest = (a: Scope, b: Scope): Scope => (SCOPES.indexOf(a) >= SCOPES.indexOf(b) ? a : b)
export const narrowest = (a: Scope, b: Scope): Scope => (SCOPES.indexOf(a) <= SCOPES.indexOf(b) ? a : b)

/** A set as the admin edits it. `id` is missing for a set not saved yet. */
export interface AdminSet extends Artist {
  id?: number
  /** Never narrower than `downloadScope`: download implies listen. */
  listenScope: Scope
  downloadScope: Scope
  grants: Grant[]
}

export interface Redaction {
  id?: number
  start: number
  end: number
  note?: string
}

export interface UserRecord extends User {
  disabled: boolean
  /** Created by sign-up, waiting for approval (disabled until then). */
  pending: boolean
  createdAt: string
  approvedAt: string | null
  /** Name of who approved it. */
  approvedBy: string | null
}

export const fetchAdminSetlist = () => getJson<AdminSet[]>('/api/admin/setlist')
export const saveAdminSetlist = (sets: AdminSet[]) => request<AdminSet[]>('PUT', '/api/admin/setlist', sets)
export const fetchRedactions = () => getJson<Redaction[]>('/api/admin/redactions')
export const saveRedactions = (list: Redaction[]) => request<Redaction[]>('PUT', '/api/admin/redactions', list)
export const fetchUsers = () => getJson<UserRecord[]>('/api/admin/users')
export const createUser = (u: { username: string; displayName?: string; password: string; role: Role }) =>
  request<UserRecord>('POST', '/api/admin/users', u)
export const updateUser = (id: number, patch: Partial<{ username: string; displayName: string; password: string; role: Role; disabled: boolean }>) =>
  request<UserRecord>('PATCH', `/api/admin/users/${id}`, patch)
/** Deletes an account (admins), or refuses a sign-up (moderators). */
export const deleteUser = (id: number) => request<void>('DELETE', `/api/admin/users/${id}`)
/** Approves a signed-up account (moderators). */
export const approveUser = (id: number) => request<UserRecord>('POST', `/api/admin/users/${id}/approve`)

// ---------------------------------------------------------------- comments
export interface Comment {
  id: number
  /** Seconds since the start of the recording. */
  at: number
  body: string
  /** Display name (or username) of the author. */
  author: string
  userId: number
  createdAt: string
}
/** For the moderators: with the author's account. */
export interface AdminComment extends Comment {
  username: string
  role: Role
}
export const COMMENT_MAX = 1000
/** The comments the logged-in account may read (none inside the sets closed to it). */
export const fetchComments = () => request<Comment[]>('GET', '/api/comments')
export const postComment = (at: number, body: string) => request<Comment>('POST', '/api/comments', { at, body })
export const fetchAdminComments = () => request<AdminComment[]>('GET', '/api/admin/comments')
export const deleteComment = (id: number) => request<void>('DELETE', `/api/admin/comments/${id}`)
