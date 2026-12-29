<script setup lang="ts">
/**
 * Admin portal, "Setlist & accès":
 * - top: the timeline (SetlistEditor, its own inspector off), to draw and move the sets;
 * - left: the list of the sets ("+ Nouveau set", JSON import); a click selects the set and
 *   zooms the timeline on it (the selection is shared with the timeline);
 * - right: the selected set, in sections: name and color, times, who may listen / download
 *   (private, logged-in accounts, everyone), chosen accounts.
 * One draft for everything, saved by the timeline's "Enregistrer".
 */
import { computed, onMounted, ref } from 'vue'
import { createClockConfig, formatElapsed, formatTimestamp } from '@/components/ClockTransport/clockMath'
import SetlistEditor from '@/components/SetlistEditor/SetlistEditor.vue'
import { formatTimeOfDay, nextColor, parseTimeOfDay, resizeSet, withTimeOfDay } from '@/components/SetlistEditor/timelineLogic'
import { SET_PALETTE, type SpectrumLoader } from '@/components/SetlistEditor/types'
import {
  fetchAdminSetlist,
  narrowest,
  saveAdminSetlist,
  SCOPE_LABELS,
  SCOPES,
  widest,
  type AdminSet,
  type Grant,
  type PlayerConfig,
  type Scope,
  type UserRecord,
} from '@/lib/api'
import GrantsEditor from './GrantsEditor.vue'
import { parseSetlistFile, withAccess, type Access, type ImportResult } from './importSetlist'

const props = defineProps<{
  config: PlayerConfig
  endDate: string
  timestamp: number
  playing: boolean
  loadSpectrum: SpectrumLoader | null
  /** Accounts (for the grants). */
  users: UserRecord[]
}>()
const emit = defineEmits<{
  seek: [timestamp: number]
  'update:playing': [playing: boolean]
  /** Saved: the page reloads its setlist. */
  saved: []
  close: []
}>()

const saved = ref<AdminSet[]>([])
const draft = ref<AdminSet[]>([])
const saving = ref(false)
const message = ref('')
const editorRef = ref<InstanceType<typeof SetlistEditor> | null>(null)
/** Index of the selected set in the draft (shared with the timeline). */
const selected = ref<number | null>(null)
const dirty = computed(() => JSON.stringify(draft.value) !== JSON.stringify(saved.value))
defineExpose({ dirty })

const copy = (list: AdminSet[]) => list.map((s) => ({ ...s, grants: s.grants.map((g) => ({ ...g })) }))
onMounted(async () => {
  try {
    saved.value = await fetchAdminSetlist()
    draft.value = copy(saved.value)
  } catch (err) {
    message.value = (err as Error).message
  }
})

/** Sets drawn on the timeline come without access fields: private until opened. */
function onDraft(list: AdminSet[]) {
  draft.value = list.map((s) => ({ ...s, listenScope: s.listenScope ?? 'private', downloadScope: s.downloadScope ?? 'private', grants: s.grants ?? [] }))
}
async function onSave() {
  saving.value = true
  message.value = ''
  const keep = selected.value === null ? null : draft.value[selected.value]
  try {
    saved.value = await saveAdminSetlist(draft.value)
    draft.value = copy(saved.value)
    // the server sorts the sets: follow the selected one to its new place
    selected.value = keep ? draft.value.findIndex((s) => s.start === keep.start && s.name === keep.name) : null
    if (selected.value === -1) selected.value = null
    message.value = 'Enregistré'
    emit('saved')
  } catch (err) {
    message.value = (err as Error).message
  } finally {
    saving.value = false
  }
}

