<script setup lang="ts">
/**
 * The FRAX player page: one ClockTransport driving the stream of the two tracks.
 * - crown → tracklist slot: the setlist (Tracklist), whose button opens the SetlistEditor pop-over;
 * - pusher at 2 o'clock → drawer slot: play / pause button + track volumes (VolumeControl);
 * - space bar → play / pause;
 * - download button of a set → export pop-over (line alone, or the mix at the current volumes).
 */
import { computed, onBeforeUnmount, onMounted, ref, shallowRef, watch } from 'vue'
import ClockTransport from '@/components/ClockTransport/ClockTransport.vue'
import type { Artist } from '@/components/ClockTransport/types'
import { timeLabel, tracklistConfig } from '@/components/Tracklist/tracklistLogic'
import SetlistEditor from '@/components/SetlistEditor/SetlistEditor.vue'
import Tracklist from '@/components/Tracklist/Tracklist.vue'
import VolumeControl from '@/components/VolumeControl/VolumeControl.vue'
import type { VolumeChannel, Volumes } from '@/components/VolumeControl/types'
import { dbToGain, formatDb } from '@/components/VolumeControl/volumeControlLogic'
import { exportUrl, fetchConfig, fetchSetlist, HttpError, saveSetlist, spectrumLoader, type ExportMode, type PlayerConfig } from '@/lib/api'
import { StreamPlayer } from '@/lib/player'
import { loadVolumes, saveVolumes } from '@/lib/volumes'

const CHANNELS: VolumeChannel[] = [
  { id: 'ambiance', label: 'Ambiance' },
  { id: 'line', label: 'Line' },
]
/** Bottom of the faders: silence. */
const VOLUME_MIN_DB = -40
/** The setlist file can change in its volume: re-read it now and then. */
const SETLIST_REFRESH_MS = 5 * 60_000

const config = shallowRef<PlayerConfig | null>(null)
const error = ref('')
const artists = ref<Artist[]>([])
const timestamp = ref(0)
const playing = ref(false)
const buffering = ref(false)
const tracklistOpen = ref(false)
const drawerOpen = ref(false)
const volumes = ref<Volumes>(loadVolumes())
let player: StreamPlayer | undefined

const endDate = computed(() =>
  config.value ? new Date(Date.parse(config.value.startDate) + config.value.duration * 1000).toISOString() : '',
)

// ---------------------------------------------------------------- layout: the clock fits the screen
const viewport = ref({ w: window.innerWidth, h: window.innerHeight })
const onResize = () => (viewport.value = { w: window.innerWidth, h: window.innerHeight })
/** Room for the crown / pushers on the right and the drawer under the case. */
const size = computed(() => Math.round(Math.max(240, Math.min(460, viewport.value.w - 56, viewport.value.h - 300))))

// ---------------------------------------------------------------- data
async function loadSetlist() {
  try {
    artists.value = await fetchSetlist()
  } catch (err) {
    console.error('[setlist]', err)
  }
}

let setlistTimer: number | undefined
onMounted(async () => {
  window.addEventListener('resize', onResize)
  window.addEventListener('keydown', onGlobalKey)
  document.addEventListener('visibilitychange', onVisible)
  setlistTimer = window.setInterval(loadSetlist, SETLIST_REFRESH_MS)
  void loadSetlist()
  try {
    const cfg = await fetchConfig()
    player = new StreamPlayer(cfg.sampleRate, cfg.tracks)
    player.onChange = () => {
      playing.value = player!.playing
      buffering.value = player!.buffering
    }
    applyVolumes(volumes.value)
    config.value = cfg
    autoplay()
  } catch (err) {
    error.value = (err as Error).message
  }
})
onBeforeUnmount(() => {
  window.removeEventListener('resize', onResize)
  window.removeEventListener('keydown', onGlobalKey)
  document.removeEventListener('visibilitychange', onVisible)
  removeUnlock()
  window.clearInterval(setlistTimer)
  cancelAnimationFrame(raf)
  player?.dispose()
})
function onVisible() {
  if (document.visibilityState !== 'visible') return
  void loadSetlist()
  // back from a phone call / the lock screen: the browser may have suspended the audio
  if (!player?.playing || !player.suspended) return
  player.resume()
  armUnlock() // in case the browser wants a gesture first
}

// ---------------------------------------------------------------- transport
/**
 * Playback starts on load. If the browser blocks autoplay, the audio waits (shown as buffering)
 * and the first click / key anywhere on the page lets it run.
 */
