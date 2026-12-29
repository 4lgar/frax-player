// @vitest-environment node
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { loadConfig, offsetOf } from './config.ts'
import { parseSetlist, setlistReader } from './setlist.ts'

const START = '2025-08-08T16:30:00+02:00'

describe('parseSetlist', () => {
  it('accepts seconds and ISO datetimes, sorted by start', () => {
    expect(
      parseSetlist(
        [
          { name: ' Brume ', start: 7200, end: 9000 },
          { name: 'Mira', start: '2025-08-08T17:30:00+02:00', end: '2025-08-08T16:30:00Z' },
        ],
        START,
      ),
    ).toEqual([
      { name: 'Mira', start: 3600, end: 7200 },
      { name: 'Brume', start: 7200, end: 9000 },
    ])
  })

  it('rejects bad entries with their index', () => {
    expect(() => parseSetlist({}, START)).toThrow('array')
    expect(() => parseSetlist([{ name: '', start: 0, end: 1 }], START)).toThrow('setlist[0].name')
    expect(() => parseSetlist([{ name: 'a', start: 'soon', end: 1 }], START)).toThrow('setlist[0].start')
    expect(() => parseSetlist([{ name: 'a', start: 0, end: 1 }, { name: 'b', start: 5, end: 5 }], START)).toThrow(
      'setlist[1] ends before it starts',
    )
  })
})

describe('setlistReader', () => {
  it('treats a missing or empty file as an empty setlist, and follows changes', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'frax-setlist-'))
    const file = join(dir, 'setlist.json')
    const read = setlistReader(file, START)
    expect(await read()).toEqual([])
    writeFileSync(file, '')
    expect(await read()).toEqual([])
    writeFileSync(file, JSON.stringify([{ name: 'A', start: 0, end: 60 }]))
    // mtime resolution: make sure the change is seen as one
    const { utimesSync } = await import('node:fs')
    utimesSync(file, new Date(), new Date(Date.now() + 2000))
    expect(await read()).toEqual([{ name: 'A', start: 0, end: 60 }])
  })
})

describe('config', () => {
  it('reads the environment, with defaults', () => {
    const c = loadConfig({ AUDIO_DIR: '/audio', LINE_FILE: 'l.flac', START_DATE: '2025-08-08T16:30:00+02:00' })
    expect(c.audioDir).toBe('/audio')
    expect(c.files).toEqual({ ambiance: 'ambiance.flac', line: 'l.flac' })
    expect(c.utcOffsetMinutes).toBe(120)
    expect(c.port).toBe(3000)
    expect(() => loadConfig({ PORT: 'x' })).toThrow('PORT')
    expect(() => loadConfig({ START_DATE: 'nope' })).toThrow('START_DATE')
  })

  it('reads the offset of an ISO date', () => {
    expect(offsetOf('2025-08-08T16:30:00+02:00')).toBe(120)
    expect(offsetOf('2025-08-08T16:30:00-0330')).toBe(-210)
    expect(offsetOf('2025-08-08T16:30:00Z')).toBe(0)
  })
})
