<script setup lang="ts">
/**
 * Tracklist — line-up grouped by day; the current artist is inverted with its progress.
 * Fills its container (the dial of ClockTransport, its drawer, or any box).
 * See ./README.md for the full API (props, events, slots, exposed methods).
 */
import { computed, nextTick, onMounted, ref } from 'vue'
import { FRAX_THEME } from '@/theme'
import { artistAt } from '../ClockTransport/clockMath'
import { groupByDay, progressOf, sortArtists, timeLabel, tracklistConfig } from './tracklistLogic'
import { DEFAULT_COLORS, type Artist, type DateInput, type TracklistColors } from './types'

export interface TracklistProps {
  /** Sets to list (`start` / `end` in seconds since `startDate`). */
  artists?: Artist[]
  /** Current playback position, in seconds: marks the current artist and its progress. */
  timestamp?: number
  /** Datetime of timestamp 0, used for wall-clock times and day headers. */
  startDate: DateInput
  /** Minutes east of UTC used to show wall time. `null` = browser offset at startDate. */
  utcOffsetMinutes?: number | null
  /** Locale for times and day headers. */
  locale?: string
  /** Header title. */
  title?: string
  /** Shows the header (title + current time). */
  header?: boolean
  /** Text shown when the line-up is empty. */
  emptyLabel?: string
  /** Max height in px; `null` = fills the container height. */
  maxHeight?: number | null
  /** Centers the current artist on mount. */
  autoScroll?: boolean
  /** CSS font-family. The host page loads Josefin Slab. */
  fontFamily?: string
  /** Partial color overrides, merged with DEFAULT_COLORS. */
  colors?: Partial<TracklistColors>
  /** Shows the "edit" button under the list. */
  editable?: boolean
  /** Label of the edit button. */
  editLabel?: string
  /** Shows a download button at the end of each row; a function chooses the rows. */
  downloadable?: boolean | ((artist: Artist) => boolean)
  /** Rows shown as locked (dimmed, with a padlock): e.g. sets the listener has no access to. */
  locked?: ((artist: Artist) => boolean) | null
  /** Accessible label of the padlock. */
  lockedLabel?: string
  /** Accessible label of the download buttons (followed by the artist name). */
  downloadLabel?: string
  /** Disables selection. */
  disabled?: boolean
}

const props = withDefaults(defineProps<TracklistProps>(), {
  artists: () => [],
  timestamp: 0,
  utcOffsetMinutes: null,
  locale: 'fr-CH',
  title: 'Line-up',
  header: true,
  emptyLabel: 'Aucun artiste',
  maxHeight: null,
  autoScroll: true,
  fontFamily: FRAX_THEME.fontFamily,
  colors: () => ({}),
  editable: false,
  editLabel: 'Éditer la setlist',
  downloadable: false,
  downloadLabel: 'Télécharger',
  locked: null,
  lockedLabel: 'Accès restreint',
  disabled: false,
})

const emit = defineEmits<{
  /** An artist was clicked: the parent seeks to `artist.start`. */
  select: [artist: Artist]
  /** Hovered / focused artist, `null` when it leaves (e.g. to highlight its arc on the dial). */
  highlight: [artist: Artist | null]
  /** The edit button was clicked: the parent opens its setlist editor. */
  edit: []
  /** The download button of a row was clicked (`downloadable`): the parent offers the export. */
  download: [artist: Artist]
}>()

defineSlots<{
  /** Replaces the content of a row. */
  artist?(scope: { artist: Artist; active: boolean; range: string; progress: number }): unknown
}>()

const palette = computed<TracklistColors>(() => ({ ...DEFAULT_COLORS, ...props.colors }))
const cssVars = computed(() => ({
  '--tl-face': palette.value.face,
  '--tl-surface': palette.value.surface,
  '--tl-ink': palette.value.ink,
  '--tl-muted': palette.value.muted,
  '--tl-font': props.fontFamily,
  '--tl-max-height': props.maxHeight === null ? '100%' : `${props.maxHeight}px`,
}))

