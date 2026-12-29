// @vitest-environment node
/** API tests on two short generated FLAC files (needs ffmpeg / ffprobe on the PATH). */
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { buildApp } from './app.ts'
import { loadConfig } from './config.ts'

const dir = mkdtempSync(join(tmpdir(), 'frax-app-'))
const audioDir = join(dir, 'audio')
let app: ReturnType<typeof buildApp>
const env = () => ({
  AUDIO_DIR: audioDir,
  AMBIANCE_FILE: 'amb.flac',
  SETLIST_FILE: join(dir, 'setlist.json'),
  CACHE_DIR: join(dir, 'cache'),
  STATIC_DIR: join(dir, 'none'),
})

/** `seconds` of stereo audio, with a click every second (so offsets are checkable). */
function makeFlac(file: string, seconds: number) {
  execFileSync('ffmpeg', [
    '-v', 'error', '-y',
    '-f', 'lavfi', '-i', `aevalsrc='if(lt(mod(n\\,44100)\\,10)\\,0.5\\,0)':s=44100:d=${seconds}`,
    '-ac', '2', '-c:a', 'flac', '-sample_fmt', 's16', file,
  ])
}

beforeAll(() => {
  mkdirSync(audioDir)
  makeFlac(join(audioDir, 'amb.flac'), 4)
  makeFlac(join(audioDir, 'line.flac'), 5)
  writeFileSync(join(dir, 'setlist.json'), JSON.stringify([{ name: 'Mira', start: '2025-08-08T16:30:02+02:00', end: 4 }]))
  app = buildApp(loadConfig(env()))
})
afterAll(() => app.close())

describe('API', () => {
  it('GET /api/config gives rate, length and track versions', async () => {
    const res = await app.inject('/api/config')
    expect(res.statusCode).toBe(200)
    const body = res.json()
    expect(body).toMatchObject({ startDate: '2025-08-08T16:30:00+02:00', utcOffsetMinutes: 120, sampleRate: 44100, frames: 5 * 44100, duration: 5 })
    expect(body.tracks.map((t: { name: string; frames: number }) => [t.name, t.frames])).toEqual([
      ['ambiance', 4 * 44100],
      ['line', 5 * 44100],
    ])
  })

  it('GET /api/setlist normalizes the file', async () => {
    expect((await app.inject('/api/setlist')).json()).toEqual([{ name: 'Mira', start: 2, end: 4 }])
  })

  it('GET /api/audio returns sample-accurate WAV slices', async () => {
    const res = await app.inject('/api/audio/line?from=44095&frames=1000&format=wav')
    expect(res.statusCode).toBe(200)
    expect(res.headers['content-type']).toBe('audio/wav')
    const pcm = new Int16Array(res.rawPayload.buffer.slice(res.rawPayload.byteOffset + 44, res.rawPayload.byteOffset + res.rawPayload.length))
    expect(pcm.length).toBe(2000)
    const firstClick = pcm.findIndex((v) => v !== 0) / 2
    expect(firstClick).toBe(5) // the click at sample 44100
  })

  it('GET /api/audio returns FLAC by default, cut at the end of the track', async () => {
    const res = await app.inject('/api/audio/ambiance?from=176000&frames=10000&v=1')
    expect(res.statusCode).toBe(200)
    expect(res.headers['content-type']).toBe('audio/flac')
    expect(res.headers['cache-control']).toContain('immutable')
    expect(res.rawPayload.subarray(0, 4).toString()).toBe('fLaC')
    const out = join(dir, 'slice.flac')
    writeFileSync(out, res.rawPayload)
    const frames = execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'stream=duration_ts', '-of', 'csv=p=0', out]).toString()
    // STREAMINFO of a piped FLAC has no total: count decoded samples instead
    const decoded = execFileSync('ffmpeg', ['-v', 'error', '-i', out, '-f', 's16le', '-ac', '2', '-']).length / 4
    expect(decoded).toBe(4 * 44100 - 176000)
    expect(frames).toBeDefined()
  })

  it('rejects bad audio requests', async () => {
    expect((await app.inject('/api/audio/drums?from=0&frames=10')).statusCode).toBe(404)
    expect((await app.inject('/api/audio/line?from=-1&frames=10')).statusCode).toBe(400)
    expect((await app.inject('/api/audio/line?from=0&frames=99999999')).statusCode).toBe(400)
    expect((await app.inject('/api/audio/line?from=999999999&frames=10')).statusCode).toBe(416)
  })
})

