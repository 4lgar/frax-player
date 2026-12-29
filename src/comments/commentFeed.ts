/**
 * Comments read during playback: those the position passes over are queued and shown one after
 * the other (a carousel), each for a few seconds; the top drawer closes when the queue is empty.
 * A jump (seek, drag, pause then play elsewhere) shows nothing: only steady playback reads.
 */
import { computed, ref } from 'vue'
import type { Comment } from '@/lib/api'

/** How long one comment stays shown. */
export const COMMENT_SHOW_MS = 5000
/** A step of the position larger than this is a jump, not playback. */
const MAX_STEP = 3

/** The comments in (from, to]: crossed by the playback going from `from` to `to`. */
export function crossed(comments: readonly Comment[], from: number, to: number): Comment[] {
  if (!(to > from) || to - from > MAX_STEP) return []
  return comments.filter((c) => c.at > from && c.at <= to).sort((a, b) => a.at - b.at || a.id - b.id)
}

export function useCommentFeed(showMs = COMMENT_SHOW_MS) {
  const queue = ref<Comment[]>([])
  /** Position of the shown one in the run (1-based) and the run's size, for "2 / 3". */
  const index = ref(0)
  const total = ref(0)
  const current = computed(() => queue.value[0] ?? null)
  let timer: ReturnType<typeof setTimeout> | undefined

  function next() {
    queue.value = queue.value.slice(1)
    if (queue.value.length) {
      index.value++
      timer = setTimeout(next, showMs)
    } else {
      timer = undefined
      index.value = total.value = 0
    }
  }
  function push(comments: Comment[]) {
    const fresh = comments.filter((c) => !queue.value.some((q) => q.id === c.id))
    if (!fresh.length) return
    queue.value = [...queue.value, ...fresh]
    total.value += fresh.length
    if (!timer) {
      index.value = 1
      timer = setTimeout(next, showMs)
    }
  }
  /** Playback went from `from` to `to`: queues the comments passed. */
  function advance(comments: readonly Comment[], from: number, to: number) {
    push(crossed(comments, from, to))
  }
  function clear() {
    clearTimeout(timer)
    timer = undefined
    queue.value = []
    index.value = total.value = 0
  }
  return { current, index, total, advance, push, clear, skip: () => (clearTimeout(timer), next()) }
}
