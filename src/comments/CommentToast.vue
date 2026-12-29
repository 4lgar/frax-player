<script setup lang="ts">
/** Content of the top drawer: the comment being read, its author and its moment ("2 / 3" in a run). */
import type { Comment } from '@/lib/api'

defineProps<{ comment: Comment | null; index: number; total: number; formatAt: (ts: number) => string }>()
defineEmits<{ skip: [] }>()
</script>

<template>
  <div class="ctoast" role="status" aria-live="polite">
    <Transition name="ctoast-swap" mode="out-in">
      <div v-if="comment" :key="comment.id" class="ctoast-card">
        <header class="ctoast-head">
          <strong class="ctoast-author">{{ comment.author }}</strong>
          <span class="ctoast-at">{{ formatAt(comment.at) }}</span>
          <button v-if="total > 1" type="button" class="ctoast-count" :aria-label="`Commentaire ${index} sur ${total}, suivant`" @click="$emit('skip')">
            {{ index }} / {{ total }}
          </button>
        </header>
        <p class="ctoast-body">{{ comment.body }}</p>
      </div>
    </Transition>
  </div>
</template>

<style scoped>
.ctoast {
  background: var(--bg);
  color: var(--text);
  font-family: var(--font-frax);
  border-radius: 2px 2px 0 0;
  overflow: hidden;
}
.ctoast-card {
  display: flex;
  flex-direction: column;
  gap: 4px;
  padding: 8px 12px 10px;
}
.ctoast-head {
  display: flex;
  align-items: baseline;
  gap: 8px;
  font-size: 12px;
  letter-spacing: 0.14em;
  text-transform: uppercase;
}
.ctoast-author {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.ctoast-at {
  color: var(--muted);
  white-space: nowrap;
}
.ctoast-count {
  margin-left: auto;
  padding: 0;
  border: 0;
  background: none;
  color: var(--muted);
  font: inherit;
  cursor: pointer;
}
.ctoast-count:hover {
  color: var(--text);
}
.ctoast-body {
  margin: 0;
  max-height: 6.5em;
  overflow-y: auto;
  font-size: 15px;
  line-height: 1.3;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}
.ctoast-swap-enter-active,
.ctoast-swap-leave-active {
  transition:
    opacity 0.2s,
    transform 0.2s;
}
.ctoast-swap-enter-from {
  opacity: 0;
  transform: translateX(16px);
}
.ctoast-swap-leave-to {
  opacity: 0;
  transform: translateX(-16px);
}
</style>