const cfg = computed(() => tracklistConfig(props.startDate, props.utcOffsetMinutes))
const groups = computed(() => groupByDay(props.artists, cfg.value, props.locale))
const currentArtist = computed(() => artistAt(sortArtists(props.artists), props.timestamp))
const time = (ts: number) => timeLabel(ts, cfg.value, props.locale)
const canDownload = (a: Artist) => (typeof props.downloadable === 'function' ? props.downloadable(a) : props.downloadable)
const isLocked = (a: Artist) => props.locked?.(a) ?? false
const anyDownload = computed(() => props.artists.some(canDownload))

function select(a: Artist) {
  if (!props.disabled) emit('select', a)
}

const listRef = ref<HTMLElement | null>(null)
/** Scrolls the list so the current artist is centered. */
function scrollToActive() {
  const list = listRef.value
  const active = list?.querySelector<HTMLElement>('.tl-artist--active')
  if (list && active) list.scrollTop = active.offsetTop - list.clientHeight / 2 + active.clientHeight / 2
}
onMounted(async () => {
  if (!props.autoScroll) return
  await nextTick()
  scrollToActive()
})

defineExpose({ scrollToActive })
</script>

<template>
  <section class="tl" :class="{ 'tl--disabled': disabled }" :style="cssVars" :aria-label="title">
    <header v-if="header" class="tl-head">
      <span>{{ title }}</span>
      <span class="tl-dim">{{ time(timestamp) }}</span>
    </header>
    <div ref="listRef" class="tl-list">
      <p v-if="!groups.length" class="tl-dim tl-empty">{{ emptyLabel }}</p>
      <section v-for="g in groups" :key="g.day">
        <h3 class="tl-day">{{ g.label }}</h3>
        <div
          v-for="a in g.artists"
          :key="a.name + a.start"
          class="tl-row"
          :class="{ 'tl-row--active': a === currentArtist }"
        >
          <button
            type="button"
            class="tl-artist"
            :class="{ 'tl-artist--active': a === currentArtist, 'tl-artist--locked': isLocked(a) }"
            :disabled="disabled"
            @click="select(a)"
            @pointerenter="emit('highlight', a)"
            @pointerleave="emit('highlight', null)"
            @focus="emit('highlight', a)"
            @blur="emit('highlight', null)"
          >
            <slot
              name="artist"
              :artist="a"
              :active="a === currentArtist"
              :range="`${time(a.start)}–${time(a.end)}`"
              :progress="progressOf(a, timestamp)"
            >
              <span class="tl-artist-time">{{ time(a.start) }}</span>
              <span v-if="a.color" class="tl-swatch" :style="{ background: a.color }" />
              <span class="tl-artist-name">{{ a.name }}</span>
              <svg v-if="isLocked(a)" class="tl-lock" viewBox="0 0 16 16" width="12" height="12" role="img" :aria-label="lockedLabel">
                <title>{{ lockedLabel }}</title>
                <path d="M4.5 7.5V5a3.5 3.5 0 0 1 7 0v2.5M3 7.5h10v7H3z" />
              </svg>
              <span v-if="a === currentArtist" class="tl-artist-bar" :style="{ width: `${progressOf(a, timestamp) * 100}%` }" />
            </slot>
          </button>
          <button
            v-if="canDownload(a)"
            type="button"
            class="tl-download"
            :aria-label="`${downloadLabel} ${a.name}`"
            :title="downloadLabel"
            @click="emit('download', a)"
          >
            <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true">
              <path d="M8 2v8M4.5 6.5L8 10l3.5-3.5M3 13.5h10" />
            </svg>
          </button>
          <!-- keeps the rows aligned when only some of them can be downloaded -->
          <span v-else-if="anyDownload" class="tl-download tl-download--none" aria-hidden="true" />
        </div>
      </section>
    </div>
    <button v-if="editable" type="button" class="tl-edit" @click="emit('edit')">{{ editLabel }}</button>
  </section>
</template>