function autoplay() {
  if (!player) return
  player.play(timestamp.value)
  // armed in any case: the <audio> element may only be refused a moment later
  armUnlock()
}
function armUnlock() {
  window.addEventListener('click', unlock, true)
  window.addEventListener('keydown', unlock, true)
}
/** The gesture that unlocked the audio, while it is dispatched: it must not toggle playback too. */
let unlocking = false
function unlock() {
  removeUnlock()
  if (!player?.suspended) return
  player.resume()
  unlocking = true
  setTimeout(() => (unlocking = false))
}
function removeUnlock() {
  window.removeEventListener('click', unlock, true)
  window.removeEventListener('keydown', unlock, true)
}

/** Called from the click / key handler itself: browsers only start audio from a user gesture. */
function setPlaying(v: boolean) {
  if (!player || !config.value) return
  if (unlocking) return
  if (v) {
    if (timestamp.value >= config.value.duration - 1) timestamp.value = 0
    player.play(timestamp.value)
  } else player.pause()
}
function onSeek(ts: number) {
  player?.seek(ts)
}

/** While a hand is dragged, the clock shows the drag, not the playback position. */
const dragging = ref(false)
let raf = 0
function follow() {
  if (!player || !config.value) return
  const t = player.currentTime()
  if (t >= config.value.duration) {
    player.pause()
    timestamp.value = Math.floor(config.value.duration)
    return
  }
  const s = Math.floor(t)
  if (!dragging.value && s !== timestamp.value) timestamp.value = s
  raf = requestAnimationFrame(follow)
}
watch(playing, (p) => {
  cancelAnimationFrame(raf)
  if (p) raf = requestAnimationFrame(follow)
  if ('mediaSession' in navigator) navigator.mediaSession.playbackState = p ? 'playing' : 'paused'
})

// ---------------------------------------------------------------- lock screen / background
// iOS: a 'playback' audio session keeps playing with the screen locked and the mute switch on
const audioSession = (navigator as Navigator & { audioSession?: { type: string } }).audioSession
if (audioSession) audioSession.type = 'playback'
if ('mediaSession' in navigator) {
  navigator.mediaSession.metadata = new MediaMetadata({ title: 'FRAX' })
  navigator.mediaSession.setActionHandler('play', () => setPlaying(true))
  navigator.mediaSession.setActionHandler('pause', () => setPlaying(false))
}

/** Space bar anywhere on the page (the clock handles it itself when focused). */
function onGlobalKey(e: KeyboardEvent) {
  if (e.key !== ' ' || e.defaultPrevented) return
  const t = e.target as HTMLElement | null
  if (t && t !== document.body && t.closest('input, textarea, select, button, [role="slider"]')) return
  e.preventDefault()
  setPlaying(!playing.value)
}

// ---------------------------------------------------------------- setlist editor (pop-over)
const TOKEN_KEY = 'frax-player:setlist-token'
const dialogRef = ref<HTMLDialogElement | null>(null)
const editing = ref(false)
const draft = ref<Artist[]>([])
const saving = ref(false)
const editorMessage = ref('')
const token = ref(readToken())
const tokenRef = ref<HTMLInputElement | null>(null)
const loadSpectrum = computed(() => (config.value ? spectrumLoader(config.value.tracks) : null))
const dirty = computed(() => JSON.stringify(draft.value) !== JSON.stringify(artists.value))

function readToken(): string {
  try {
    return localStorage.getItem(TOKEN_KEY) ?? ''
  } catch {
    return ''
  }
}
watch(token, (t) => {
  try {
    localStorage.setItem(TOKEN_KEY, t)
  } catch {
    // not remembered: asked again next time
  }
})

function openEditor() {
  draft.value = artists.value.map((a) => ({ ...a }))
  editorMessage.value = ''
  editing.value = true
  tracklistOpen.value = false
  dialogRef.value?.showModal()
}
/** Closes the pop-over, asking first when the draft has unsaved changes. */
function closeEditor() {
  if (dirty.value && !window.confirm('Abandonner les modifications de la setlist ?')) return
  dialogRef.value?.close()
}
function onDialogCancel(e: Event) {
  e.preventDefault() // Escape: same as the close button
  closeEditor()
}
async function onSave(list: Artist[]) {
  saving.value = true
  editorMessage.value = ''
  try {
    artists.value = await saveSetlist(list, token.value)
    draft.value = artists.value.map((a) => ({ ...a }))
    editorMessage.value = 'Enregistré'
  } catch (err) {
    editorMessage.value = (err as Error).message
    if (err instanceof HttpError && err.status === 401) {
      editorMessage.value = token.value ? 'Jeton refusé' : 'Jeton requis'
      tokenRef.value?.focus()
    }
  } finally {
    saving.value = false
  }
}
/** Seeks from the editor: the clock follows even when paused. */
function onEditorSeek(ts: number) {
  timestamp.value = ts
  onSeek(ts)
}

