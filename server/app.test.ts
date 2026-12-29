// @vitest-environment node
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { buildApp, type Health } from './app.ts'
import { loadConfig } from './config.ts'

const dir = mkdtempSync(join(tmpdir(), 'frax-hello-'))
mkdirSync(join(dir, 'dist'))
writeFileSync(join(dir, 'dist', 'index.html'), '<p>page</p>')
const app = buildApp(
  loadConfig({ AUDIO_DIR: join(dir, 'audio'), DATA_DIR: join(dir, 'data'), STATIC_DIR: join(dir, 'dist') }),
)

describe('server', () => {
  it('reports the host checks', async () => {
    const res = await app.inject('/api/health')
    expect(res.statusCode).toBe(200)
    const body = res.json<Health>()
    expect(body.node).toBe(process.version)
    expect(body.checks.dataDir.ok).toBe(true)
    expect(body.checks.audioDir.ok).toBe(false) // folder does not exist
  })

  it('serves the page for client routes, 404 for unknown API routes', async () => {
    expect((await app.inject('/some/route')).body).toBe('<p>page</p>')
    expect((await app.inject('/api/nope')).statusCode).toBe(404)
  })
})