// ---------------------------------------------------------------- list (left column)
const clock = computed(() =>
  createClockConfig({ startDate: props.config.startDate, endDate: props.endDate, utcOffsetMinutes: props.config.utcOffsetMinutes }),
)
const free = computed(() => ({ ...clock.value, duration: Number.MAX_SAFE_INTEGER }))
const dayOf = (t: number) => formatTimestamp(t, free.value, 'fr-CH', { weekday: 'short', day: 'numeric' })
const hm = (t: number) => formatTimeOfDay(t, clock.value).slice(0, 5)
const filter = ref('')
/** Draft indices sorted by start, filtered by name. */
const list = computed(() => {
  const f = filter.value.trim().toLowerCase()
  return draft.value
    .map((s, i) => ({ s, i }))
    .filter(({ s }) => !f || s.name.toLowerCase().includes(f))
    .sort((a, b) => a.s.start - b.s.start)
})
const downloadTag = (s: AdminSet) => (s.downloadScope === 'private' ? '' : `Téléch. ${SCOPE_LABELS[s.downloadScope].toLowerCase()}`)

function focusSet(i: number) {
  selected.value = i
  const s = draft.value[i]
  if (!s) return
  const pad = Math.max(60, (s.end - s.start) * 0.15)
  editorRef.value?.zoomTo(s.start - pad, s.end + pad)
}
function addSet() {
  editorRef.value?.addSetAt(props.timestamp) // selects it, through the timeline
}

// ---------------------------------------------------------------- selected set (right column)
const current = computed(() => (selected.value === null ? undefined : draft.value[selected.value]))
function patch(p: Partial<AdminSet>) {
  const i = selected.value
  if (i !== null) draft.value = draft.value.map((s, k) => (k === i ? { ...s, ...p } : s))
}
function onName(e: Event) {
  patch({ name: (e.target as HTMLInputElement).value })
}
function onNameDone(e: Event) {
  const v = (e.target as HTMLInputElement).value.trim()
  patch({ name: v || `Set ${(selected.value ?? 0) + 1}` })
}
const timeError = ref<'in' | 'out' | null>(null)
function onTime(edge: 'in' | 'out', e: Event) {
  const s = current.value
  if (!s) return
  const sod = parseTimeOfDay((e.target as HTMLInputElement).value)
  if (sod === null) {
    timeError.value = edge
    return
  }
  timeError.value = null
  patch(resizeSet(s, edge, withTimeOfDay(edge === 'in' ? s.start : s.end, sod, clock.value), props.config.duration))
}
function atPlayhead(edge: 'in' | 'out') {
  const s = current.value
  if (s) patch(resizeSet(s, edge, props.timestamp, props.config.duration))
}
/** Download implies listen: widening the download widens the listening, narrowing the listening narrows the download. */
function setListen(scope: Scope) {
  const s = current.value
  if (s) patch({ listenScope: scope, downloadScope: narrowest(s.downloadScope, scope) })
}
function setDownload(scope: Scope) {
  const s = current.value
  if (s) patch({ downloadScope: scope, listenScope: widest(s.listenScope, scope) })
}
const SCOPE_TEXT: Record<Scope, string> = {
  private: 'les comptes choisis ci-dessous',
  members: 'tous les comptes connectés',
  public: 'tout le monde, même sans compte',
}
/** "Écoute : …. Téléchargement : …" in words. */
function accessSummary(s: AdminSet): string {
  const grants = s.grants.length
  const who = (scope: Scope) => (scope === 'private' ? (grants ? SCOPE_TEXT.private : 'personne (sauf modérateurs et admins)') : SCOPE_TEXT[scope])
  const dl = s.grants.some((g) => g.download) && s.downloadScope === 'private' ? 'les comptes choisis qui ont « + Téléch. »' : who(s.downloadScope)
  return `Écoute : ${who(s.listenScope)}. Téléchargement : ${dl}.`
}
function onGrants(grants: Grant[]) {
  patch({ grants })
}
function deleteSet() {
  const s = current.value
  if (!s || !window.confirm(`Supprimer le set « ${s.name} » ? (effectif à l'enregistrement)`)) return
  draft.value = draft.value.filter((_, k) => k !== selected.value)
  selected.value = null
}

// ---------------------------------------------------------------- JSON import (into the draft)
const fileRef = ref<HTMLInputElement | null>(null)
const pending = ref<(ImportResult & { file: string }) | null>(null)
const importError = ref('')
const importMode = ref<'replace' | 'add'>('replace')
const importAccess = ref<Access>({ listenScope: 'private', downloadScope: 'private' })