<style scoped>
.tl {
  display: flex;
  flex-direction: column;
  width: 100%;
  height: 100%;
  max-height: var(--tl-max-height);
  background: var(--tl-face);
  color: var(--tl-ink);
  font-family: var(--tl-font);
  border-radius: 2px;
  overflow: hidden;
}
.tl-head {
  display: flex;
  justify-content: space-between;
  align-items: baseline;
  padding: 10px 12px 8px;
  border-bottom: 1.5px solid var(--tl-ink);
  font-size: 16px;
  font-weight: 700;
  letter-spacing: 0.2em;
  text-transform: uppercase;
}
.tl-head .tl-dim {
  font-size: 14px;
  letter-spacing: 0.05em;
  font-variant-numeric: tabular-nums;
}
.tl-dim {
  color: var(--tl-muted);
}
.tl-list {
  position: relative; /* offsetTop of rows is measured from the list */
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  padding: 0 6px 8px 4px;
  scrollbar-width: thin;
  scrollbar-color: var(--tl-muted) transparent;
}
.tl-day {
  position: sticky;
  top: 0;
  z-index: 1;
  margin: 0;
  padding: 10px 8px 4px;
  background: var(--tl-face);
  color: var(--tl-muted);
  font-size: 12px;
  font-weight: 700;
  letter-spacing: 0.16em;
  text-transform: uppercase;
}
.tl-empty {
  margin: 0;
  padding: 12px;
  font-size: 15px;
}
.tl-row {
  display: flex;
  align-items: stretch;
  border-radius: 2px;
}
.tl-row--active {
  background: var(--tl-ink);
  color: var(--tl-face);
}
.tl-artist {
  position: relative;
  display: flex;
  flex: 1;
  min-width: 0;
  gap: 10px;
  align-items: baseline;
  padding: 5px 8px;
  border: 0;
  border-radius: 2px;
  background: transparent;
  color: var(--tl-ink);
  font: inherit;
  font-size: 15px;
  text-align: left;
  cursor: pointer;
  overflow: hidden;
}
.tl-artist:hover:not(:disabled) {
  background: var(--tl-surface);
}
.tl-artist:focus-visible {
  outline: 1.5px solid var(--tl-ink);
  outline-offset: -1.5px;
}
.tl-artist:disabled {
  cursor: default;
  opacity: 0.6;
}
.tl-artist--active,
.tl-artist--active:hover:not(:disabled) {
  background: var(--tl-ink);
  color: var(--tl-face);
}
.tl-artist--active .tl-artist-time {
  color: var(--tl-face);
}
.tl-artist-time {
  flex: none;
  color: var(--tl-muted);
  font-size: 14px;
  font-variant-numeric: tabular-nums;
}
.tl-artist-name {
  font-weight: 700;
}
.tl-artist--locked .tl-artist-name {
  color: var(--tl-muted);
}
.tl-artist--locked.tl-artist--active .tl-artist-name {
  color: var(--tl-face);
}
.tl-lock {
  flex: none;
  align-self: center;
  fill: none;
  stroke: currentColor;
  stroke-width: 1.5;
  opacity: 0.8;
}
.tl-swatch {
  flex: none;
  align-self: center;
  width: 8px;
  height: 8px;
  border-radius: 1px;
}
.tl-artist--active .tl-swatch {
  outline: 1.5px solid var(--tl-face);
}
.tl-download {
  flex: none;
  display: grid;
  place-items: center;
  width: 30px;
  padding: 0;
  border: 0;
  border-radius: 2px;
  background: transparent;
  color: var(--tl-muted);
  cursor: pointer;
}
.tl-download svg {
  fill: none;
  stroke: currentColor;
  stroke-width: 1.6;
  stroke-linecap: square;
}
.tl-download--none {
  pointer-events: none;
}
.tl-download:hover,
.tl-download:focus-visible {
  background: var(--tl-surface);
  color: var(--tl-ink);
  outline: none;
}
.tl-row--active .tl-download {
  color: var(--tl-face);
}
.tl-row--active .tl-download:hover,
.tl-row--active .tl-download:focus-visible {
  background: var(--tl-face);
  color: var(--tl-ink);
}
.tl-edit {
  flex: none;
  margin: 0;
  padding: 8px 12px 9px;
  border: 0;
  border-top: 1.5px solid var(--tl-surface);
  background: var(--tl-face);
  color: var(--tl-muted);
  font: inherit;
  font-size: 13px;
  font-weight: 700;
  letter-spacing: 0.16em;
  text-transform: uppercase;
  cursor: pointer;
}
.tl-edit:hover,
.tl-edit:focus-visible {
  color: var(--tl-ink);
  outline: none;
}
.tl-artist-bar {
  position: absolute;
  left: 0;
  bottom: 0;
  height: 3px;
  background: var(--tl-face);
  opacity: 0.6;
}
</style>
