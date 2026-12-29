/**
 * Server settings, all from environment variables (container-friendly).
 * Relative paths are resolved from the current working directory.
 */
import { resolve } from 'node:path'
import ffprobeInstaller from '@ffprobe-installer/ffprobe'
import ffmpegStatic from 'ffmpeg-static'

/** The two tracks streamed to the client, in mixing order. */
export const TRACKS = ['ambiance', 'line'] as const
export type TrackName = (typeof TRACKS)[number]

export interface Config {
  host: string
  port: number
  /** Folder holding the two FLAC files (a volume in a container). */
  audioDir: string
  /** File names inside `audioDir`, by track. */
  files: Record<TrackName, string>
  /** MariaDB: `mariadb://user:password@host:port/database`. */
  databaseUrl: string
  /** Legacy setlist JSON file, imported once into the database (missing = nothing to import). */
  setlistFile: string
  /** First admin, created at startup when the database has no admin. */
  adminUsername: string
  adminPassword: string
  /** Behind a reverse proxy (Infomaniak): client address and https from X-Forwarded-* headers. */
  trustProxy: boolean
  /** Spectrum analyses (a few MB per track), kept across restarts. */
  cacheDir: string
  /** Datetime of the first sample of both files (ISO with offset). */
  startDate: string
  /** Offset used by the client to show wall-clock time. */
  utcOffsetMinutes: number
  /** Built client (vite build). Not served when missing (dev: vite serves it). */
  staticDir: string
  /** FFMPEG / FFPROBE, else the static binaries installed by npm (hosts without ffmpeg), else the PATH. */
  ffmpeg: string
  ffprobe: string
  /** Max concurrent ffmpeg processes slicing audio. */
  maxSlicers: number
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const startDate = env.START_DATE ?? '2025-08-08T16:30:00+02:00'
  if (!Number.isFinite(Date.parse(startDate))) throw new Error(`START_DATE is not a valid date: ${startDate}`)
  return {
    host: env.HOST ?? '0.0.0.0',
    port: int(env.PORT, 3000, 'PORT'),
    audioDir: resolve(env.AUDIO_DIR ?? 'audio'),
    files: {
      ambiance: env.AMBIANCE_FILE ?? 'ambiance.flac',
      line: env.LINE_FILE ?? 'line.flac',
    },
    databaseUrl: env.DATABASE_URL ?? '',
    setlistFile: resolve(env.SETLIST_FILE ?? 'data/setlist.json'),
    adminUsername: env.ADMIN_USERNAME ?? '',
    adminPassword: env.ADMIN_PASSWORD ?? '',
    trustProxy: /^(1|true|yes)$/i.test(env.TRUST_PROXY ?? ''),
    cacheDir: resolve(env.CACHE_DIR ?? 'data/cache'),
    startDate,
    utcOffsetMinutes: int(env.UTC_OFFSET_MINUTES, offsetOf(startDate), 'UTC_OFFSET_MINUTES'),
    staticDir: resolve(env.STATIC_DIR ?? 'dist'),
    ffmpeg: env.FFMPEG || ffmpegStatic || 'ffmpeg',
    ffprobe: env.FFPROBE || ffprobeInstaller.path || 'ffprobe',
    maxSlicers: int(env.MAX_SLICERS, 8, 'MAX_SLICERS'),
  }
}

function int(raw: string | undefined, fallback: number, name: string): number {
  if (raw === undefined || raw === '') return fallback
  const n = Number(raw)
  if (!Number.isInteger(n)) throw new Error(`${name} must be an integer: ${raw}`)
  return n
}

/** Offset written in an ISO date ("+02:00" → 120, "Z" → 0); 0 when there is none. */
export function offsetOf(iso: string): number {
  const m = /([+-])(\d{2}):?(\d{2})$/.exec(iso)
  if (!m) return 0
  return (m[1] === '-' ? -1 : 1) * (Number(m[2]) * 60 + Number(m[3]))
}