async function onFile(e: Event) {
  const input = e.target as HTMLInputElement
  const file = input.files?.[0]
  input.value = '' // the same file can be picked again
  if (!file) return
  importError.value = ''
  pending.value = null
  try {
    pending.value = { ...parseSetlistFile(await file.text(), props.config.startDate, props.config.duration), file: file.name }
    importMode.value = draft.value.length ? 'replace' : 'add'
  } catch (err) {
    importError.value = `${file.name} : ${(err as Error).message}`
  }
}
/** Sets of the draft with this name (case and spaces ignored): their access survives a replace. */
const key = (name: string) => name.trim().toLowerCase()
const matches = computed(() => {
  if (!pending.value) return 0
  const names = new Set(draft.value.map((s) => key(s.name)))
  return pending.value.sets.filter((s) => names.has(key(s.name))).length
})
function applyImport() {
  const p = pending.value
  if (!p) return
  const incoming = p.hasAccess ? p.sets : withAccess(p.sets, importAccess.value)
  if (importMode.value === 'add') {
    draft.value = [...draft.value, ...incoming]
  } else {
    // replace: a set already there under the same name keeps its id, grants and (unless the file
    // says otherwise) its public access, so re-importing a corrected setlist loses nothing
    const byName = new Map(draft.value.map((s) => [key(s.name), s]))
    draft.value = incoming.map((s) => {
      const old = byName.get(key(s.name))
      if (!old) return s
      byName.delete(key(s.name))
      return { ...s, id: old.id, grants: old.grants, ...(p.hasAccess ? {} : { listenScope: old.listenScope, downloadScope: old.downloadScope }) }
    })
  }
  selected.value = null
  message.value = `${p.sets.length} sets importés dans le brouillon : vérifier, puis Enregistrer`
  pending.value = null
  editorRef.value?.showAll()
}
</script>

