<script setup lang="ts">
/**
 * Admin portal, a full-width pop-over opened from the watch (moderators and admins):
 * - Utilisateurs (admins; moderators validate the accounts created by sign-up): accounts and roles;
 * - Setlist & accès (admins): the sets on the timeline, public flags and per-account grants;
 * - Caviardages (moderators): parts of the ambiance hidden from users;
 * - Commentaires (moderators): the comments, deleted one by one or with their author's account.
 * The timelines drive the page's player (seek, play / pause), so edits can be checked by ear.
 */
import { computed, nextTick, ref } from 'vue'
import { hasRole, spectrumLoader, type PlayerConfig, type User, type UserRecord } from '@/lib/api'
import CommentsPanel from './CommentsPanel.vue'
import RedactionsPanel from './RedactionsPanel.vue'
import SetlistPanel from './SetlistPanel.vue'
import UsersPanel from './UsersPanel.vue'

const props = defineProps<{
  user: User
  config: PlayerConfig
  endDate: string
  timestamp: number
  playing: boolean
}>()
const emit = defineEmits<{
  seek: [timestamp: number]
  'update:playing': [playing: boolean]
  /** The setlist or its access changed: the page reloads what the viewer sees. */
  changed: []
}>()

type Tab = 'users' | 'setlist' | 'redactions' | 'comments'
const TABS = computed(() =>
  (
    [
      { id: 'setlist', label: 'Setlist & accès', role: 'admin' },
      { id: 'redactions', label: 'Caviardages', role: 'moderator' },
      { id: 'comments', label: 'Commentaires', role: 'moderator' },
      { id: 'users', label: 'Utilisateurs', role: 'moderator' },
    ] as const
  ).filter((t) => hasRole(props.user, t.role)),
)
const tab = ref<Tab>(hasRole(props.user, 'admin') ? 'setlist' : 'redactions')
const isOpen = ref(false)
const dialogRef = ref<HTMLDialogElement | null>(null)
const panelRef = ref<{ dirty: boolean } | null>(null)
const usersRef = ref<{ dirty: boolean; reload: () => Promise<void> } | null>(null)
const users = ref<UserRecord[]>([])
const pendingCount = computed(() => users.value.filter((u) => u.pending).length)
const loadSpectrum = computed(() => spectrumLoader(props.config.tracks))

async function open() {
  if (!TABS.value.some((t) => t.id === tab.value)) tab.value = TABS.value[0]!.id
  isOpen.value = true
  await nextTick()
  dialogRef.value?.showModal()
}
defineExpose({ open })

/** Leaving a panel with unsaved changes asks first. */
const leave = () => {
  const dirty = tab.value === 'users' ? usersRef.value?.dirty : panelRef.value?.dirty
  return !dirty || window.confirm('Abandonner les modifications non enregistrées ?')
}
function select(t: Tab) {
  if (t !== tab.value && leave()) tab.value = t
}
function close() {
  if (leave()) dialogRef.value?.close()
}
function onCancel(e: Event) {
  e.preventDefault() // Escape: same as the close button
  close()
}
</script>

<template>
  <dialog ref="dialogRef" class="ui-dialog portal" aria-label="Portail admin" @cancel="onCancel" @close="isOpen = false">
    <template v-if="isOpen">
      <nav class="portal-tabs" role="tablist">
        <span class="portal-title">Portail admin</span>
        <button
          v-for="t in TABS"
          :key="t.id"
          type="button"
          role="tab"
          class="portal-tab"
          :class="{ 'portal-tab--on': tab === t.id }"
          :aria-selected="tab === t.id"
          @click="select(t.id)"
        >
          {{ t.label }}
          <span v-if="t.id === 'users' && pendingCount" class="portal-badge" :title="`${pendingCount} compte(s) en attente de validation`">{{ pendingCount }}</span>
        </button>
        <span class="portal-grow" />
        <span class="portal-who">{{ user.displayName || user.username }}</span>
        <button type="button" class="ui-btn ui-btn--small" @click="close">Fermer</button>
      </nav>
      <div class="portal-content">
        <SetlistPanel
          v-if="tab === 'setlist'"
          ref="panelRef"
          :config="config"
          :end-date="endDate"
          :timestamp="timestamp"
          :playing="playing"
          :load-spectrum="loadSpectrum"
          :users="users"
          @seek="emit('seek', $event)"
          @update:playing="emit('update:playing', $event)"
          @saved="emit('changed')"
          @close="close"
        />
        <RedactionsPanel
          v-else-if="tab === 'redactions'"
          ref="panelRef"
          :config="config"
          :end-date="endDate"
          :timestamp="timestamp"
          :playing="playing"
          :load-spectrum="loadSpectrum"
          @seek="emit('seek', $event)"
          @update:playing="emit('update:playing', $event)"
          @close="close"
        />
        <CommentsPanel
          v-else-if="tab === 'comments'"
          ref="panelRef"
          :config="config"
          @seek="emit('seek', $event)"
          @changed="(accounts) => (accounts && usersRef?.reload(), emit('changed'))"
        />
        <!-- kept mounted (hidden) for admins: the setlist panel needs the accounts for its grants -->
        <UsersPanel v-if="hasRole(user, 'moderator')" v-show="tab === 'users'" ref="usersRef" :me="user" @changed="(u) => (users = u)" />
      </div>
    </template>
  </dialog>
</template>

<style scoped>
/* the whole page: the timelines and lists use all the room there is */
.portal {
  width: 100vw;
  height: 100dvh;
  max-width: none;
  max-height: none;
  margin: 0;
  border: 0;
  border-radius: 0;
  overflow: hidden;
}
.portal[open] {
  display: flex;
  flex-direction: column;
}
/* below the tabs: the panel, scrolled here when it is taller than the window */
.portal-content {
  flex: 1;
  min-height: 0;
  overflow: auto;
}
.portal-badge {
  display: inline-block;
  min-width: 1.5em;
  margin-left: 6px;
  padding: 0 5px;
  border-radius: 999px;
  background: #f3a712;
  color: #000;
  font-size: 11px;
  line-height: 1.5;
  text-align: center;
}
.portal-tabs {
  flex: none;
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  align-items: center;
  padding: 10px 12px;
  border-bottom: 1.5px solid var(--text);
  background: var(--bg);
}
.portal-title {
  margin-right: 12px;
  font-size: 16px;
  font-weight: 700;
  letter-spacing: 0.2em;
  text-transform: uppercase;
}
.portal-tab {
  height: 30px;
  padding: 0 12px;
  border: 1.5px solid var(--muted);
  border-radius: 2px;
  background: var(--bg);
  color: var(--muted);
  font: inherit;
  font-size: 13px;
  font-weight: 700;
  letter-spacing: 0.14em;
  text-transform: uppercase;
  cursor: pointer;
}
.portal-tab:hover,
.portal-tab:focus-visible {
  border-color: var(--text);
  color: var(--text);
  outline: none;
}
/* chosen: inverted, like the active row of the tracklist */
.portal-tab--on,
.portal-tab--on:hover {
  border-color: var(--text);
  background: var(--text);
  color: var(--bg);
}
.portal-grow {
  flex: 1;
}
.portal-who {
  color: var(--muted);
  font-size: 14px;
}
</style>