// ---------------------------------------------------------------- set export (pop-over)
/** Rough FLAC bitrate of a stereo live recording (bytes / s), for the size shown before downloading. */
const FLAC_BYTES_PER_SECOND = 0.85e6 / 8
const exportRef = ref<HTMLDialogElement | null>(null)
const exportSet = ref<Artist | null>(null)
const exportMode = ref<ExportMode>('line')
const exportGains = computed(() => Object.fromEntries(CHANNELS.map((c) => [c.id, dbToGain(volumes.value[c.id] ?? 0, VOLUME_MIN_DB)])))
const exportSilent = computed(() => exportMode.value === 'mix' && Object.values(exportGains.value).every((g) => g === 0))
const exportHref = computed(() => (exportSet.value ? exportUrl(exportSet.value, exportMode.value, exportGains.value) : ''))
const mixLevels = computed(() => CHANNELS.map((c) => `${c.label} ${formatDb(volumes.value[c.id] ?? 0, VOLUME_MIN_DB)}`).join(' · '))
const exportInfo = computed(() => {
  const set = exportSet.value
  if (!set || !config.value) return null
  const cfg = tracklistConfig(config.value.startDate, config.value.utcOffsetMinutes)
  const seconds = set.end - set.start
  const h = Math.floor(seconds / 3600)
  const m = Math.round((seconds % 3600) / 60)
  const mb = Math.max(1, Math.round((seconds * FLAC_BYTES_PER_SECOND) / 1e6))
  return {
    range: `${timeLabel(set.start, cfg, 'fr-CH')}–${timeLabel(set.end, cfg, 'fr-CH')}`,
    duration: h ? `${h} h ${String(m).padStart(2, '0')}` : `${m} min`,
    size: mb >= 1000 ? `${(mb / 1000).toFixed(1)} Go` : `${mb} Mo`,
    rate: `${(config.value.sampleRate / 1000).toLocaleString('fr-CH')} kHz`,
  }
})
function openExport(set: Artist) {
  exportSet.value = set
  exportRef.value?.showModal()
}
function closeExport() {
  exportRef.value?.close()
}

// ---------------------------------------------------------------- volumes
function applyVolumes(v: Volumes) {
  for (const c of CHANNELS) player?.setGain(c.id, dbToGain(v[c.id] ?? 0, VOLUME_MIN_DB))
}
watch(volumes, (v) => {
  applyVolumes(v)
  saveVolumes(v)
})
</script>

