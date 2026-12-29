<script setup lang="ts">
/**
 * Admin portal, "Utilisateurs":
 * - left: the accounts (search), "+ Créer un utilisateur" opens a pop-over;
 * - right: the selected account, in sections (identity, role, status, password), saved by
 *   "Enregistrer" (only the fields that changed are sent), or deleted.
 * An admin cannot demote, disable or delete themself (the server refuses it too).
 */
import { computed, nextTick, onMounted, ref, watch } from 'vue'
import { createUser, deleteUser, fetchUsers, ROLE_LABELS, ROLES, updateUser, type Role, type User, type UserRecord } from '@/lib/api'

const props = defineProps<{ me: User }>()
const emit = defineEmits<{
  /** The list changed (the setlist panel offers these accounts for grants). */
  changed: [users: UserRecord[]]
}>()

const ROLE_TEXT: Record<Role, string> = {
  user: 'Entend les sets publics et ceux qui lui sont ouverts, et l’ambiance caviardée.',
  moderator: 'Entend tout, sans caviardage, et gère les caviardages.',
  admin: 'Tout, et gère la setlist, les accès et les comptes.',
}

const users = ref<UserRecord[]>([])
const loadError = ref('')
async function load() {
  try {
    users.value = await fetchUsers()
    loadError.value = ''
    emit('changed', users.value)
  } catch (err) {
    loadError.value = (err as Error).message
  }
}
onMounted(load)

// ---------------------------------------------------------------- list
const filter = ref('')
const shown = computed(() => {
  const f = filter.value.trim().toLowerCase()
  return users.value.filter((u) => !f || `${u.username} ${u.displayName ?? ''}`.toLowerCase().includes(f))
})
const selectedId = ref<number | null>(null)
const current = computed(() => users.value.find((u) => u.id === selectedId.value))

// ---------------------------------------------------------------- form of the selected account
interface Form {
  username: string
  displayName: string
  role: Role
  active: boolean
  password: string
}
const form = ref<Form>({ username: '', displayName: '', role: 'user', active: true, password: '' })
const formOf = (u: UserRecord): Form => ({ username: u.username, displayName: u.displayName ?? '', role: u.role, active: !u.disabled, password: '' })
watch(current, (u) => u && (form.value = formOf(u)), { immediate: true })

/** Fields that differ from the account as saved. */
const changes = computed(() => {
  const u = current.value
  if (!u) return {}
  const f = form.value
  const out: Parameters<typeof updateUser>[1] = {}
  if (f.username.trim() !== u.username) out.username = f.username.trim()
  if (f.displayName.trim() !== (u.displayName ?? '')) out.displayName = f.displayName.trim()
  if (f.role !== u.role) out.role = f.role
  if (f.active === u.disabled) out.disabled = !f.active
  if (f.password) out.password = f.password
  return out
})
const dirty = computed(() => Object.keys(changes.value).length > 0)
defineExpose({ dirty })
const isMe = computed(() => current.value?.id === props.me.id)

const busy = ref(false)
const message = ref('')
const failed = ref(false)
function say(text: string, error = false) {
  message.value = text
  failed.value = error
}

function select(u: UserRecord) {
  if (u.id === selectedId.value) return
  if (dirty.value && !window.confirm('Abandonner les modifications de ce compte ?')) return
  selectedId.value = u.id
  say('')
}
async function save() {
  const u = current.value
  if (!u || !dirty.value) return
  busy.value = true
  try {
    const endsSessions = changes.value.password !== undefined || changes.value.disabled === true
    await updateUser(u.id, changes.value)
    await load()
    say(endsSessions && !isMe.value ? 'Enregistré (ses sessions ouvertes sont fermées)' : 'Enregistré')
  } catch (err) {
    say((err as Error).message, true)
  } finally {
    busy.value = false
  }
}
function revert() {
  if (current.value) form.value = formOf(current.value)
  say('')
}
async function remove() {
  const u = current.value
  if (!u || !window.confirm(`Supprimer le compte « ${u.username} » ? Ses accès aux sets sont supprimés aussi.`)) return
  busy.value = true
  try {
    await deleteUser(u.id)
    selectedId.value = null
    await load()
    say(`Compte « ${u.username} » supprimé`)
  } catch (err) {
    say((err as Error).message, true)
  } finally {
    busy.value = false
  }
}

