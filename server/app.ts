/**
 * Hello-world of the FRAX player server, same layout as the real one:
 *   GET /api/health   what the real player will need on the host (Node, ffmpeg, folders)
 *   GET /*            built client (dist/), when present
 */
import { execFile } from 'node:child_process'
import { existsSync } from 'node:fs'
import { mkdir, readdir, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { promisify } from 'node:util'
import fastifyStatic from '@fastify/static'
import Fastify, { type FastifyInstance } from 'fastify'
import type { Config } from './config.ts'

const run = promisify(execFile)

export interface Check {
  ok: boolean
  detail: string
}

export interface Health {
  node: string
  nodeEnv: string
  platform: string
  cwd: string
  uptime: number
  checks: Record<'ffmpeg' | 'ffprobe' | 'audioDir' | 'dataDir', Check>
}

/** First line of `<bin> -version`, or why it failed. */
async function tool(bin: string): Promise<Check> {
  try {
    const { stdout } = await run(bin, ['-version'], { timeout: 5000 })
    return { ok: true, detail: stdout.split('\n')[0]!.trim() }
  } catch (err) {
    return { ok: false, detail: (err as Error).message }
  }
}

async function audioDir(dir: string): Promise<Check> {
  try {
    const flacs = (await readdir(dir)).filter((f) => f.toLowerCase().endsWith('.flac'))
    return { ok: true, detail: `${dir}: ${flacs.length ? flacs.join(', ') : 'no FLAC file yet'}` }
  } catch (err) {
    return { ok: false, detail: `${dir}: ${(err as Error).message}` }
  }
}

/** The real player writes the setlist and the spectrum cache there. */
async function dataDir(dir: string): Promise<Check> {
  const probe = join(dir, `.write-test-${process.pid}`)
  try {
    await mkdir(dir, { recursive: true })
    await writeFile(probe, 'ok')
    await rm(probe)
    return { ok: true, detail: `${dir}: writable` }
  } catch (err) {
    return { ok: false, detail: `${dir}: ${(err as Error).message}` }
  }
}

export function buildApp(config: Config, opts: { logger?: boolean } = {}): FastifyInstance {
  const app = Fastify({ logger: opts.logger ?? false })

  app.get('/api/health', async (): Promise<Health> => {
    const [ffmpeg, ffprobe, audio, data] = await Promise.all([
      tool(config.ffmpeg),
      tool(config.ffprobe),
      audioDir(config.audioDir),
      dataDir(config.dataDir),
    ])
    return {
      node: process.version,
      nodeEnv: process.env.NODE_ENV ?? '(unset)',
      platform: `${process.platform} ${process.arch}`,
      cwd: process.cwd(),
      uptime: Math.round(process.uptime()),
      checks: { ffmpeg, ffprobe, audioDir: audio, dataDir: data },
    }
  })

  if (existsSync(join(config.staticDir, 'index.html'))) {
    app.register(fastifyStatic, { root: config.staticDir, wildcard: false })
    // Single page: anything that is not an API route or a file gets the page.
    app.setNotFoundHandler((req, reply) =>
      req.method === 'GET' && !req.url.startsWith('/api/')
        ? reply.header('Cache-Control', 'no-cache').sendFile('index.html')
        : reply.code(404).send({ error: 'Not found' }),
    )
  }

  return app
}