<template>
  <main class="page">
    <p v-if="error" class="message" role="alert">{{ error }}</p>
    <p v-else-if="!config" class="message">FRAX</p>
    <!-- the case is centred on the page; the drawer hangs below it without moving it -->
    <div v-else class="watch" :style="{ height: `${size}px` }">
      <ClockTransport
        v-model="timestamp"
        v-model:tracklist-open="tracklistOpen"
        v-model:drawer-open="drawerOpen"
        :playing="playing"
        :start-date="config.startDate"
        :end-date="endDate"
        :utc-offset-minutes="config.utcOffsetMinutes"
        :artists="artists"
        :size="size"
        :hour-cycle="12"
        :play-pusher="false"
        :play-indicator="false"
        @update:playing="setPlaying"
        @seek="onSeek"
        @drag-start="dragging = true"
        @drag-end="dragging = false"
      >
        <template #tracklist="s">
          <Tracklist
            v-bind="s.bind"
            empty-label="Setlist à venir"
            editable
            downloadable
            download-label="Télécharger le set"
            @edit="openEditor"
            @download="openExport"
          />
        </template>
        <template #drawer>
          <div class="deck">
            <button
              type="button"
              class="play"
              :class="{ 'play--on': playing, 'play--buffering': buffering }"
              :aria-pressed="playing"
              :aria-label="playing ? 'Pause' : 'Lecture'"
              @click="setPlaying(!playing)"
            >
              <svg viewBox="-12 -12 24 24" width="22" height="22" aria-hidden="true">
                <path v-if="playing" d="M-7 -8h5v16h-5zM2 -8h5v16h-5z" />
                <path v-else d="M-6 -9L9 0L-6 9z" />
              </svg>
            </button>
            <VolumeControl v-model="volumes" class="volumes" :channels="CHANNELS" :min="VOLUME_MIN_DB" />
          </div>
        </template>
      </ClockTransport>
    </div>

    <dialog ref="dialogRef" class="editor" aria-label="Éditer la setlist" @cancel="onDialogCancel" @close="editing = false">
      <template v-if="editing && config">
        <SetlistEditor
          v-model="draft"
          :start-date="config.startDate"
          :end-date="endDate"
          :utc-offset-minutes="config.utcOffsetMinutes"
          :timestamp="timestamp"
          :playing="playing"
          :load-spectrum="loadSpectrum"
          :dirty="dirty"
          :saving="saving"
          :message="editorMessage"
          @update:playing="setPlaying"
          @seek="onEditorSeek"
          @save="onSave"
          @cancel="closeEditor"
        />
        <label v-if="config.setlistAuth === 'token'" class="token">
          Jeton d'édition
          <input ref="tokenRef" v-model.trim="token" type="password" autocomplete="off" />
        </label>
      </template>
    </dialog>

    <dialog ref="exportRef" class="export" aria-labelledby="export-title" @close="exportSet = null">
      <form v-if="exportSet && exportInfo" method="dialog">
        <header class="export-head">
          <span id="export-title" class="export-kicker">Télécharger le set</span>
          <strong class="export-name">{{ exportSet.name }}</strong>
          <span class="export-meta">{{ exportInfo.range }} · {{ exportInfo.duration }}</span>
        </header>
        <fieldset class="export-modes">
          <legend class="export-kicker">Version</legend>
          <label class="export-mode" :class="{ 'export-mode--on': exportMode === 'line' }">
            <input v-model="exportMode" type="radio" name="export-mode" value="line" />
            <span class="export-mode-title">Line</span>
            <span class="export-mode-text">La sortie de la table, telle qu'enregistrée.</span>
          </label>
          <label class="export-mode" :class="{ 'export-mode--on': exportMode === 'mix' }">
            <input v-model="exportMode" type="radio" name="export-mode" value="mix" />
            <span class="export-mode-title">Mix d'écoute</span>
            <span class="export-mode-text">Ambiance et line mélangées comme vous les entendez, aux niveaux du tiroir.</span>
            <span class="export-mode-levels">{{ mixLevels }}</span>
          </label>
        </fieldset>
        <p class="export-note">
          <template v-if="exportSilent">Les deux pistes sont coupées : remontez un volume dans le tiroir.</template>
          <template v-else>FLAC stéréo · 16 bits · {{ exportInfo.rate }} · env. {{ exportInfo.size }}</template>
        </p>
        <footer class="export-actions">
          <button type="submit" class="export-btn">Annuler</button>
          <a
            v-if="!exportSilent"
            class="export-btn export-btn--main"
            :href="exportHref"
            download
            @click="closeExport"
          >Télécharger</a>
          <span v-else class="export-btn export-btn--main export-btn--off" aria-disabled="true">Télécharger</span>
        </footer>
      </form>
    </dialog>
  </main>
</template>

