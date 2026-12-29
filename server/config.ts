/**
 * Server settings, all from environment variables (same names as the real player).
 * Relative paths are resolved from the current working directory.
 */
import { resolve } from 'node:path'
import ffprobeInstaller from '@ffprobe-installer/ffprobe'
import ffmpegStatic from 'ffmpeg-static'

export interface Config {
  host: string
  port: number
  /** Folder that will hold the two FLAC files. */
  audioDir: string
  /** Writable folder (setlist, spectrum cache). */
  dataDir: string
  /** Built client (vite build). Not served when missing (dev: vite serves it). */
  staticDir: string
  /** FFMPEG / FFPROBE, else the static binaries installed by npm (hosts without ffmpeg), else the PATH. */
  ffmpeg: string
  ffprobe: string
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  return {
    host: env.HOST ?? '0.0.0.0',
    port: int(env.PORT, 3000, 'PORT'),
    audioDir: resolve(env.AUDIO_DIR ?? 'audio'),
    dataDir: resolve(env.DATA_DIR ?? 'data'),
    staticDir: resolve(env.STATIC_DIR ?? 'dist'),
    ffmpeg: env.FFMPEG || ffmpegStatic || 'ffmpeg',
    ffprobe: env.FFPROBE || ffprobeInstaller.path || 'ffprobe',
  }
}

function int(raw: string | undefined, fallback: number, name: string): number {
  if (raw === undefined || raw === '') return fallback
  const n = Number(raw)
  if (!Number.isInteger(n)) throw new Error(`${name} must be an integer: ${raw}`)
  return n
}