// ---------------------------------------------------------------- creation (pop-over)
const createRef = ref<HTMLDialogElement | null>(null)
const firstFieldRef = ref<HTMLInputElement | null>(null)
const fresh = ref({ username: '', displayName: '', password: '', role: 'user' as Role })
const createError = ref('')
async function openCreate() {
  if (dirty.value && !window.confirm('Abandonner les modifications de ce compte ?')) return
  fresh.value = { username: '', displayName: '', password: '', role: 'user' }
  createError.value = ''
  createRef.value?.showModal()
  await nextTick()
  firstFieldRef.value?.focus()
}
async function create() {
  busy.value = true
  createError.value = ''
  try {
    const u = await createUser({ ...fresh.value, displayName: fresh.value.displayName.trim() || undefined })
    createRef.value?.close()
    await load()
    selectedId.value = u.id
    say(`Compte « ${u.username} » créé`)
  } catch (err) {
    createError.value = (err as Error).message
  } finally {
    busy.value = false
  }
}
</script>

<template>
  <section class="up">
    <!-- left: the accounts -->
    <aside class="up-side">
      <button type="button" class="ui-btn ui-btn--small ui-btn--main" @click="openCreate">+ Créer un utilisateur</button>
      <input v-model="filter" class="ui-input" type="search" placeholder="Chercher un compte" aria-label="Chercher un compte" />
      <p v-if="loadError" class="ui-message ui-message--error" role="alert">{{ loadError }}</p>
      <ul class="up-list" aria-label="Comptes">
        <li v-for="u in shown" :key="u.id">
          <button type="button" class="up-item" :class="{ 'up-item--on': u.id === selectedId, 'up-item--off': u.disabled }" :aria-current="u.id === selectedId" @click="select(u)">
            <span class="up-item-main">
              <span class="up-item-name">{{ u.displayName || u.username }}<template v-if="u.id === me.id"> (vous)</template></span>
              <span v-if="u.displayName" class="up-item-meta">{{ u.username }}</span>
            </span>
            <span class="up-item-tags">
              <span class="up-tag">{{ ROLE_LABELS[u.role] }}</span>
              <span v-if="u.disabled" class="up-tag">désactivé</span>
            </span>
          </button>
        </li>
      </ul>
      <p class="ui-message up-count">{{ users.length }} compte{{ users.length > 1 ? 's' : '' }}</p>
    </aside>

    <!-- right: the selected account -->
    <form v-if="current" class="up-detail" @submit.prevent="save">
      <header class="up-head">
        <strong class="up-title">{{ current.displayName || current.username }}</strong>
        <span class="ui-message">Créé le {{ new Date(current.createdAt).toLocaleDateString('fr-CH') }}</span>
        <span class="up-grow" />
        <span v-if="message" class="ui-message" :class="{ 'ui-message--error': failed }" role="status">{{ message }}</span>
        <button type="button" class="ui-btn ui-btn--small" :disabled="!dirty || busy" @click="revert">Annuler</button>
        <button type="submit" class="ui-btn ui-btn--small ui-btn--main" :disabled="!dirty || busy">{{ busy ? 'Enregistrement…' : 'Enregistrer' }}</button>
      </header>

      <div class="up-sections">
        <section class="up-section">
          <h3 class="ui-kicker">Identité</h3>
          <label class="ui-field">
            <span>Identifiant (pour se connecter)</span>
            <input v-model="form.username" class="ui-input" type="text" autocomplete="off" autocapitalize="none" required />
          </label>
          <label class="ui-field">
            <span>Nom affiché</span>
            <input v-model="form.displayName" class="ui-input" type="text" autocomplete="off" maxlength="120" />
          </label>
        </section>

        <section class="up-section">
          <h3 class="ui-kicker">Rôle</h3>
          <div class="up-roles" role="radiogroup" aria-label="Rôle">
            <button
              v-for="r in ROLES"
              :key="r"
              type="button"
              role="radio"
              class="up-role"
              :class="{ 'up-role--on': form.role === r }"
              :aria-checked="form.role === r"
              :disabled="isMe && r !== 'admin'"
              @click="form.role = r"
            >
              <span class="up-role-title">{{ ROLE_LABELS[r] }}</span>
              <span class="up-role-text">{{ ROLE_TEXT[r] }}</span>
            </button>
          </div>
          <p v-if="isMe" class="ui-message">Vous ne pouvez pas retirer votre propre rôle admin.</p>
        </section>

        <section class="up-section">
          <h3 class="ui-kicker">Statut</h3>
          <label class="ui-check">
            <input v-model="form.active" type="checkbox" :disabled="isMe" />
            Compte actif
          </label>
          <p class="ui-message">Un compte désactivé ne peut plus se connecter ; ses sessions ouvertes sont fermées.</p>
        </section>

        <section class="up-section">
          <h3 class="ui-kicker">Mot de passe</h3>
          <label class="ui-field">
            <span>Nouveau mot de passe (8 caractères min.)</span>
            <input v-model="form.password" class="ui-input" type="password" autocomplete="new-password" minlength="8" placeholder="Laisser vide pour ne pas changer" />
          </label>
          <p class="ui-message">
            <template v-if="isMe">Pour le vôtre, préférez l'onglet « Mot de passe » du compte (poussoir à 4 h).</template>
            <template v-else>Ses sessions ouvertes sont fermées : il devra se reconnecter.</template>
          </p>
        </section>

        <section class="up-section up-section--end">
          <button type="button" class="ui-btn ui-btn--small ui-btn--danger" :disabled="isMe || busy" @click="remove">Supprimer ce compte</button>
          <span v-if="isMe" class="ui-message">Vous ne pouvez pas supprimer votre propre compte.</span>
        </section>
      </div>
    </form>
    <div v-else class="up-detail up-empty">
      <p v-if="message" class="ui-message" :class="{ 'ui-message--error': failed }" role="status">{{ message }}</p>
      <p class="ui-message">Choisir un compte dans la liste pour le modifier, ou en créer un.</p>
    </div>

    <!-- creation -->
    <dialog ref="createRef" class="ui-dialog up-create" aria-labelledby="up-create-title">
      <form class="up-create-body" @submit.prevent="create">
        <header class="up-create-head">
          <span id="up-create-title" class="ui-kicker">Créer un utilisateur</span>
        </header>
        <label class="ui-field">
          <span>Identifiant (pour se connecter)</span>
          <input ref="firstFieldRef" v-model="fresh.username" class="ui-input" type="text" autocomplete="off" autocapitalize="none" required />
        </label>
        <label class="ui-field">
          <span>Nom affiché (facultatif)</span>
          <input v-model="fresh.displayName" class="ui-input" type="text" autocomplete="off" maxlength="120" />
        </label>
        <label class="ui-field">
          <span>Mot de passe (8 caractères min.)</span>
          <input v-model="fresh.password" class="ui-input" type="password" autocomplete="new-password" minlength="8" required />
        </label>
        <label class="ui-field">
          <span>Rôle</span>
          <select v-model="fresh.role" class="ui-select">
            <option v-for="r in ROLES" :key="r" :value="r">{{ ROLE_LABELS[r] }}</option>
          </select>
        </label>
        <p v-if="createError" class="ui-message ui-message--error" role="alert">{{ createError }}</p>
        <footer class="up-create-actions">
          <button type="button" class="ui-btn" @click="createRef?.close()">Annuler</button>
          <button type="submit" class="ui-btn ui-btn--main" :disabled="busy">Créer</button>
        </footer>
      </form>
    </dialog>
  </section>