<style scoped>
.page {
  display: grid;
  place-items: center;
  min-height: 100vh;
  min-height: 100dvh;
  padding: 24px 28px;
}
.message {
  margin: 0;
  color: var(--muted);
  font-family: var(--font-frax);
  font-size: 20px;
  font-weight: 700;
  letter-spacing: 0.3em;
  text-transform: uppercase;
  text-align: center;
}
/* drawer window: play/pause on the left, faders filling the rest */
.deck {
  display: flex;
  align-items: stretch;
  background: var(--bg);
  border-radius: 0 0 2px 2px;
}
.play {
  flex: none;
  display: grid;
  place-items: center;
  width: 56px;
  margin: 10px 0 12px 12px;
  padding: 0;
  border: 1.5px solid var(--muted);
  border-radius: 2px;
  background: var(--bg);
  color: var(--muted);
  cursor: pointer;
  transition:
    color 0.18s,
    border-color 0.18s,
    transform 0.18s cubic-bezier(0.3, 1.6, 0.5, 1);
}
.play svg {
  fill: currentColor;
}
.play:hover,
.play:focus-visible {
  color: var(--text);
  border-color: var(--text);
  outline: none;
}
.play:active {
  transform: translateY(1px);
}
/* playing: inverted, like the active row of the tracklist */
.play--on,
.play--on:hover {
  background: var(--text);
  border-color: var(--text);
  color: var(--bg);
}
.play--buffering svg {
  animation: buffering 0.9s ease-in-out infinite alternate;
}
@keyframes buffering {
  to {
    opacity: 0.35;
  }
}
.volumes {
  flex: 1;
  min-width: 0;
}
/* setlist editor pop-over: nearly the full width, the timeline needs it */
.editor {
  width: min(1600px, calc(100vw - 32px));
  max-width: none;
  max-height: calc(100dvh - 32px);
  padding: 0;
  overflow: auto;
  border: 1.5px solid var(--muted);
  border-radius: 4px;
  background: var(--bg);
  color: var(--text);
}
.editor::backdrop {
  background: rgb(0 0 0 / 0.75);
}
.token {
  display: flex;
  gap: 10px;
  align-items: center;
  padding: 8px 12px 10px;
  color: var(--muted);
  font-size: 13px;
  letter-spacing: 0.12em;
  text-transform: uppercase;
}
.token input {
  width: 220px;
  height: 26px;
  padding: 0 8px;
  border: 1.5px solid var(--muted);
  border-radius: 2px;
  background: var(--bg);
  color: var(--text);
  font: inherit;
  letter-spacing: normal;
}
.export {
  width: min(420px, calc(100vw - 32px));
  max-height: calc(100dvh - 32px);
  padding: 0;
  overflow: auto;
  border: 1.5px solid var(--muted);
  border-radius: 4px;
  background: var(--bg);
  color: var(--text);
  font-family: var(--font-frax);
}
.export::backdrop {
  background: rgb(0 0 0 / 0.75);
}
.export-head {
  display: flex;
  flex-direction: column;
  gap: 4px;
  padding: 16px 18px 14px;
  border-bottom: 1.5px solid var(--text);
}
.export-kicker {
  color: var(--muted);
  font-size: 12px;
  font-weight: 700;
  letter-spacing: 0.2em;
  text-transform: uppercase;
}
.export-name {
  font-size: 22px;
  line-height: 1.15;
}
.export-meta {
  color: var(--muted);
  font-size: 15px;
  font-variant-numeric: tabular-nums;
}
.export-modes {
  display: flex;
  flex-direction: column;
  gap: 8px;
  margin: 0;
  padding: 14px 18px 4px;
  border: 0;
}
.export-modes legend {
  float: left; /* a floated legend leaves the fieldset border and lays out like a block */
  width: 100%;
  padding: 0 0 2px;
}
.export-mode {
  display: grid;
  grid-template-columns: 1fr;
  gap: 3px;
  padding: 10px 12px 11px;
  border: 1.5px solid var(--muted);
  border-radius: 2px;
  cursor: pointer;
  transition:
    background 0.15s,
    color 0.15s,
    border-color 0.15s;
}
.export-mode input {
  position: absolute;
  opacity: 0;
  pointer-events: none;
}
.export-mode:hover {
  border-color: var(--text);
}
.export-mode:has(input:focus-visible) {
  outline: 1.5px solid var(--text);
  outline-offset: 2px;
}
/* chosen: inverted, like the active row of the tracklist */
.export-mode--on {
  background: var(--text);
  border-color: var(--text);
  color: var(--bg);
}
.export-mode-title {
  font-size: 15px;
  font-weight: 700;
  letter-spacing: 0.16em;
  text-transform: uppercase;
}
.export-mode-text {
  font-size: 15px;
  line-height: 1.3;
}
.export-mode-levels {
  font-size: 13px;
  font-variant-numeric: tabular-nums;
  opacity: 0.75;
}
.export-note {
  margin: 0;
  padding: 10px 18px 14px;
  color: var(--muted);
  font-size: 13px;
  letter-spacing: 0.06em;
}
.export-actions {
  display: flex;
  justify-content: flex-end;
  gap: 8px;
  padding: 0 18px 16px;
}
.export-btn {
  display: inline-grid;
  place-items: center;
  min-width: 112px;
  height: 36px;
  padding: 0 14px;
  border: 1.5px solid var(--muted);
  border-radius: 2px;
  background: var(--bg);
  color: var(--muted);
  font: inherit;
  font-size: 13px;
  font-weight: 700;
  letter-spacing: 0.16em;
  text-decoration: none;
  text-transform: uppercase;
  cursor: pointer;
}
.export-btn:hover,
.export-btn:focus-visible {
  border-color: var(--text);
  color: var(--text);
  outline: none;
}
.export-btn--main {
  border-color: var(--text);
  background: var(--text);
  color: var(--bg);
}
.export-btn--main:hover,
.export-btn--main:focus-visible {
  color: var(--bg);
  outline: 1.5px solid var(--text);
  outline-offset: 2px;
}
.export-btn--off {
  opacity: 0.35;
  cursor: not-allowed;
}
</style>
