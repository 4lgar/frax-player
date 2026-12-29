<script setup lang="ts">
/**
 * Admin portal, "Commentaires" (moderators):
 * - left: every comment, in the order of the recording (search by text or author);
 * - right: the selected one, whole, with its author; "Écouter ce moment" seeks the page's player,
 *   "Supprimer le commentaire", and "Supprimer le compte" of its author (plain user accounts only:
 *   their comments go with it).
 */
import { computed, onMounted, ref } from 'vue'
import { timeLabel, tracklistConfig } from '@/components/Tracklist/tracklistLogic'
import { deleteComment, deleteUser, fetchAdminComments, ROLE_LABELS, type AdminComment, type PlayerConfig } from '@/lib/api'

const props = defineProps<{ config: PlayerConfig }>()
const emit = defineEmits<{
  seek: [timestamp: number]
  /** Comments or accounts were deleted: the page and the accounts list reload. */
  changed: [accounts: boolean]
}>()

const comments = ref<AdminComment[]>([])
const loadError = ref('')
const selectedId = ref<number | null>(null)
const filter = ref('')
const busy = ref(false)
const message = ref('')
const failed = ref(false)

const clockCfg = computed(() => tracklistConfig(props.config.startDate, props.config.utcOffsetMinutes))
const momentOf = (at: number) => timeLabel(at, clockCfg.value, 'fr-CH')
const dateOf = (iso: string) =>
  new Date(iso).toLocaleString('fr-CH', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' })

async function load() {
  try {
    comments.value = await fetchAdminComments()
    loadError.value = ''
    if (selectedId.value !== null && !comments.value.some((c) => c.id === selectedId.value)) selectedId.value = null
  } catch (err) {
    loadError.value = (err as Error).message
  }
}
onMounted(load)
defineExpose({ dirty: false, reload: load })

const shown = computed(() => {
  const f = filter.value.trim().toLowerCase()
  return comments.value.filter((c) => !f || `${c.body} ${c.author} ${c.username}`.toLowerCase().includes(f))
})
const current = computed(() => comments.value.find((c) => c.id === selectedId.value) ?? null)
/** How many comments the author of the selected one wrote. */
const authorCount = computed(() => (current.value ? comments.value.filter((c) => c.userId === current.value!.userId).length : 0))

function say(text: string, error = false) {
  message.value = text
  failed.value = error
}
function select(c: AdminComment) {
  selectedId.value = c.id
  say('')
}
async function run(task: () => Promise<void>) {
  busy.value = true
  try {
    await task()
  } catch (err) {
    say((err as Error).message, true)
  } finally {
    busy.value = false
  }
}
const removeComment = () =>
  run(async () => {
    const c = current.value
    if (!c || !window.confirm(`Supprimer ce commentaire de « ${c.author} » ?`)) return
    await deleteComment(c.id)
    selectedId.value = null
    await load()
    say('Commentaire supprimé')
    emit('changed', false)
  })
const removeAccount = () =>
  run(async () => {
    const c = current.value
    if (!c) return
    const n = authorCount.value
    const what = `Supprimer le compte « ${c.username} » ? ${n > 1 ? `Ses ${n} commentaires sont supprimés` : 'Son commentaire est supprimé'} aussi, et ses accès aux sets.`
    if (!window.confirm(what)) return
    await deleteUser(c.userId)
    selectedId.value = null
    await load()
    say(`Compte « ${c.username} » supprimé`)
    emit('changed', true)
  })
</script>

<template>
  <div class="cp">
    <aside class="cp-side">
      <input v-model="filter" class="ui-input" type="search" placeholder="Chercher (texte, auteur)" aria-label="Chercher un commentaire" />
      <p v-if="loadError" class="ui-message ui-message--error" role="alert">{{ loadError }}</p>
      <ul class="cp-list">
        <li v-for="c in shown" :key="c.id">
          <button type="button" class="cp-item" :class="{ 'cp-item--on': c.id === selectedId }" :aria-current="c.id === selectedId" @click="select(c)">
            <span class="cp-item-head">
              <strong class="cp-item-author">{{ c.author }}</strong>
              <span class="cp-item-at">{{ momentOf(c.at) }}</span>
            </span>
            <span class="cp-item-body">{{ c.body }}</span>
          </button>
        </li>
      </ul>
      <p v-if="!comments.length && !loadError" class="ui-message">Aucun commentaire.</p>
      <p v-else-if="!shown.length" class="ui-message">Aucun commentaire ne correspond.</p>
      <p class="ui-message cp-count">{{ comments.length }} commentaire{{ comments.length > 1 ? 's' : '' }}</p>
    </aside>

    <section v-if="current" class="cp-detail">
      <header class="cp-head">
        <strong class="cp-title">{{ momentOf(current.at) }}</strong>
        <button type="button" class="ui-btn ui-btn--small" @click="emit('seek', current.at)">Écouter ce moment</button>
        <span class="cp-grow" />
        <span v-if="message" class="ui-message" :class="{ 'ui-message--error': failed }" role="status">{{ message }}</span>
      </header>
      <div class="cp-sections">
        <section class="cp-section">
          <h3 class="ui-kicker">Commentaire</h3>
          <p class="cp-body">{{ current.body }}</p>
          <p class="ui-message">Écrit le {{ dateOf(current.createdAt) }}</p>
          <div>
            <button type="button" class="ui-btn ui-btn--small ui-btn--danger" :disabled="busy" @click="removeComment">Supprimer le commentaire</button>
          </div>
        </section>
        <section class="cp-section">
          <h3 class="ui-kicker">Auteur</h3>
          <p class="cp-author">
            <strong>{{ current.author }}</strong>
            <span class="ui-message">{{ current.username }} · {{ ROLE_LABELS[current.role] }} · {{ authorCount }} commentaire{{ authorCount > 1 ? 's' : '' }}</span>
          </p>
          <div>
            <button
              type="button"
              class="ui-btn ui-btn--small ui-btn--danger"
              :disabled="busy || current.role !== 'user'"
              @click="removeAccount"
            >
              Supprimer le compte
            </button>
          </div>
          <p class="ui-message">
            <template v-if="current.role === 'user'">Le compte, tous ses commentaires et ses accès aux sets sont supprimés.</template>
            <template v-else>Les comptes modérateur et admin ne se suppriment que dans « Utilisateurs », par un admin.</template>
          </p>
        </section>
      </div>
    </section>
    <section v-else class="cp-detail cp-empty">
      <p v-if="message" class="ui-message" :class="{ 'ui-message--error': failed }" role="status">{{ message }}</p>
      <p class="ui-message">Choisissez un commentaire dans la liste.</p>
    </section>
  </div>
</template>

<style scoped>
.cp {
  display: grid;
  grid-template-columns: minmax(260px, 400px) 1fr;
  height: 100%;
  min-height: 320px;
}
.cp-side,
.cp-detail {
  min-height: 0;
  overflow-y: auto;
}
@media (max-width: 760px) {
  .cp {
    grid-template-columns: 1fr;
    height: auto;
  }
  .cp-side,
  .cp-detail {
    overflow: visible;
  }
}
.cp-side {
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 12px;
  border-right: 1.5px solid #262626;
}
.cp-list {
  margin: 0;
  padding: 0;
  list-style: none;
}
.cp-item {
  display: flex;
  flex-direction: column;
  gap: 3px;
  width: 100%;
  padding: 7px 8px;
  border: 0;
  border-radius: 2px;
  background: none;
  color: var(--text);
  font: inherit;
  text-align: left;
  cursor: pointer;
}
.cp-item:hover,
.cp-item:focus-visible {
  background: #161616;
  outline: none;
}
.cp-item--on,
.cp-item--on:hover {
  background: var(--text);
  color: var(--bg);
}
.cp-item-head {
  display: flex;
  gap: 8px;
  align-items: baseline;
  font-size: 13px;
}
.cp-item-author {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.cp-item-at {
  margin-left: auto;
  white-space: nowrap;
  opacity: 0.7;
}
.cp-item-body {
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
  overflow: hidden;
  font-size: 14px;
  opacity: 0.85;
  overflow-wrap: anywhere;
}
.cp-count {
  font-size: 13px;
}
.cp-head {
  position: sticky;
  top: 0;
  z-index: 1;
  display: flex;
  flex-wrap: wrap;
  gap: 8px 12px;
  align-items: center;
  padding: 12px 18px;
  border-bottom: 1px solid #262626;
  background: var(--bg);
}
.cp-title {
  font-size: 20px;
}
.cp-grow {
  flex: 1;
}
.cp-sections {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(300px, 1fr));
  align-content: start;
}
.cp-section {
  display: flex;
  flex-direction: column;
  gap: 10px;
  padding: 14px 18px 16px;
  border-bottom: 1px solid #262626;
}
.cp-section h3 {
  margin: 0;
}
.cp-body {
  margin: 0;
  font-size: 17px;
  line-height: 1.35;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}
.cp-author {
  display: flex;
  flex-direction: column;
  gap: 2px;
  margin: 0;
}
.cp-empty {
  padding: 18px;
}
</style>
