import { describe, expect, it } from 'vitest'
import { parseSetlistFile, withAccess } from './importSetlist'

const START = '2025-08-08T16:30:00+02:00'
const DAY = 86400

describe('parseSetlistFile', () => {
  it('reads the old setlist.json (ISO datetimes), private by default', () => {
    const r = parseSetlistFile(
      JSON.stringify([
        { name: ' Dj Internet ', start: '2025-08-09T16:09:24+02:00', end: '2025-08-09T19:05:59+02:00', color: '#C9A27E' },
        { name: 'Mira', start: 3600, end: '7200' },
      ]),
      START,
      2 * DAY,
    )
    expect(r.hasAccess).toBe(false)
    expect(r.warnings).toEqual([])
    expect(r.sets).toEqual([
      { name: 'Mira', start: 3600, end: 7200, listenScope: 'private', downloadScope: 'private', grants: [] },
      { name: 'Dj Internet', start: 85164, end: 95759, color: '#c9a27e', listenScope: 'private', downloadScope: 'private', grants: [] },
    ])
  })

  it('reads the export of another instance (seconds since START_DATE)', () => {
    const file = '[{"name":"IL EST 16H47 ! VENDREDI !","start":1014.5,"end":1026,"color":"#e4572e"},{"name":"DJ Ambiance","start":50740,"end":60962.7,"color":"#3a86ff"},{"name":"Igor Branimir","start":60962.7,"end":84983,"color":"#3a86ff"},{"name":"J\'AI FINI MON CABLAGE","start":164574,"end":164600,"color":"#e4572e"}]'
    const r = parseSetlistFile(file, START, 2 * DAY)
    expect(r.sets.map((s) => [s.name, s.start, s.end, s.color])).toEqual([
      ['IL EST 16H47 ! VENDREDI !', 1014.5, 1026, '#e4572e'],
      ['DJ Ambiance', 50740, 60962.7, '#3a86ff'],
      ['Igor Branimir', 60962.7, 84983, '#3a86ff'],
      ["J'AI FINI MON CABLAGE", 164574, 164600, '#e4572e'],
    ])
    expect(r.hasAccess).toBe(false)
  })

  it('keeps the scopes of an admin export', () => {
    const r = parseSetlistFile(JSON.stringify([{ id: 1, name: 'A', start: 0, end: 10, listenScope: 'public', downloadScope: 'members', grants: [] }]), START, DAY)
    expect(r.hasAccess).toBe(true)
    expect(r.sets[0]).toMatchObject({ listenScope: 'public', downloadScope: 'members' })
  })

  it('reads the public flags of older admin exports, drops ids and grants', () => {
    const r = parseSetlistFile(
      JSON.stringify({ sets: [{ id: 7, name: 'A', start: 0, end: 10, publicDownload: true, grants: [{ userId: 3, listen: true }] }] }),
      START,
      DAY,
    )
    expect(r.hasAccess).toBe(true)
    expect(r.sets).toEqual([{ name: 'A', start: 0, end: 10, listenScope: 'public', downloadScope: 'public', grants: [] }])
    expect(r.warnings).toHaveLength(1)
  })

  it('warns about sets outside the recording, rejects unusable files', () => {
    expect(parseSetlistFile(JSON.stringify([{ name: 'Late', start: 2 * DAY, end: 2 * DAY + 60 }]), START, DAY).warnings[0]).toContain('hors')
    expect(() => parseSetlistFile('nope', START, DAY)).toThrow('JSON')
    expect(() => parseSetlistFile('[]', START, DAY)).toThrow('aucun')
    expect(() => parseSetlistFile('{"a":1}', START, DAY)).toThrow('tableau')
    expect(() => parseSetlistFile(JSON.stringify([{ name: 'A', start: 10, end: 5 }]), START, DAY)).toThrow('Set 1 (A)')
    expect(() => parseSetlistFile(JSON.stringify([{ start: 0, end: 5 }]), START, DAY)).toThrow('nom')
    expect(() => parseSetlistFile(JSON.stringify([{ name: 'A', start: 'soon', end: 5 }]), START, DAY)).toThrow('début')
  })

  it('applies the chosen access, listen never narrower than download', () => {
    const base = [{ name: 'A', start: 0, end: 1, listenScope: 'private' as const, downloadScope: 'private' as const, grants: [] }]
    expect(withAccess(base, { listenScope: 'public', downloadScope: 'members' })[0]).toMatchObject({ listenScope: 'public', downloadScope: 'members' })
    expect(withAccess(base, { listenScope: 'private', downloadScope: 'members' })[0]).toMatchObject({ listenScope: 'members', downloadScope: 'members' })
  })
})