<template>
  <section class="sp">
    <SetlistEditor
      ref="editorRef"
      v-model:selected="selected"
      :model-value="draft"
      :inspector="false"
      :start-date="config.startDate"
      :end-date="endDate"
      :utc-offset-minutes="config.utcOffsetMinutes"
      :timestamp="timestamp"
      :playing="playing"
      :load-spectrum="loadSpectrum"
      :dirty="dirty"
      :saving="saving"
      :message="message"
      @update:model-value="onDraft($event as AdminSet[])"
      @update:playing="emit('update:playing', $event)"
      @seek="emit('seek', $event)"
      @save="onSave"
      @cancel="emit('close')"
    />

    <div v-if="pending" class="sp-pending" role="group" aria-label="Import d'une setlist">
      <strong>{{ pending.sets.length }} sets lus dans {{ pending.file }}</strong>
      <ul v-if="pending.warnings.length" class="sp-warnings">
        <li v-for="w in pending.warnings" :key="w">{{ w }}</li>
      </ul>
      <div class="sp-row">
        <label class="ui-check">
          <input v-model="importMode" type="radio" value="replace" />
          Remplacer la setlist ({{ draft.length }} sets<template v-if="matches">, {{ matches }} de même nom gardent leurs accès</template>)
        </label>
        <label class="ui-check">
          <input v-model="importMode" type="radio" value="add" />
          Ajouter aux sets existants
        </label>
      </div>
      <div v-if="!pending.hasAccess" class="sp-row">
        <span class="ui-message">Accès des nouveaux sets :</span>
        <label class="ui-check">
          écoute
          <select v-model="importAccess.listenScope" class="ui-select">
            <option v-for="sc in SCOPES" :key="sc" :value="sc">{{ SCOPE_LABELS[sc] }}</option>
          </select>
        </label>
        <label class="ui-check">
          téléchargement
          <select v-model="importAccess.downloadScope" class="ui-select">
            <option v-for="sc in SCOPES" :key="sc" :value="sc">{{ SCOPE_LABELS[sc] }}</option>
          </select>
        </label>
      </div>
      <div class="sp-row">
        <button type="button" class="ui-btn ui-btn--small" @click="pending = null">Annuler</button>
        <button type="button" class="ui-btn ui-btn--small ui-btn--main" @click="applyImport">Appliquer au brouillon</button>
        <span class="ui-message">Rien n'est enregistré avant « Enregistrer ».</span>
      </div>
    </div>

    <div class="sp-body">
      <!-- left: the sets -->
      <aside class="sp-side">
        <div class="sp-side-bar">
          <button type="button" class="ui-btn ui-btn--small ui-btn--main" title="Nouveau set à la position de lecture" @click="addSet">+ Nouveau set</button>
          <button type="button" class="ui-btn ui-btn--small" @click="fileRef?.click()">Importer JSON…</button>
          <input ref="fileRef" type="file" accept=".json,application/json" hidden @change="onFile" />
        </div>
        <p v-if="importError" class="ui-message ui-message--error" role="alert">{{ importError }}</p>
        <input v-if="draft.length > 6" v-model="filter" class="ui-input" type="search" placeholder="Chercher un set" aria-label="Chercher un set" />
        <ul class="sp-list" aria-label="Sets">
          <li v-for="{ s, i } in list" :key="s.id ?? `new-${i}`">
            <button type="button" class="sp-item" :class="{ 'sp-item--on': i === selected }" :aria-current="i === selected" @click="focusSet(i)">
              <span class="sp-swatch" :style="{ background: s.color ?? 'var(--muted)' }" />
              <span class="sp-item-main">
                <span class="sp-item-name">{{ s.name }}</span>
                <span class="sp-item-meta">{{ dayOf(s.start) }} {{ hm(s.start) }}–{{ hm(s.end) }}</span>
              </span>
              <span class="sp-item-tags">
                <span class="sp-tag" :class="{ 'sp-tag--off': s.listenScope === 'private' }">{{ SCOPE_LABELS[s.listenScope] }}</span>
                <span v-if="downloadTag(s)" class="sp-tag">{{ downloadTag(s) }}</span>
                <span v-if="s.grants.length" class="sp-tag">{{ s.grants.length }} compte{{ s.grants.length > 1 ? 's' : '' }}</span>
                <span v-if="s.id === undefined" class="sp-tag">nouveau</span>
              </span>
            </button>
          </li>
        </ul>
        <p v-if="!draft.length" class="ui-message">Aucun set. « + Nouveau set », un import, ou glisser sur la bande des sets de la timeline.</p>
      </aside>

      <!-- right: the selected set -->
      <div v-if="current" class="sp-detail">
        <section class="sp-section">
          <h3 class="ui-kicker">Set</h3>
          <label class="ui-field">
            <span>Nom</span>
            <input class="ui-input" type="text" :value="current.name" maxlength="200" @input="onName" @change="onNameDone" />
          </label>
          <div class="ui-field">
            <span>Couleur</span>
            <div class="sp-swatches">
              <button
                v-for="c in SET_PALETTE"
                :key="c"
                type="button"
                class="sp-color"
                :class="{ 'sp-color--on': current.color?.toLowerCase() === c }"
                :style="{ background: c }"
                :aria-label="`Couleur ${c}`"
                @click="patch({ color: c })"
              />
              <input
                type="color"
                class="sp-color-input"
                :value="current.color ?? nextColor(draft, SET_PALETTE)"
                aria-label="Autre couleur"
                @change="patch({ color: ($event.target as HTMLInputElement).value })"
              />
            </div>
          </div>
        </section>

        <section class="sp-section">
          <h3 class="ui-kicker">Horaires</h3>
          <div v-for="edge in (['in', 'out'] as const)" :key="edge" class="ui-field">
            <span>{{ edge === 'in' ? 'Début' : 'Fin' }} · {{ dayOf(edge === 'in' ? current.start : current.end) }}</span>
            <div class="sp-row">
              <input
                :key="`${selected}-${edge}-${edge === 'in' ? current.start : current.end}`"
                class="ui-input sp-time"
                :class="{ 'sp-time--error': timeError === edge }"
                :value="formatTimeOfDay(edge === 'in' ? current.start : current.end, clock)"
                type="text"
                inputmode="numeric"
                :aria-label="edge === 'in' ? 'Heure de début' : 'Heure de fin'"
                @change="onTime(edge, $event)"
                @keydown.enter="($event.target as HTMLInputElement).blur()"
              />
              <button type="button" class="ui-btn ui-btn--small" title="Mettre à la position de lecture" @click="atPlayhead(edge)">← lecture</button>
              <button
                type="button"
                class="ui-btn ui-btn--small"
                title="Écouter depuis ce point"
                @click="emit('seek', edge === 'in' ? current.start : Math.max(0, current.end - 10))"
              >▶</button>
            </div>
          </div>
          <p class="ui-message">Durée {{ formatElapsed(current.end - current.start) }}</p>
        </section>

        <section class="sp-section">
          <h3 class="ui-kicker">Qui a accès</h3>
          <div v-for="row in ([['listen', 'Écoute', current.listenScope, setListen], ['download', 'Téléchargement', current.downloadScope, setDownload]] as const)" :key="row[0]" class="ui-field">
            <span>{{ row[1] }}</span>
            <div class="sp-scopes" role="radiogroup" :aria-label="row[1]">
              <button
                v-for="sc in SCOPES"
                :key="sc"
                type="button"
                role="radio"
                class="sp-scope"
                :class="{ 'sp-scope--on': row[2] === sc }"
                :aria-checked="row[2] === sc"
                @click="row[3](sc)"
              >
                {{ sc === 'members' ? 'Utilisateurs connectés' : SCOPE_LABELS[sc] }}
              </button>
            </div>
          </div>
          <p class="ui-message">{{ accessSummary(current) }}</p>
          <p class="ui-message sp-legend">
            <b>Privé</b> : les comptes choisis ci-dessous · <b>Utilisateurs connectés</b> : tout compte créé, une fois connecté ·
            <b>Public</b> : tout le monde, même sans compte. Télécharger permet aussi d'écouter. Modérateurs et admins : tout.
          </p>
        </section>

        <section class="sp-section">
          <h3 class="ui-kicker">Comptes</h3>
          <GrantsEditor :grants="current.grants" :users="users" @update:grants="onGrants" />
        </section>

        <section class="sp-section sp-section--end">
          <button type="button" class="ui-btn ui-btn--small ui-btn--danger" @click="deleteSet">Supprimer ce set</button>
          <span class="ui-message">Modifications enregistrées avec le bouton « Enregistrer » de la timeline.</span>
        </section>
      </div>
      <div v-else class="sp-detail sp-empty">
        <p class="ui-message">Choisir un set dans la liste (ou sur la timeline) pour le configurer : nom, couleur, horaires, accès.</p>
      </div>
    </div>
  </section>
