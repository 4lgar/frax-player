// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { complement, mergeRanges, mutedRanges, rangesInWindow, setRights, subtractRanges, trackAccess } from './access.ts'
import { hasRole, type Viewer } from './auth.ts'
import { splitSql } from './db.ts'
import { muteFilter } from './audio.ts'
import type { SetRecord, Snapshot } from './store.ts'

const viewer = (role: Viewer['role'], id = 1): Viewer => ({ id, username: `u${id}`, displayName: null, role })
const set = (start: number, end: number, extra: Partial<SetRecord> = {}): SetRecord => ({
  id: start, name: 's', start, end, listenScope: 'private', downloadScope: 'private', grants: [], ...extra,
})

describe('roles', () => {
  it('are nested', () => {
    expect(hasRole(viewer('admin'), 'moderator')).toBe(true)
    expect(hasRole(viewer('admin'), 'user')).toBe(true)
    expect(hasRole(viewer('moderator'), 'user')).toBe(true)
    expect(hasRole(viewer('moderator'), 'admin')).toBe(false)
    expect(hasRole(viewer('user'), 'moderator')).toBe(false)
    expect(hasRole(null, 'user')).toBe(false)
  })
})

describe('setRights', () => {
  it('scopes, grants, download implies listen, moderators everything', () => {
    const s = set(0, 10, { listenScope: 'public', grants: [{ userId: 2, listen: true, download: true }] })
    expect(setRights(s, null)).toEqual({ listen: true, download: false })
    expect(setRights(s, viewer('user', 2))).toEqual({ listen: true, download: true })
    expect(setRights(set(0, 1, { downloadScope: 'public' }), null)).toEqual({ listen: true, download: true })
    // members: every logged-in account, not anonymous visitors
    const members = set(0, 1, { listenScope: 'public', downloadScope: 'members' })
    expect(setRights(members, null)).toEqual({ listen: true, download: false })
    expect(setRights(members, viewer('user', 9))).toEqual({ listen: true, download: true })
    expect(setRights(set(0, 1, { listenScope: 'members' }), null)).toEqual({ listen: false, download: false })
    expect(setRights(set(0, 1, { listenScope: 'members' }), viewer('user', 9))).toEqual({ listen: true, download: false })
    expect(setRights(set(0, 1), viewer('user'))).toEqual({ listen: false, download: false })
    expect(setRights(set(0, 1), viewer('moderator'))).toEqual({ listen: true, download: true })
  })
})

describe('ranges', () => {
  it('subtract', () => {
    expect(subtractRanges([[0, 10], [20, 30]], [[5, 22], [25, 26]])).toEqual([[0, 5], [22, 25], [26, 30]])
    expect(subtractRanges([[0, 10]], [])).toEqual([[0, 10]])
    expect(subtractRanges([[0, 10]], [[0, 10]])).toEqual([])
  })

  it('merge and complement', () => {
    expect(mergeRanges([[5, 6], [0, 2], [1, 3], [3, 4]])).toEqual([[0, 4], [5, 6]])
    expect(complement([[2, 3], [0, 1]])).toEqual([[1, 2], [3, Infinity]])
    expect(complement([])).toEqual([[0, Infinity]])
  })

  it('muted ranges per track and viewer', () => {
    const data: Snapshot = { sets: [set(10, 20, { listenScope: 'public' }), set(30, 40, { grants: [{ userId: 1, listen: true, download: false }] })], redactions: [{ id: 1, start: 12, end: 13 }] }
    expect(mutedRanges('line', null, data)).toEqual([[0, 10], [20, Infinity]])
    expect(mutedRanges('line', viewer('user'), data)).toEqual([[0, 10], [20, 30], [40, Infinity]])
    expect(mutedRanges('line', viewer('moderator'), data)).toEqual([])
    expect(mutedRanges('ambiance', null, data)).toBe('all')
    // the set at 30–40 is granted to user 1 only: user 2 loses its ambiance too
    expect(mutedRanges('ambiance', viewer('user'), data)).toEqual([[12, 13]])
    expect(mutedRanges('ambiance', viewer('user', 2), data)).toEqual([[12, 13], [30, 40]])
    expect(mutedRanges('line', null, { sets: [], redactions: [] })).toBe('all')
    expect(trackAccess('ambiance', viewer('admin'), data)).toEqual({ name: 'ambiance', access: 'full', key: 'full' })
    expect(trackAccess('ambiance', viewer('user'), data).key).not.toBe(trackAccess('ambiance', viewer('user'), { ...data, redactions: [] }).key)
  })

  it('in a window of samples, with a margin', () => {
    // 100 Hz, window = samples 50..150, margin 5
    expect(rangesInWindow([[0, 1], [2, Infinity]], 100, 50, 100, 5)).toEqual([[-5, 50]])
    expect(rangesInWindow([[1.4, Infinity]], 100, 50, 100, 5)).toEqual([[90, 105]])
    expect(rangesInWindow([[1.52, 2]], 100, 50, 100, 5)).toEqual([[102, 105]])
  })
})

describe('muteFilter', () => {
  it('nothing, all, or a per-sample gain', () => {
    expect(muteFilter([], 100, 10)).toBeNull()
    expect(muteFilter([[200, 300]], 100, 10)).toBeNull()
    expect(muteFilter([[-10, 150]], 100, 10)).toBe('volume=0')
    expect(muteFilter([[20, 30]], 100, 10)).toBe('aeval=exprs=val(ch)*clip(max((20)-n\\,n-(29))/10\\,0\\,1):channel_layout=same')
  })
})

describe('splitSql', () => {
  it('drops comment lines and splits on ; at the end of a line', () => {
    expect(splitSql('-- a; comment\nCREATE TABLE a (x INT);\n\nCREATE TABLE b (y INT) -- tail\n;\n')).toEqual(['CREATE TABLE a (x INT)', 'CREATE TABLE b (y INT) -- tail'])
  })
})