</template>

<style scoped>
.up {
  display: grid;
  grid-template-columns: minmax(260px, 360px) 1fr;
  height: 100%;
  min-height: 320px;
}
.up-side,
.up-detail {
  min-height: 0;
  overflow-y: auto;
}
@media (max-width: 760px) {
  .up {
    grid-template-columns: 1fr;
    height: auto;
  }
  .up-side,
  .up-detail {
    overflow: visible;
  }
}
/* ---------------------------------------------------------------- list */
.up-side {
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 12px;
  border-right: 1.5px solid #262626;
}
.up-list {
  margin: 0;
  padding: 0;
  list-style: none;
}
.up-item {
  display: flex;
  gap: 8px;
  align-items: flex-start;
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
.up-item:hover,
.up-item:focus-visible {
  background: #161616;
  outline: none;
}
/* selected: inverted, like the active row of the tracklist */
.up-item--on,
.up-item--on:hover {
  background: var(--text);
  color: var(--bg);
}
.up-item--off .up-item-name {
  text-decoration: line-through;
  opacity: 0.6;
}
.up-item-main {
  display: flex;
  flex: 1;
  flex-direction: column;
  min-width: 0;
}
.up-item-name {
  overflow: hidden;
  font-size: 15px;
  font-weight: 700;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.up-item-meta {
  color: var(--muted);
  font-size: 13px;
}
.up-item--on .up-item-meta {
  color: inherit;
  opacity: 0.7;
}
.up-item-tags {
  display: flex;
  flex: none;
  flex-direction: column;
  gap: 2px;
  align-items: flex-end;
}
.up-tag {
  font-size: 11px;
  letter-spacing: 0.08em;
  text-transform: uppercase;
  white-space: nowrap;
}
.up-count {
  font-size: 13px;
}
/* ---------------------------------------------------------------- detail */
.up-head {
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
.up-title {
  font-size: 20px;
}
.up-grow {
  flex: 1;
}
.up-sections {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(300px, 1fr));
  align-content: start;
}
.up-section {
  display: flex;
  flex-direction: column;
  gap: 10px;
  padding: 14px 18px 16px;
  border-bottom: 1px solid #262626;
}
.up-section h3 {
  margin: 0;
}
.up-section--end {
  flex-direction: row;
  flex-wrap: wrap;
  grid-column: 1 / -1;
  align-items: center;
  border-bottom: 0;
}
.up-empty {
  padding: 18px;
}
.up-roles {
  display: flex;
  flex-direction: column;
  gap: 6px;
}
.up-role {
  display: flex;
  flex-direction: column;
  gap: 2px;
  padding: 8px 10px;
  border: 1.5px solid var(--muted);
  border-radius: 2px;
  background: var(--bg);
  color: var(--text);
  font: inherit;
  text-align: left;
  cursor: pointer;
}
.up-role:hover:not(:disabled) {
  border-color: var(--text);
}
.up-role:disabled {
  opacity: 0.35;
  cursor: not-allowed;
}
.up-role--on,
.up-role--on:hover {
  border-color: var(--text);
  background: var(--text);
  color: var(--bg);
}
.up-role-title {
  font-size: 13px;
  font-weight: 700;
  letter-spacing: 0.14em;
  text-transform: uppercase;
}
.up-role-text {
  font-size: 14px;
  line-height: 1.3;
  opacity: 0.8;
}
/* ---------------------------------------------------------------- creation pop-over */
.up-create {
  width: min(400px, calc(100vw - 32px));
}
.up-create-body {
  display: flex;
  flex-direction: column;
  gap: 12px;
  padding: 16px 18px;
}
.up-create-head {
  padding-bottom: 10px;
  border-bottom: 1.5px solid var(--text);
}
.up-create-actions {
  display: flex;
  justify-content: flex-end;
  gap: 8px;
}
</style>
