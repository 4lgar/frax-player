<script setup lang="ts">
/**
 * The accounts a set is opened to: a list (level, remove) with an "Ajouter" button on top, which
 * opens a searchable picker of the accounts not in the list yet. Only plain users can be added:
 * moderators and admins hear and download everything anyway.
 */
import { computed, nextTick, ref } from 'vue'
import type { Grant, UserRecord } from '@/lib/api'

const props = defineProps<{
  grants: Grant[]
  users: UserRecord[]
}>()
const emit = defineEmits<{ 'update:grants': [grants: Grant[]] }>()

const picking = ref(false)
const search = ref('')
const searchRef = ref<HTMLInputElement | null>(null)

const byId = computed(() => new Map(props.users.map((u) => [u.id, u])))
const nameOf = (id: number) => {
  const u = byId.value.get(id)
  return u ? u.displayName || u.username : `Compte #${id}`
}
const rows = computed(() => [...props.grants].sort((a, b) => nameOf(a.userId).localeCompare(nameOf(b.userId))))
const candidates = computed(() => {
  const f = search.value.trim().toLowerCase()
  return props.users
    .filter((u) => u.role === 'user' && !props.grants.some((g) => g.userId === u.id))
    .filter((u) => !f || `${u.username} ${u.displayName ?? ''}`.toLowerCase().includes(f))
    .sort((a, b) => (a.displayName || a.username).localeCompare(b.displayName || b.username))
})
const eligible = computed(() => props.users.some((u) => u.role === 'user'))

async function openPicker() {
  picking.value = !picking.value
  search.value = ''
  if (picking.value) {
    await nextTick()
    searchRef.value?.focus()
  }
}
function add(u: UserRecord) {
  emit('update:grants', [...props.grants, { userId: u.id, listen: true, download: false }])
  search.value = ''
  searchRef.value?.focus()
}
function setLevel(userId: number, download: boolean) {
  emit('update:grants', props.grants.map((g) => (g.userId === userId ? { ...g, listen: true, download } : g)))
}
function remove(userId: number) {
  emit('update:grants', props.grants.filter((g) => g.userId !== userId))
}
</script>

<template>
  <div class="ge">
    <div class="ge-bar">
      <span class="ui-message">{{ grants.length ? `${grants.length} compte(s)` : 'Aucun compte' }}</span>
      <button type="button" class="ui-btn ui-btn--small" :class="{ 'ui-btn--main': picking }" :aria-expanded="picking" @click="openPicker">
        {{ picking ? 'Terminé' : '+ Ajouter' }}
      </button>
    </div>

    <div v-if="picking" class="ge-picker">
      <input
        ref="searchRef"
        v-model="search"
        class="ui-input"
        type="search"
        placeholder="Chercher un compte"
        aria-label="Chercher un compte à ajouter"
        @keydown.enter.prevent="candidates[0] && add(candidates[0])"
        @keydown.esc.stop.prevent="picking = false"
      />
      <ul v-if="candidates.length" class="ge-candidates">
        <li v-for="u in candidates" :key="u.id">
          <button type="button" class="ge-candidate" @click="add(u)">
            <span>{{ u.displayName || u.username }}</span>
            <span v-if="u.displayName" class="ge-dim">{{ u.username }}</span>
            <span class="ge-plus">+</span>
          </button>
        </li>
      </ul>
      <p v-else class="ui-message">
        <template v-if="!eligible">Aucun compte utilisateur : créez-en dans l'onglet Utilisateurs.</template>
        <template v-else-if="search">Aucun compte ne correspond.</template>
        <template v-else>Tous les comptes utilisateurs ont déjà accès à ce set.</template>
      </p>
    </div>

    <ul v-if="rows.length" class="ge-list">
      <li v-for="g in rows" :key="g.userId" class="ge-row">
        <span class="ge-name">
          {{ nameOf(g.userId) }}
          <span v-if="byId.get(g.userId)?.disabled" class="ge-dim">(désactivé)</span>
        </span>
        <div class="ge-level" role="radiogroup" :aria-label="`Accès de ${nameOf(g.userId)}`">
          <button type="button" role="radio" :aria-checked="!g.download" :class="{ 'ge-level--on': !g.download }" @click="setLevel(g.userId, false)">Écoute</button>
          <button type="button" role="radio" :aria-checked="g.download" :class="{ 'ge-level--on': g.download }" @click="setLevel(g.userId, true)">+ Téléch.</button>
        </div>
        <button type="button" class="ge-remove" :aria-label="`Retirer ${nameOf(g.userId)}`" title="Retirer" @click="remove(g.userId)">×</button>
      </li>
    </ul>
    <p class="ui-message ge-note">Les modérateurs et les admins ont accès à tous les sets.</p>
  </div>
</template>

<style scoped>
.ge {
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.ge-bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}
.ge-picker {
  display: flex;
  flex-direction: column;
  gap: 6px;
  padding: 8px;
  border: 1.5px solid var(--text);
  border-radius: 2px;
}
.ge-candidates {
  max-height: 200px;
  margin: 0;
  padding: 0;
  overflow-y: auto;
  list-style: none;
}
.ge-candidate {
  display: flex;
  gap: 8px;
  align-items: baseline;
  width: 100%;
  padding: 6px 8px;
  border: 0;
  border-radius: 2px;
  background: none;
  color: var(--text);
  font: inherit;
  font-size: 15px;
  text-align: left;
  cursor: pointer;
}
.ge-candidate:hover,
.ge-candidate:focus-visible {
  background: #161616;
  outline: none;
}
.ge-plus {
  margin-left: auto;
  color: var(--muted);
}
.ge-dim {
  color: var(--muted);
  font-size: 13px;
}
.ge-list {
  margin: 0;
  padding: 0;
  list-style: none;
}
.ge-row {
  display: flex;
  gap: 8px;
  align-items: center;
  padding: 5px 0;
  border-bottom: 1px solid #262626;
}
.ge-name {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  font-size: 15px;
  text-overflow: ellipsis;
  white-space: nowrap;
}
/* segmented control: the chosen level is inverted */
.ge-level {
  display: flex;
  flex: none;
  border: 1.5px solid var(--muted);
  border-radius: 2px;
}
.ge-level button {
  height: 24px;
  padding: 0 8px;
  border: 0;
  background: none;
  color: var(--muted);
  font: inherit;
  font-size: 12px;
  letter-spacing: 0.08em;
  text-transform: uppercase;
  cursor: pointer;
}
.ge-level button:hover {
  color: var(--text);
}
.ge-level .ge-level--on,
.ge-level .ge-level--on:hover {
  background: var(--text);
  color: var(--bg);
}
.ge-remove {
  flex: none;
  width: 24px;
  height: 24px;
  padding: 0;
  border: 0;
  background: none;
  color: var(--muted);
  font: inherit;
  font-size: 18px;
  cursor: pointer;
}
.ge-remove:hover {
  color: #e4572e;
}
.ge-note {
  font-size: 13px;
}
</style>
