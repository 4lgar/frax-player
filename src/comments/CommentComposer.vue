<script setup lang="ts">
/**
 * In-watch panel (pusher at 8 o'clock) to write a comment, pinned to the moment being played
 * when the panel opened. Playback does not move it (it would run while typing), but moving a hand
 * (the day hand on the ring stays reachable around the panel) or any jump does: the comment goes
 * where the listener points. "Maintenant" takes the current moment again. Ctrl/Cmd+Enter sends.
 * Second tab, "Liste": every comment the account reads; a click takes the hands to its moment.
 */
import { computed, nextTick, onMounted, ref, watch } from 'vue'
import { COMMENT_MAX, postComment, type Comment } from '@/lib/api'

const props = defineProps<{
  /** Current position (seconds since the start). */
  timestamp: number
  /** Label of a moment, as on the clock. */
  formatAt: (ts: number) => string
  /** A hand is being dragged: the moment follows it. */
  dragging?: boolean
  /** The comments shown in the "Liste" tab. */
  comments?: Comment[]
}>()
const emit = defineEmits<{ posted: [comment: Comment]; close: []; seek: [timestamp: number] }>()

const tab = ref<'write' | 'list'>('write')
const sorted = computed(() => [...(props.comments ?? [])].sort((a, b) => a.at - b.at || a.id - b.id))
/** The last comment at or before the position: the one "being heard". */
const currentId = computed(() => sorted.value.filter((c) => c.at <= props.timestamp).at(-1)?.id ?? null)
const listRef = ref<HTMLElement | null>(null)
watch(tab, async (t) => {
  if (t !== 'list') return
  await nextTick()
  listRef.value?.querySelector('[aria-current="true"]')?.scrollIntoView({ block: 'center' })
})

const at = ref(props.timestamp)
/** A step of the position larger than playback makes (or backwards) is a jump. */
const MAX_STEP = 3
watch(
  () => props.timestamp,
  (to, from) => {
    if (props.dragging || to < from || to - from > MAX_STEP) at.value = to
  },
)
// the drag's last value (rounded on release)
watch(
  () => props.dragging,
  (d, was) => was && !d && (at.value = props.timestamp),
)
const body = ref('')
const busy = ref(false)
const message = ref('')
const failed = ref(false)
const textRef = ref<HTMLTextAreaElement | null>(null)
const length = computed(() => [...body.value.trim()].length)
const tooLong = computed(() => length.value > COMMENT_MAX)
onMounted(() => textRef.value?.focus({ preventScroll: true }))

async function send() {
  if (!length.value || tooLong.value || busy.value) return
  busy.value = true
  message.value = ''
  try {
    const comment = await postComment(at.value, body.value)
    body.value = ''
    failed.value = false
    message.value = 'Commentaire publié'
    emit('posted', comment)
    setTimeout(() => emit('close'), 1200)
  } catch (err) {
    failed.value = true
    message.value = (err as Error).message
  } finally {
    busy.value = false
  }
}
function onKey(e: KeyboardEvent) {
  if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
    e.preventDefault()
    void send()
  }
}
</script>

<template>
  <div class="cc">
    <header class="cc-head cc-tabs" role="tablist">
      <button type="button" role="tab" class="cc-tab" :class="{ 'cc-tab--on': tab === 'write' }" :aria-selected="tab === 'write'" @click="tab = 'write'">
        Écrire
      </button>
      <button type="button" role="tab" class="cc-tab" :class="{ 'cc-tab--on': tab === 'list' }" :aria-selected="tab === 'list'" @click="tab = 'list'">
        Liste<template v-if="sorted.length"> ({{ sorted.length }})</template>
      </button>
    </header>
    <ul v-if="tab === 'list'" ref="listRef" class="cc-list" role="tabpanel">
      <li v-for="c in sorted" :key="c.id">
        <button
          type="button"
          class="cc-item"
          :class="{ 'cc-item--on': c.id === currentId }"
          :aria-current="c.id === currentId"
          :title="`Aller à ${formatAt(c.at)}`"
          @click="emit('seek', c.at)"
        >
          <span class="cc-item-head">
            <strong class="cc-item-author">{{ c.author }}</strong>
            <span class="cc-item-at">{{ formatAt(c.at) }}</span>
          </span>
          <span class="cc-item-body">{{ c.body }}</span>
        </button>
      </li>
      <li v-if="!sorted.length" class="cc-empty">Aucun commentaire pour l'instant.</li>
    </ul>
    <form v-else class="cc-body" role="tabpanel" @submit.prevent="send">
      <div class="cc-at">
        <span class="cc-at-label">À</span>
        <strong>{{ formatAt(at) }}</strong>
        <button v-if="Math.floor(at) !== Math.floor(timestamp)" type="button" class="cc-link" @click="at = timestamp">Maintenant</button>
      </div>
      <textarea
        ref="textRef"
        v-model="body"
        class="cc-text"
        aria-label="Commentaire"
        placeholder="Votre commentaire sur ce moment…"
        @keydown="onKey"
        @keydown.space.stop
      />
      <div class="cc-foot">
        <span class="cc-count" :class="{ 'cc-count--over': tooLong }">{{ length }} / {{ COMMENT_MAX }}</span>
        <span v-if="message" class="cc-message" :class="{ 'cc-message--error': failed }" role="status">{{ message }}</span>
      </div>
      <button type="submit" class="cc-btn" :disabled="!length || tooLong || busy">{{ busy ? 'Envoi…' : 'Envoyer' }}</button>
    </form>
  </div>