describe('export', () => {
  /** A click in the generated files: 0.5 in mono, upmixed to stereo at −3 dB. */
  const CLICK = 11585
  /** Writes the response, returns its STREAMINFO length and decoded left-channel samples. */
  function decode(payload: Buffer, name: string) {
    const out = join(dir, name)
    writeFileSync(out, payload)
    const declared = Number(execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'stream=duration_ts', '-of', 'csv=p=0', out]).toString())
    const raw = execFileSync('ffmpeg', ['-v', 'error', '-i', out, '-f', 's16le', '-ac', '2', '-'])
    const pcm = new Int16Array(raw.buffer, raw.byteOffset, raw.length / 2)
    return { declared, frames: pcm.length / 2, left: pcm.filter((_, i) => i % 2 === 0) }
  }

  it('exports the line of a range as a stereo FLAC with its length in the header', async () => {
    const res = await app.inject('/api/export?from=0.5&to=4.75&mode=line&name=Mira%20%C3%89t%C3%A9')
    expect(res.statusCode).toBe(200)
    expect(res.headers['content-type']).toBe('audio/flac')
    expect(res.headers['content-disposition']).toContain(`filename="FRAX 2025-08-08 Mira Ete (line).flac"`)
    expect(res.headers['content-disposition']).toContain(`filename*=UTF-8''FRAX%202025-08-08%20Mira%20%C3%89t%C3%A9%20%28line%29.flac`)
    const { declared, frames, left } = decode(res.rawPayload, 'line-export.flac')
    expect(frames).toBe(4.25 * 44100)
    expect(declared).toBe(frames)
    // clicks of the line every second, from 0.5 s: at 22050, 66150, …
    expect(left.findIndex((v) => v !== 0)).toBe(22050)
    expect(left[22050]).toBe(CLICK) // as recorded
  })

  it('exports the mix with the given gains, as long as the longest track', async () => {
    const res = await app.inject('/api/export?from=3&to=6&mode=mix&ambiance=0.5&line=0.25')
    expect(res.statusCode).toBe(200)
    const { declared, frames, left } = decode(res.rawPayload, 'mix-export.flac')
    // line ends at 5 s, ambiance at 4 s
    expect(frames).toBe(2 * 44100)
    expect(declared).toBe(frames)
    expect(left[0]).toBeCloseTo(CLICK * (0.5 + 0.25), -1) // click at 3 s on both tracks
    expect(left[44100]).toBeCloseTo(CLICK * 0.25, -1) // click at 4 s: line only
  })

  it('rejects bad export requests', async () => {
    expect((await app.inject('/api/export?from=0&to=1&mode=wav')).statusCode).toBe(400)
    expect((await app.inject('/api/export?from=2&to=1&mode=line')).statusCode).toBe(400)
    expect((await app.inject('/api/export?from=0&to=1&mode=mix&line=9')).statusCode).toBe(400)
    expect((await app.inject('/api/export?from=0&to=1&mode=mix&line=0&ambiance=0')).statusCode).toBe(416)
    expect((await app.inject('/api/export?from=10&to=11&mode=line')).statusCode).toBe(416)
  })
})

describe('setlist saving', () => {
  it('PUT /api/setlist validates, writes ISO datetimes and keeps the previous version', async () => {
    const res = await app.inject({
      method: 'PUT',
      url: '/api/setlist',
      payload: [
        { name: 'Brume', start: 3, end: 4.5, color: '#2EC4B6' },
        { name: 'Mira', start: 0, end: 3 },
      ],
    })
    expect(res.statusCode).toBe(200)
    expect(res.json()).toEqual([
      { name: 'Mira', start: 0, end: 3 },
      { name: 'Brume', start: 3, end: 4.5, color: '#2ec4b6' },
    ])
    expect(JSON.parse(readFileSync(join(dir, 'setlist.json'), 'utf8'))).toEqual([
      { name: 'Mira', start: '2025-08-08T16:30:00+02:00', end: '2025-08-08T16:30:03+02:00' },
      { name: 'Brume', start: '2025-08-08T16:30:03+02:00', end: '2025-08-08T16:30:04.500+02:00', color: '#2ec4b6' },
    ])
    expect(readdirSync(join(dir, 'setlist-history'))).toHaveLength(1)
    expect((await app.inject('/api/setlist')).json()).toHaveLength(2)
    const bad = await app.inject({ method: 'PUT', url: '/api/setlist', payload: [{ name: 'X', start: 0, end: 1, color: 'red' }] })
    expect(bad.statusCode).toBe(400)
    expect(bad.json().error).toContain('color')
  })

  it('requires the token when SETLIST_TOKEN is set', async () => {
    const locked = buildApp(loadConfig({ ...env(), SETLIST_TOKEN: 's3cret' }))
    expect((await locked.inject('/api/config')).json().setlistAuth).toBe('token')
    const put = (authorization?: string) =>
      locked.inject({ method: 'PUT', url: '/api/setlist', payload: [], headers: authorization ? { authorization } : {} })
    expect((await put()).statusCode).toBe(401)
    expect((await put('Bearer nope')).statusCode).toBe(401)
    expect((await put('Bearer s3cret')).statusCode).toBe(200)
    await locked.close()
  })
})

describe('spectrum', () => {
  it('answers 202 while analysing, then the overview rows', async () => {
    let res = await app.inject('/api/spectrum/line?from=0&to=5&buckets=5')
    for (let i = 0; i < 100 && res.statusCode === 202; i++) {
      expect(res.json()).toMatchObject({ status: 'pending' })
      await new Promise((r) => setTimeout(r, 50))
      res = await app.inject('/api/spectrum/line?from=0&to=5&buckets=5')
    }
    expect(res.statusCode).toBe(200)
    expect(res.headers['x-spectrum-bands']).toBe('32')
    expect(res.rawPayload.length).toBe(5 * 33)
    // a click every second: every row has a strong peak
    for (let r = 0; r < 5; r++) expect(res.rawPayload[r * 33]).toBeGreaterThan(200)
    expect(readdirSync(join(dir, 'cache')).some((f) => f.startsWith('line-'))).toBe(true)
  })

  it('analyses zoomed-in windows directly, and pads past the end', async () => {
    const res = await app.inject('/api/spectrum/ambiance?from=3.5&to=4.5&buckets=10')
    expect(res.statusCode).toBe(200)
    const peaks = Array.from({ length: 10 }, (_, i) => res.rawPayload[i * 33]!)
    // ambiance is 4 s long: the click at 4 s is past its end; rows after 4 s are silent
    expect(peaks.slice(5).every((p) => p === 0)).toBe(true)
    expect((await app.inject('/api/spectrum/line?from=0&to=1&buckets=0')).statusCode).toBe(400)
  })
})
