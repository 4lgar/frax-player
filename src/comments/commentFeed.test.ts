import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Comment } from '@/lib/api'
import { crossed, useCommentFeed } from './commentFeed'

const c = (id: number, at: number): Comment => ({ id, at, body: `c${id}`, author: 'a', userId: 1, createdAt: '' })
const all = [c(1, 10.5), c(2, 11), c(3, 11), c(4, 40)]

describe('crossed', () => {
  it('takes the comments passed during steady playback, not on jumps', () => {
    expect(crossed(all, 10, 11).map((x) => x.id)).toEqual([1, 2, 3])
    expect(crossed(all, 11, 12)).toEqual([])
    expect(crossed(all, 9, 40)).toEqual([]) // a seek
    expect(crossed(all, 12, 10)).toEqual([]) // backwards
  })
})

describe('useCommentFeed', () => {
  beforeEach(() => vi.useFakeTimers())
  afterEach(() => vi.useRealTimers())

  it('shows the comments one after the other, then closes', () => {
    const feed = useCommentFeed(5000)
    feed.advance(all, 10, 11)
    expect([feed.current.value?.id, feed.index.value, feed.total.value]).toEqual([1, 1, 3])
    vi.advanceTimersByTime(5000)
    expect([feed.current.value?.id, feed.index.value]).toEqual([2, 2])
    feed.advance(all, 39, 40) // one more arrives during the run
    expect(feed.total.value).toBe(4)
    feed.advance(all, 39, 40) // already queued
    expect(feed.total.value).toBe(4)
    vi.advanceTimersByTime(10000)
    expect(feed.current.value?.id).toBe(4)
    vi.advanceTimersByTime(5000)
    expect([feed.current.value, feed.index.value, feed.total.value]).toEqual([null, 0, 0])
  })
})