</template>

<style scoped>
.cc {
  display: flex;
  flex-direction: column;
  width: 100%;
  height: 100%;
  background: var(--bg);
  color: var(--text);
  font-family: var(--font-frax);
}
/* same header as the Tracklist */
.cc-head {
  flex: none;
  padding: 10px 12px 8px;
  border-bottom: 1.5px solid var(--text);
  font-size: 16px;
  font-weight: 700;
  letter-spacing: 0.2em;
  text-transform: uppercase;
}
.cc-tabs {
  display: flex;
  gap: 4px;
  padding: 6px 6px 0;
}
.cc-tab {
  flex: 1;
  min-width: 0;
  padding: 6px 4px 5px;
  border: 0;
  border-radius: 2px 2px 0 0;
  background: none;
  color: var(--muted);
  font: inherit;
  font-size: 13px;
  letter-spacing: 0.16em;
  text-transform: uppercase;
  white-space: nowrap;
  cursor: pointer;
}
.cc-tab:hover,
.cc-tab:focus-visible {
  color: var(--text);
  outline: none;
}
/* chosen: inverted, like the active row of the tracklist */
.cc-tab--on,
.cc-tab--on:hover {
  background: var(--text);
  color: var(--bg);
}
.cc-list {
  flex: 1;
  min-height: 0;
  margin: 0;
  padding: 4px 0;
  overflow-y: auto;
  list-style: none;
}
.cc-item {
  display: flex;
  flex-direction: column;
  gap: 2px;
  width: 100%;
  padding: 6px 12px;
  border: 0;
  background: none;
  color: var(--text);
  font: inherit;
  text-align: left;
  cursor: pointer;
}
.cc-item:hover,
.cc-item:focus-visible {
  background: #161616;
  outline: none;
}
/* the one being heard: inverted, like the current set of the tracklist */
.cc-item--on,
.cc-item--on:hover {
  background: var(--text);
  color: var(--bg);
}
.cc-item-head {
  display: flex;
  gap: 8px;
  align-items: baseline;
  font-size: 12px;
  letter-spacing: 0.1em;
  text-transform: uppercase;
}
.cc-item-author {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.cc-item-at {
  margin-left: auto;
  white-space: nowrap;
  opacity: 0.7;
}
.cc-item-body {
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
  overflow: hidden;
  font-size: 14px;
  line-height: 1.25;
  overflow-wrap: anywhere;
}
.cc-empty {
  padding: 10px 12px;
  color: var(--muted);
  font-size: 14px;
}
.cc-body {
  flex: 1;
  min-height: 0;
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 10px 12px 12px;
}
.cc-at {
  display: flex;
  align-items: baseline;
  gap: 8px;
  font-size: 15px;
}
.cc-at-label {
  color: var(--muted);
  font-size: 11px;
  font-weight: 700;
  letter-spacing: 0.16em;
  text-transform: uppercase;
}
.cc-link {
  margin-left: auto;
  padding: 0;
  border: 0;
  background: none;
  color: var(--muted);
  font: inherit;
  font-size: 11px;
  font-weight: 700;
  letter-spacing: 0.14em;
  text-transform: uppercase;
  cursor: pointer;
}
.cc-link:hover,
.cc-link:focus-visible {
  color: var(--text);
  outline: none;
}
.cc-text {
  flex: 1;
  min-height: 60px;
  padding: 8px;
  border: 1.5px solid var(--muted);
  border-radius: 2px;
  background: var(--bg);
  color: var(--text);
  font: inherit;
  font-size: 15px;
  line-height: 1.3;
  resize: none;
}
.cc-text:focus-visible {
  border-color: var(--text);
  outline: none;
}
.cc-foot {
  display: flex;
  gap: 8px;
  justify-content: space-between;
  font-size: 12px;
  color: var(--muted);
}
.cc-count--over,
.cc-message--error {
  color: #e4572e;
}
.cc-btn {
  flex: none;
  height: 32px;
  border: 1.5px solid var(--text);
  border-radius: 2px;
  background: var(--text);
  color: var(--bg);
  font: inherit;
  font-size: 12px;
  font-weight: 700;
  letter-spacing: 0.16em;
  text-transform: uppercase;
  cursor: pointer;
}
.cc-btn:hover:not(:disabled),
.cc-btn:focus-visible {
  outline: 1.5px solid var(--bg);
  outline-offset: -4px;
}
.cc-btn:disabled {
  opacity: 0.35;
  cursor: not-allowed;
}
</style>