</template>

<style scoped>
/* fills the portal: timeline on top, then the list and the set side by side down to the bottom */
.sp {
  display: flex;
  flex-direction: column;
  height: 100%;
}
.sp > :deep(.se),
.sp-pending {
  flex: none;
}
.sp-pending {
  display: flex;
  flex-direction: column;
  gap: 8px;
  margin: 12px 18px 0;
  padding: 12px;
  border: 1.5px solid var(--text);
  border-radius: 2px;
}
.sp-warnings {
  margin: 0;
  padding-left: 18px;
  color: var(--muted);
  font-size: 14px;
}
.sp-row {
  display: flex;
  flex-wrap: wrap;
  gap: 8px 14px;
  align-items: center;
}
.sp-row .ui-select {
  height: 28px;
}
.sp-body {
  flex: 1;
  min-height: 320px;
  display: grid;
  grid-template-columns: minmax(260px, 360px) 1fr;
  border-top: 1.5px solid var(--muted);
}
.sp-side,
.sp-detail {
  min-height: 0;
  overflow-y: auto;
}
@media (max-width: 760px) {
  .sp-body {
    grid-template-columns: 1fr;
    min-height: 0;
  }
  .sp-side,
  .sp-detail {
    overflow: visible;
  }
}
/* ---------------------------------------------------------------- list */
.sp-side {
  display: flex;
  flex-direction: column;
  gap: 8px;
  min-width: 0;
  padding: 12px;
  border-right: 1.5px solid #262626;
}
.sp-side-bar {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}
.sp-list {
  margin: 0;
  padding: 0;
  overflow-y: auto;
  list-style: none;
}
.sp-item {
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
.sp-item:hover,
.sp-item:focus-visible {
  background: #161616;
  outline: none;
}
/* selected: inverted, like the active row of the tracklist */
.sp-item--on,
.sp-item--on:hover {
  background: var(--text);
  color: var(--bg);
}
.sp-swatch {
  flex: none;
  width: 8px;
  height: 8px;
  margin-top: 6px;
  border-radius: 1px;
}
.sp-item--on .sp-swatch {
  outline: 1.5px solid var(--bg);
}
.sp-item-main {
  display: flex;
  flex: 1;
  flex-direction: column;
  min-width: 0;
}
.sp-item-name {
  overflow: hidden;
  font-size: 15px;
  font-weight: 700;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.sp-item-meta {
  color: var(--muted);
  font-size: 13px;
  font-variant-numeric: tabular-nums;
}
.sp-item--on .sp-item-meta {
  color: inherit;
  opacity: 0.7;
}
.sp-item-tags {
  display: flex;
  flex: none;
  flex-direction: column;
  gap: 2px;
  align-items: flex-end;
}
.sp-tag {
  font-size: 11px;
  letter-spacing: 0.08em;
  text-transform: uppercase;
  white-space: nowrap;
}
.sp-tag--off {
  opacity: 0.55;
}
/* ---------------------------------------------------------------- detail */
.sp-detail {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(300px, 1fr));
  align-content: start;
  gap: 0;
  min-width: 0;
}
.sp-empty {
  display: block;
  padding: 18px;
}
.sp-section {
  display: flex;
  flex-direction: column;
  gap: 10px;
  padding: 14px 18px 16px;
  border-bottom: 1px solid #262626;
}
.sp-section h3 {
  margin: 0;
}
.sp-section--end {
  flex-direction: row;
  flex-wrap: wrap;
  grid-column: 1 / -1;
  align-items: center;
  border-bottom: 0;
}
.sp-swatches {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  align-items: center;
}
.sp-color {
  width: 22px;
  height: 22px;
  padding: 0;
  border: 1.5px solid transparent;
  border-radius: 2px;
  cursor: pointer;
}
.sp-color--on {
  outline: 1.5px solid var(--text);
  outline-offset: 2px;
}
.sp-color-input {
  width: 30px;
  height: 24px;
  padding: 0;
  border: 1.5px solid var(--muted);
  border-radius: 2px;
  background: var(--bg);
  cursor: pointer;
}
.sp-time {
  width: 110px;
  font-variant-numeric: tabular-nums;
}
.sp-time--error {
  border-color: #e4572e;
}
/* segmented control: the chosen scope is inverted */
.sp-scopes {
  display: flex;
  border: 1.5px solid var(--muted);
  border-radius: 2px;
}
.sp-scope {
  flex: 1;
  min-width: 0;
  padding: 7px 6px;
  border: 0;
  background: var(--bg);
  color: var(--muted);
  font: inherit;
  font-size: 12px;
  font-weight: 700;
  letter-spacing: 0.1em;
  text-transform: uppercase;
  cursor: pointer;
}
.sp-scope + .sp-scope {
  border-left: 1.5px solid var(--muted);
}
.sp-scope:hover {
  color: var(--text);
}
.sp-scope--on,
.sp-scope--on:hover {
  background: var(--text);
  color: var(--bg);
}
.sp-legend {
  font-size: 13px;
  line-height: 1.35;
}
.sp-legend b {
  color: var(--text);
  font-weight: 400;
}
</style>
