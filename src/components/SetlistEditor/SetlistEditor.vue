<script setup lang="ts">
/**
 * SetlistEditor — horizontal timeline of the recording: spectrum of each track, and the sets as
 * colored blocks whose in / out markers are dragged into place. Meant to be shown in a pop-over.
 * Controlled: edits the `modelValue` draft; the parent saves it on `save`.
 * See ./README.md for the full API (props, events, slots, exposed methods).
 */
import { computed, nextTick, onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue'
import { FRAX_THEME } from '@/theme'
import { createClockConfig, formatElapsed, formatTimestamp } from '../ClockTransport/clockMath'
import { grayLut, peaksOf, spectrumPixels } from './spectrumLogic'
import {
  centerView,
  clampView,
  defaultEnd,
  formatTimeOfDay,
  hitTest,
  moveSet,
  nextColor,
  panView,
  parseTimeOfDay,
  removeSet,
  resizeSet,
  roundTime,
  rulerTicks,
  snapCandidates,
  snapTime,
  timeToX,
  updateSet,
  withTimeOfDay,
  xToTime,
  zoomView,
  HANDLE_PX,
  SNAP_PX,
} from './timelineLogic'
import {
  DEFAULT_COLORS,
  DEFAULT_LANES,
  SET_PALETTE,
  type Artist,
  type DateInput,
  type SetlistEditorColors,
  type SpectrumLane,
  type SpectrumLoader,
  type TimeView,
} from './types'

export interface SetlistEditorProps {
  /** The setlist draft being edited (v-model). `start` / `end` in seconds since `startDate`. */
  modelValue?: Artist[]
  /** Datetime of timestamp 0. */
  startDate: DateInput
  /** End of the recording. */
  endDate: DateInput
  /** Minutes east of UTC used to show wall time. `null` = browser offset at startDate. */
  utcOffsetMinutes?: number | null
  /** Locale for times and days. */
  locale?: string
  /** Playback position (s): playhead, target of I / O and "+ Set". */
  timestamp?: number
  /** Playback state (v-model:playing), toggled by the toolbar button and the space bar. */
  playing?: boolean
  /** Spectrum lanes, top to bottom. */
  lanes?: SpectrumLane[]
  /** Spectrum provider; `null` = lanes without spectrum. */
  loadSpectrum?: SpectrumLoader | null
  /** Colors offered for the sets (new sets take the least used one). */
  palette?: string[]
  /** Height of each spectrum lane, in px. */
  laneHeight?: number
  /** Enables the save button (the parent compares the draft with the saved setlist). */
  dirty?: boolean
  /** Shows the save as running. */
  saving?: boolean
  /** Status line of the toolbar (e.g. "Enregistré", or an error). */
  message?: string
  /** CSS font-family. The host page loads Josefin Slab. */
  fontFamily?: string
  /** Partial color overrides, merged with DEFAULT_COLORS. */
  colors?: Partial<SetlistEditorColors>
  /** Read-only: no editing, the timeline can still be explored. */
  disabled?: boolean
  /** Toolbar title. */
  title?: string
  /** Name of one item ("Set"): "+ Set" button and default names of new items ("Set 3"). */
  itemLabel?: string
  /** Index of the selected set in `modelValue` (v-model:selected), `null` for none. */
  selected?: number | null
  /** Shows the inspector under the timeline; off when the parent edits the selected set itself. */
  inspector?: boolean
}

const props = withDefaults(defineProps<SetlistEditorProps>(), {
  modelValue: () => [],
  utcOffsetMinutes: null,
  locale: 'fr-CH',
  timestamp: 0,
  playing: false,
  lanes: () => DEFAULT_LANES,
  loadSpectrum: null,
  palette: () => SET_PALETTE,
  laneHeight: 84,
  dirty: false,
  saving: false,
  message: '',
  fontFamily: FRAX_THEME.fontFamily,
  colors: () => ({}),
  disabled: false,
  title: 'Setlist',
  itemLabel: 'Set',
  selected: null,
  inspector: true,
})

const emit = defineEmits<{
  /** The draft, continuously while dragging and typing. */
  'update:modelValue': [setlist: Artist[]]
  /** The draft after a finished edit (drag released, field validated, undo…). */
  change: [setlist: Artist[]]
  /** Click on the ruler or a spectrum lane, or "listen" buttons: move the playback there. */
  seek: [timestamp: number]
  'update:playing': [playing: boolean]
  /** Save button: the parent stores the draft. */
  save: [setlist: Artist[]]
  /** Close button: the parent discards the draft (or asks). */
  cancel: []
  /** Selection changed (click on a set, new set, delete, Escape…). */
  'update:selected': [index: number | null]
}>()

const theme = computed<SetlistEditorColors>(() => ({ ...DEFAULT_COLORS, ...props.colors }))
const RULER_H = 26
const SETS_H = 40
const cssVars = computed(() => ({
  '--se-face': theme.value.face,
  '--se-surface': theme.value.surface,
  '--se-ink': theme.value.ink,
  '--se-muted': theme.value.muted,
  '--se-line': theme.value.line,
  '--se-font': props.fontFamily,
  '--se-lane-h': `${props.laneHeight}px`,
  '--se-ruler-h': `${RULER_H}px`,
  '--se-sets-h': `${SETS_H}px`,
}))

const cfg = computed(() =>
  createClockConfig({ startDate: props.startDate, endDate: props.endDate, utcOffsetMinutes: props.utcOffsetMinutes }),
)
const duration = computed(() => cfg.value.duration)
const free = computed(() => ({ ...cfg.value, duration: Number.MAX_SAFE_INTEGER }))
const dayOf = (t: number) => formatTimestamp(t, free.value, props.locale, { weekday: 'short', day: 'numeric' })
const clockOf = (t: number) => formatTimeOfDay(t, cfg.value)

// ---------------------------------------------------------------- view (zoom / pan)
const timelineRef = ref<HTMLElement | null>(null)
const width = ref(800)
const view = ref<TimeView>({ start: 0, end: Math.max(1, duration.value) })
watch(duration, (d) => (view.value = clampView(view.value, d)))
const x = (t: number) => timeToX(t, view.value, width.value)
const ticks = computed(() => rulerTicks(view.value, width.value, cfg.value, props.locale))
const spanLabel = computed(() => formatElapsed(view.value.end - view.value.start))

function zoom(factor: number, anchor = (view.value.start + view.value.end) / 2) {
  view.value = zoomView(view.value, factor, anchor, duration.value)
}
/** Shows [start, end] (seconds). */
function zoomTo(start: number, end: number) {
  view.value = clampView({ start, end }, duration.value)
}
/** Centers the view on `t`, keeping the zoom. */
function centerOn(t: number) {
  view.value = centerView(t, view.value.end - view.value.start, duration.value)
}
function showAll() {
  view.value = { start: 0, end: duration.value }
}

let resize: ResizeObserver | undefined
onMounted(() => {
  const el = timelineRef.value!
  width.value = el.clientWidth || 800
  if (typeof ResizeObserver === 'undefined') return
  resize = new ResizeObserver(() => (width.value = el.clientWidth || width.value))
  resize.observe(el)
})

function onWheel(e: WheelEvent) {
  e.preventDefault()
  const rect = timelineRef.value!.getBoundingClientRect()
  const anchor = xToTime(e.clientX - rect.left, view.value, width.value)
  const horizontal = e.shiftKey ? e.deltaY : e.deltaX
  if (!e.ctrlKey && Math.abs(horizontal) > Math.abs(e.deltaY) * (e.shiftKey ? 0 : 1)) {
    view.value = panView(view.value, (horizontal / width.value) * (view.value.end - view.value.start), duration.value)
  } else {
    // Pinch on a trackpad arrives as ctrl + wheel, with small deltas.
    zoom(Math.exp(e.deltaY * (e.ctrlKey ? 0.01 : 0.002)), anchor)
  }
}

// ---------------------------------------------------------------- editing (controlled, with undo)
const selected = ref<number | null>(props.selected)
watch(
  () => props.selected,
  (v) => (selected.value = v),
)
watch(selected, (v) => v !== props.selected && emit('update:selected', v))
const sets = computed(() => props.modelValue)
const current = computed(() => (selected.value === null ? undefined : sets.value[selected.value]))
watch(
  () => sets.value.length,
  (n) => selected.value !== null && selected.value >= n && (selected.value = null),
)
const undoStack: Artist[][] = []
const redoStack: Artist[][] = []
const history = reactive({ undo: 0, redo: 0 })
function syncHistory() {
  history.undo = undoStack.length
  history.redo = redoStack.length
}

/** Records `before` for undo, then applies `next`. */
function commit(next: Artist[], before: Artist[] = sets.value) {
  if (props.disabled) return
  undoStack.push(before)
  if (undoStack.length > 200) undoStack.shift()
  redoStack.length = 0
  syncHistory()
  emit('update:modelValue', next)
  emit('change', next)
}
function undo() {
  const prev = undoStack.pop()
  if (!prev || props.disabled) return
  redoStack.push(sets.value)
  syncHistory()
  emit('update:modelValue', prev)
  emit('change', prev)
}
function redo() {
  const next = redoStack.pop()
  if (!next || props.disabled) return
  undoStack.push(sets.value)
  syncHistory()
  emit('update:modelValue', next)
  emit('change', next)
}

function addSetAt(t: number) {
  const start = Math.min(Math.max(0, Math.round(t)), Math.max(0, duration.value - 1))
  const set: Artist = {
    name: `${props.itemLabel} ${sets.value.length + 1}`,
    start,
    end: defaultEnd(sets.value, start, duration.value),
    color: nextColor(sets.value, props.palette),
  }
  commit([...sets.value, set])
  selected.value = sets.value.length // index of the new set once the parent applies the update
  void nextTick(() => nameRef.value?.select())
}
function deleteSelected() {
  if (selected.value === null) return
  commit(removeSet(sets.value, selected.value))
  selected.value = null
}
function patchSelected(patch: Partial<Artist>) {
  if (selected.value !== null) commit(updateSet(sets.value, selected.value, patch))
}
/** I / O at the playhead. Without a selection, I starts a new set there. */
function markIn() {
  if (selected.value === null) return addSetAt(props.timestamp)
  patchSelected(resizeSet(current.value!, 'in', props.timestamp, duration.value))
}
function markOut() {
  if (selected.value !== null) patchSelected(resizeSet(current.value!, 'out', props.timestamp, duration.value))
}

// ---------------------------------------------------------------- pointer on the timeline
type Mode =
  | { kind: 'pan'; x0: number; view0: TimeView; moved: boolean; seekable: boolean }
  | { kind: 'edge'; index: number; edge: 'in' | 'out'; before: Artist[] }
  | { kind: 'move'; index: number; t0: number; set0: Artist; before: Artist[]; moved: boolean }
  | { kind: 'create'; anchor: number; x0: number; before: Artist[]; index: number | null }
let mode: Mode | null = null
const cursor = ref('')
const dragging = ref(false)

function local(e: PointerEvent) {
  const rect = timelineRef.value!.getBoundingClientRect()
  return { x: e.clientX - rect.left, y: e.clientY - rect.top }
}
/** Snapped, rounded time under the pointer while editing (Alt disables snapping). */
function editTime(px: number, e: PointerEvent, skip: number): number {
  const t = xToTime(px, view.value, width.value)
  const tol = (SNAP_PX / width.value) * (view.value.end - view.value.start)
  const snapped = e.altKey ? t : snapTime(t, snapCandidates(sets.value, skip, [props.timestamp]), tol)
  return snapped === t ? roundTime(t, view.value, width.value) : snapped
}
/** Edge of the selected set under `px`, wherever the pointer is (its markers span every lane). */
function selectedEdgeAt(px: number): 'in' | 'out' | null {
  const a = current.value
  if (!a) return null
  if (Math.abs(px - x(a.start)) <= HANDLE_PX) return 'in'
  if (Math.abs(px - x(a.end)) <= HANDLE_PX) return 'out'
  return null
}

function onPointerDown(e: PointerEvent) {
  if (e.button > 0) return
  const { x: px, y } = local(e)
  timelineRef.value!.setPointerCapture?.(e.pointerId)
  rootRef.value?.focus({ preventScroll: true })
  dragging.value = true
  const inSets = y >= RULER_H && y < RULER_H + SETS_H
  const edge = props.disabled ? null : selectedEdgeAt(px)
  if (edge && selected.value !== null) {
    mode = { kind: 'edge', index: selected.value, edge, before: sets.value }
    return
  }
  if (inSets) {
    const hit = hitTest(sets.value, px, view.value, width.value)
    if (hit) {
      selected.value = hit.index
      if (props.disabled) mode = null
      else if (hit.part === 'body') {
        mode = { kind: 'move', index: hit.index, t0: xToTime(px, view.value, width.value), set0: sets.value[hit.index]!, before: sets.value, moved: false }
      } else mode = { kind: 'edge', index: hit.index, edge: hit.part, before: sets.value }
      return
    }
    if (!props.disabled) {
      mode = { kind: 'create', anchor: editTime(px, e, -1), x0: px, before: sets.value, index: null }
      return
    }
  }
  mode = { kind: 'pan', x0: px, view0: view.value, moved: false, seekable: !inSets }
}

function onPointerMove(e: PointerEvent) {
  const { x: px, y } = local(e)
  if (!mode) {
    cursor.value = hoverCursor(px, y)
    return
  }
  const m = mode
  if (m.kind === 'pan') {
    if (Math.abs(px - m.x0) > 3) m.moved = true
    if (m.moved) view.value = panView(m.view0, (-(px - m.x0) / width.value) * (m.view0.end - m.view0.start), duration.value)
  } else if (m.kind === 'edge') {
    const set = sets.value[m.index]
    if (set) emit('update:modelValue', updateSet(sets.value, m.index, resizeSet(set, m.edge, editTime(px, e, m.index), duration.value)))
  } else if (m.kind === 'move') {
    const t = xToTime(px, view.value, width.value)
    if (!m.moved && Math.abs(x(t) - x(m.t0)) < 3) return
    m.moved = true
    let next = moveSet(m.set0, t - m.t0, duration.value)
    // Snap whichever edge is closer to another set's edge.
    if (!e.altKey) {
      const tol = (SNAP_PX / width.value) * (view.value.end - view.value.start)
      const cands = snapCandidates(sets.value, m.index, [props.timestamp])
      const sIn = snapTime(next.start, cands, tol)
      const sOut = snapTime(next.end, cands, tol)
      if (sIn !== next.start) next = moveSet(m.set0, sIn - m.set0.start, duration.value)
      else if (sOut !== next.end) next = moveSet(m.set0, sOut - m.set0.end, duration.value)
    }
    const round = roundTime(next.start, view.value, width.value)
    next = moveSet(m.set0, round - m.set0.start, duration.value)
    emit('update:modelValue', updateSet(sets.value, m.index, next))
  } else if (m.kind === 'create') {
    if (m.index === null && Math.abs(px - m.x0) < 4) return
    const t = editTime(px, e, m.index ?? -1)
    const span = { start: Math.min(m.anchor, t), end: Math.max(m.anchor, t, Math.min(m.anchor, t) + 1) }
    if (m.index === null) {
      m.index = sets.value.length
      selected.value = m.index
      emit('update:modelValue', [...sets.value, { name: `${props.itemLabel} ${m.index + 1}`, ...span, color: nextColor(sets.value, props.palette) }])
    } else emit('update:modelValue', updateSet(sets.value, m.index, span))
  }
}

function onPointerUp(e: PointerEvent) {
  const m = mode
  mode = null
  dragging.value = false
  if (!m) return
  const { x: px } = local(e)
  if (m.kind === 'pan') {
    if (!m.moved && m.seekable) emit('seek', Math.round(xToTime(px, view.value, width.value)))
    else if (!m.moved) selected.value = null
    return
  }
  if (m.kind === 'create' && m.index === null) {
    selected.value = null
    return
  }
  if (m.kind === 'move' && !m.moved) return
  if (sets.value !== m.before) commit(sets.value, m.before)
  if (m.kind === 'create') void nextTick(() => nameRef.value?.select())
}

function hoverCursor(px: number, y: number): string {
  if (selectedEdgeAt(px) && !props.disabled) return 'ew-resize'
  if (y >= RULER_H && y < RULER_H + SETS_H) {
    const hit = hitTest(sets.value, px, view.value, width.value)
    if (!hit) return props.disabled ? '' : 'crosshair'
    return props.disabled ? 'pointer' : hit.part === 'body' ? 'grab' : 'ew-resize'
  }
  return y < RULER_H ? 'pointer' : 'grab'
}

// ---------------------------------------------------------------- keyboard
const rootRef = ref<HTMLElement | null>(null)
function onKey(e: KeyboardEvent) {
  const target = e.target as HTMLElement
  if (target.closest('input, textarea, select')) return
  const mod = e.metaKey || e.ctrlKey
  const span = view.value.end - view.value.start
  if (mod && e.key.toLowerCase() === 'z') e.shiftKey ? redo() : undo()
  else if (mod && e.key.toLowerCase() === 'y') redo()
  else if (mod) return
  else if (e.key === ' ' && !target.closest('button')) emit('update:playing', !props.playing)
  else if (e.key === 'i' || e.key === 'I') markIn()
  else if (e.key === 'o' || e.key === 'O') markOut()
  else if ((e.key === 'Delete' || e.key === 'Backspace') && !props.disabled) deleteSelected()
  else if (e.key === 'Escape' && selected.value !== null) {
    selected.value = null
    e.stopPropagation() // keep the pop-over open: Escape first clears the selection
  } else if (e.key === '+' || e.key === '=') zoom(0.5, props.timestamp)
  else if (e.key === '-') zoom(2, props.timestamp)
  else if (e.key === 'ArrowLeft') view.value = panView(view.value, -span * 0.1, duration.value)
  else if (e.key === 'ArrowRight') view.value = panView(view.value, span * 0.1, duration.value)
  else return
  e.preventDefault()
}

// ---------------------------------------------------------------- inspector fields
const nameRef = ref<HTMLInputElement | null>(null)
let fieldBefore: Artist[] | null = null
function onNameFocus() {
  fieldBefore = sets.value
}
function onNameInput(e: Event) {
  if (selected.value === null) return
  emit('update:modelValue', updateSet(sets.value, selected.value, { name: (e.target as HTMLInputElement).value }))
}
function onNameChange() {
  if (fieldBefore && fieldBefore !== sets.value) commit(sets.value, fieldBefore)
  fieldBefore = null
}
const timeError = ref<'in' | 'out' | null>(null)
function onTimeChange(edge: 'in' | 'out', e: Event) {
  const a = current.value
  if (!a) return
  const sod = parseTimeOfDay((e.target as HTMLInputElement).value)
  if (sod === null) {
    timeError.value = edge
    return
  }
  timeError.value = null
  const t = withTimeOfDay(edge === 'in' ? a.start : a.end, sod, cfg.value)
  patchSelected(resizeSet(a, edge, t, duration.value))
}

// ---------------------------------------------------------------- spectrum lanes
const lut = grayLut()
interface LaneCache {
  view: TimeView
  img: HTMLCanvasElement
  peaks: Float32Array
}
const caches = new Map<string, LaneCache>()
const laneStatus = reactive<Record<string, string>>({})
const canvasRefs = new Map<string, HTMLCanvasElement>()
const overviewRef = ref<HTMLCanvasElement | null>(null)
let overviewCache: LaneCache | undefined
let loadTimer: number | undefined
let retryTimer: number | undefined
let aborter = new AbortController()

function setCanvas(id: string, el: unknown) {
  if (el instanceof HTMLCanvasElement) canvasRefs.set(id, el)
  else canvasRefs.delete(id)
}

function toImage(data: Uint8Array, buckets: number, bands: number): HTMLCanvasElement {
  const img = document.createElement('canvas')
  img.width = buckets
  img.height = bands
  img.getContext('2d')!.putImageData(new ImageData(spectrumPixels(data, buckets, bands, lut), buckets, bands), 0, 0)
  return img
}

/** Paints a cached image onto `canvas`, stretched to where its time range falls in `v`. */
function paint(canvas: HTMLCanvasElement, cache: LaneCache | undefined, v: TimeView, peaks: boolean) {
  const dpr = window.devicePixelRatio || 1
  const w = canvas.clientWidth
  const h = canvas.clientHeight
  if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
    canvas.width = Math.round(w * dpr)
    canvas.height = Math.round(h * dpr)
  }
  const ctx = canvas.getContext('2d')
  if (!ctx) return
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
  ctx.clearRect(0, 0, w, h)
  if (!cache) return
  const x0 = timeToX(cache.view.start, v, w)
  const x1 = timeToX(cache.view.end, v, w)
  ctx.imageSmoothingEnabled = true
  ctx.drawImage(cache.img, x0, 0, x1 - x0, h)
  if (!peaks) return
  // Peak envelope, as a thin line along the bottom
  ctx.strokeStyle = theme.value.ink
  ctx.globalAlpha = 0.5
  ctx.lineWidth = 1
  ctx.beginPath()
  const n = cache.peaks.length
  for (let i = 0; i < n; i++) {
    const px = x0 + ((i + 0.5) / n) * (x1 - x0)
    const py = h - 1 - cache.peaks[i]! * (h - 2)
    if (i === 0) ctx.moveTo(px, py)
    else ctx.lineTo(px, py)
  }
  ctx.stroke()
  ctx.globalAlpha = 1
}

function repaint() {
  for (const lane of props.lanes) {
    const c = canvasRefs.get(lane.id)
    if (c) paint(c, caches.get(lane.id), view.value, true)
  }
  if (overviewRef.value) paint(overviewRef.value, overviewCache, { start: 0, end: duration.value }, false)
}

async function fetchSlice(lane: string, v: TimeView, buckets: number, signal: AbortSignal): Promise<LaneCache | 'pending' | null> {
  const load = props.loadSpectrum
  if (!load || buckets < 1) return null
  const res = await load({ lane, from: v.start, to: v.end, buckets, signal })
  if (res.status === 'pending') {
    laneStatus[lane] = `Analyse du spectre… ${Math.round(res.progress * 100)} %`
    return 'pending'
  }
  laneStatus[lane] = ''
  const n = Math.floor(res.data.length / (1 + res.bands))
  return { view: v, img: toImage(res.data, n, res.bands), peaks: peaksOf(res.data, n, res.bands) }
}

async function loadAll() {
  aborter.abort()
  aborter = new AbortController()
  const signal = aborter.signal
  window.clearTimeout(retryTimer)
  const v = { ...view.value }
  const buckets = Math.round(width.value)
  let pending = false
  await Promise.all([
    ...props.lanes.map(async (lane) => {
      try {
        const r = await fetchSlice(lane.id, v, buckets, signal)
        if (signal.aborted) return
        if (r === 'pending') pending = true
        else if (r) caches.set(lane.id, r)
      } catch (err) {
        if (!signal.aborted) laneStatus[lane.id] = `Spectre indisponible (${(err as Error).message})`
      }
    }),
    (async () => {
      const lane = props.lanes[0]
      if (!lane || (overviewCache && overviewCache.img.width === buckets && overviewCache.view.end === duration.value)) return
      const r = await fetchSlice(lane.id, { start: 0, end: duration.value }, buckets, signal).catch(() => null)
      if (r && r !== 'pending' && !signal.aborted) overviewCache = r
    })(),
  ])
  if (signal.aborted) return
  repaint()
  if (pending) retryTimer = window.setTimeout(loadAll, 3000)
}

watch(
  [view, width, () => props.loadSpectrum, () => props.lanes],
  () => {
    repaint()
    window.clearTimeout(loadTimer)
    loadTimer = window.setTimeout(loadAll, 120)
  },
  { flush: 'post' },
)
onMounted(() => void nextTick(() => loadAll()))
onBeforeUnmount(() => {
  resize?.disconnect()
  aborter.abort()
  window.clearTimeout(loadTimer)
  window.clearTimeout(retryTimer)
})

// ---------------------------------------------------------------- overview (whole recording)
let overviewDrag = false
function overviewAt(e: PointerEvent) {
  const el = e.currentTarget as HTMLElement
  const rect = el.getBoundingClientRect()
  centerOn(((e.clientX - rect.left) / rect.width) * duration.value)
}
function onOverviewDown(e: PointerEvent) {
  ;(e.currentTarget as HTMLElement).setPointerCapture?.(e.pointerId)
  overviewDrag = true
  overviewAt(e)
}
const pct = (t: number) => `${(t / Math.max(1, duration.value)) * 100}%`

const visibleSets = computed(() =>
  sets.value
    .map((a, i) => ({ a, i, x0: x(a.start), x1: x(a.end) }))
    .filter((s) => s.x1 >= -2 && s.x0 <= width.value + 2),
)
const playheadX = computed(() => x(props.timestamp))

defineExpose({ zoomTo, centerOn, showAll, undo, redo, addSetAt })
</script>

<template>
  <div ref="rootRef" class="se" :class="{ 'se--disabled': disabled }" :style="cssVars" tabindex="-1" @keydown="onKey">
    <header class="se-bar">
      <span class="se-title">{{ title }}</span>
      <button
        type="button"
        class="se-btn se-play"
        :class="{ 'se-btn--on': playing }"
        :aria-pressed="playing"
        :aria-label="playing ? 'Pause' : 'Lecture'"
        @click="emit('update:playing', !playing)"
      >
        <svg viewBox="-12 -12 24 24" width="14" height="14" aria-hidden="true">
          <path v-if="playing" d="M-7 -8h5v16h-5zM2 -8h5v16h-5z" />
          <path v-else d="M-6 -9L9 0L-6 9z" />
        </svg>
      </button>
      <span class="se-clock">{{ dayOf(timestamp) }} {{ clockOf(timestamp) }}</span>
      <span class="se-sep" />
      <button type="button" class="se-btn" :disabled="disabled" title="Nouveau à la position de lecture (I)" @click="addSetAt(timestamp)">+ {{ itemLabel }}</button>
      <button type="button" class="se-btn" :disabled="disabled || !history.undo" title="Annuler (Ctrl+Z)" @click="undo">↶</button>
      <button type="button" class="se-btn" :disabled="disabled || !history.redo" title="Rétablir (Ctrl+Maj+Z)" @click="redo">↷</button>
      <span class="se-sep" />
      <button type="button" class="se-btn" title="Zoom arrière (−)" aria-label="Zoom arrière" @click="zoom(2)">−</button>
      <span class="se-span" :title="'Durée affichée'">{{ spanLabel }}</span>
      <button type="button" class="se-btn" title="Zoom avant (+)" aria-label="Zoom avant" @click="zoom(0.5)">+</button>
      <button type="button" class="se-btn" @click="showAll">Tout</button>
      <button type="button" class="se-btn" @click="centerOn(timestamp)">Lecture</button>
      <span class="se-grow" />
      <span class="se-message" aria-live="polite">{{ message }}</span>
      <button type="button" class="se-btn" @click="emit('cancel')">Fermer</button>
      <button
        type="button"
        class="se-btn se-btn--primary"
        :disabled="disabled || !dirty || saving"
        @click="emit('save', sets)"
      >
        {{ saving ? 'Enregistrement…' : 'Enregistrer' }}
      </button>
    </header>

    <div
      ref="timelineRef"
      class="se-timeline"
      :class="{ 'se-timeline--dragging': dragging }"
      :style="{ cursor }"
      @pointerdown="onPointerDown"
      @pointermove="onPointerMove"
      @pointerup="onPointerUp"
      @pointercancel="onPointerUp"
      @wheel="onWheel"
    >
      <div class="se-ruler">
        <span
          v-for="t in ticks"
          :key="t.t"
          class="se-tick"
          :class="{ 'se-tick--day': t.day }"
          :style="{ left: `${t.x}px` }"
        >{{ t.label }}</span>
      </div>
      <div class="se-sets">
        <div
          v-for="s in visibleSets"
          :key="s.i"
          class="se-set"
          :class="{ 'se-set--selected': s.i === selected }"
          :style="{ left: `${s.x0}px`, width: `${Math.max(1, s.x1 - s.x0)}px`, '--se-set': s.a.color ?? theme.muted }"
          :data-index="s.i"
        >
          <span class="se-set-name">{{ s.a.name }}</span>
        </div>
      </div>
      <div v-for="lane in lanes" :key="lane.id" class="se-lane">
        <canvas :ref="(el) => setCanvas(lane.id, el)" class="se-canvas" />
        <span class="se-lane-label">{{ lane.label }}</span>
        <span v-if="laneStatus[lane.id]" class="se-lane-status">{{ laneStatus[lane.id] }}</span>
      </div>
      <!-- sets tinting the lanes, markers of the selected set, playhead -->
      <div class="se-overlay" aria-hidden="true">
        <div
          v-for="s in visibleSets"
          :key="s.i"
          class="se-band"
          :style="{ left: `${s.x0}px`, width: `${Math.max(1, s.x1 - s.x0)}px`, '--se-set': s.a.color ?? theme.muted }"
        />
        <template v-if="current">
          <div class="se-marker" :style="{ left: `${x(current.start)}px` }"><span>IN</span></div>
          <div class="se-marker se-marker--out" :style="{ left: `${x(current.end)}px` }"><span>OUT</span></div>
        </template>
        <div v-if="playheadX >= 0 && playheadX <= width" class="se-playhead" :style="{ left: `${playheadX}px` }" />
      </div>
    </div>

    <div class="se-overview" @pointerdown="onOverviewDown" @pointermove="overviewDrag && overviewAt($event)" @pointerup="overviewDrag = false">
      <canvas ref="overviewRef" class="se-canvas" />
      <span v-for="(a, i) in sets" :key="i" class="se-overview-set" :style="{ left: pct(a.start), width: pct(a.end - a.start), background: a.color ?? theme.muted }" />
      <span class="se-overview-view" :style="{ left: pct(view.start), width: pct(view.end - view.start) }" />
      <span class="se-overview-playhead" :style="{ left: pct(timestamp) }" />
    </div>

    <footer v-if="current && inspector" class="se-inspector">
      <label class="se-field se-field--name">
        <span>Nom</span>
        <input
          ref="nameRef"
          :value="current.name"
          type="text"
          :disabled="disabled"
          @focus="onNameFocus"
          @input="onNameInput"
          @change="onNameChange"
          @keydown.enter="($event.target as HTMLInputElement).blur()"
        />
      </label>
      <div class="se-field">
        <span>Couleur</span>
        <div class="se-swatches">
          <button
            v-for="c in palette"
            :key="c"
            type="button"
            class="se-swatch"
            :class="{ 'se-swatch--on': current.color?.toLowerCase() === c.toLowerCase() }"
            :style="{ background: c }"
            :aria-label="`Couleur ${c}`"
            :disabled="disabled"
            @click="patchSelected({ color: c })"
          />
          <input
            type="color"
            class="se-color"
            :value="current.color ?? '#ffffff'"
            :disabled="disabled"
            aria-label="Autre couleur"
            @change="patchSelected({ color: ($event.target as HTMLInputElement).value })"
          />
        </div>
      </div>
      <div v-for="edge in (['in', 'out'] as const)" :key="edge" class="se-field">
        <span>{{ edge === 'in' ? 'In' : 'Out' }} · {{ dayOf(edge === 'in' ? current.start : current.end) }}</span>
        <div class="se-row">
          <input
            :key="`${selected}-${edge}-${edge === 'in' ? current.start : current.end}`"
            class="se-time"
            :class="{ 'se-time--error': timeError === edge }"
            :value="clockOf(edge === 'in' ? current.start : current.end)"
            type="text"
            inputmode="numeric"
            :disabled="disabled"
            :aria-label="edge === 'in' ? 'Heure de début' : 'Heure de fin'"
            @change="onTimeChange(edge, $event)"
            @keydown.enter="($event.target as HTMLInputElement).blur()"
          />
          <button type="button" class="se-btn" :disabled="disabled" :title="`${edge === 'in' ? 'In' : 'Out'} à la position de lecture (${edge === 'in' ? 'I' : 'O'})`" @click="edge === 'in' ? markIn() : markOut()">← lecture</button>
          <button type="button" class="se-btn" title="Écouter depuis ce point" @click="emit('seek', edge === 'in' ? current.start : Math.max(0, current.end - 10))">▶</button>
        </div>
      </div>
      <div class="se-field">
        <span>Durée</span>
        <span class="se-duration">{{ formatElapsed(current.end - current.start) }}</span>
      </div>
      <span class="se-grow" />
      <button type="button" class="se-btn se-btn--danger" :disabled="disabled" @click="deleteSelected">Supprimer</button>
    </footer>
    <footer v-else-if="inspector" class="se-inspector se-hint">
      Glisser sur la bande des sets pour en créer un · glisser un set ou ses bords pour le placer · clic sur le spectre : écouter ·
      molette : zoom · I / O : in / out à la position de lecture · Alt : sans aimantation
    </footer>
  </div>
</template>

<style scoped>
.se {
  display: flex;
  flex-direction: column;
  width: 100%;
  background: var(--se-face);
  color: var(--se-ink);
  font-family: var(--se-font);
  user-select: none;
  outline: none;
}
.se-bar,
.se-inspector {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px;
  padding: 8px 12px;
  background: var(--se-surface);
}
.se-title {
  margin-right: 8px;
  font-size: 16px;
  font-weight: 700;
  letter-spacing: 0.2em;
  text-transform: uppercase;
}
.se-clock,
.se-span,
.se-duration {
  font-size: 14px;
  font-variant-numeric: tabular-nums;
  text-transform: capitalize;
}
.se-span {
  min-width: 70px;
  color: var(--se-muted);
  text-align: center;
}
.se-sep {
  width: 1px;
  height: 18px;
  margin: 0 4px;
  background: var(--se-line);
}
.se-grow {
  flex: 1;
}
.se-message {
  color: var(--se-muted);
  font-size: 13px;
}
.se-btn {
  min-width: 28px;
  height: 28px;
  padding: 0 9px;
  border: 1.5px solid var(--se-line);
  border-radius: 2px;
  background: var(--se-face);
  color: var(--se-ink);
  font: inherit;
  font-size: 13px;
  font-weight: 700;
  letter-spacing: 0.06em;
  cursor: pointer;
}
.se-btn:hover:not(:disabled),
.se-btn:focus-visible {
  border-color: var(--se-ink);
  outline: none;
}
.se-btn:disabled {
  opacity: 0.4;
  cursor: default;
}
.se-btn--on,
.se-btn--primary:not(:disabled) {
  background: var(--se-ink);
  border-color: var(--se-ink);
  color: var(--se-face);
}
.se-btn--danger:hover:not(:disabled) {
  border-color: #e4572e;
  color: #e4572e;
}
.se-play {
  display: grid;
  place-items: center;
  padding: 0;
}
.se-play svg {
  fill: currentColor;
}
/* timeline: ruler, set band, spectrum lanes; overlay on top */
.se-timeline {
  position: relative;
  overflow: hidden;
  touch-action: none;
  border-top: 1.5px solid var(--se-line);
}
.se-ruler {
  position: relative;
  height: var(--se-ruler-h);
  border-bottom: 1px solid var(--se-line);
}
.se-tick {
  position: absolute;
  top: 0;
  bottom: 0;
  padding: 5px 0 0 4px;
  border-left: 1px solid var(--se-line);
  color: var(--se-muted);
  font-size: 12px;
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
  pointer-events: none;
}
.se-tick--day {
  border-left: 1.5px solid var(--se-ink);
  color: var(--se-ink);
  font-weight: 700;
  letter-spacing: 0.08em;
  text-transform: uppercase;
}
.se-sets {
  position: relative;
  height: var(--se-sets-h);
  background: var(--se-surface);
}
.se-set {
  position: absolute;
  top: 5px;
  bottom: 5px;
  overflow: hidden;
  background: color-mix(in srgb, var(--se-set) 75%, var(--se-face));
  border-radius: 2px;
  color: var(--se-face);
  pointer-events: none;
}
.se-set--selected {
  background: var(--se-set);
  box-shadow: inset 0 0 0 2px var(--se-ink);
}
.se-set-name {
  display: block;
  padding: 6px 8px;
  overflow: hidden;
  font-size: 14px;
  font-weight: 700;
  white-space: nowrap;
  text-overflow: ellipsis;
}
.se-lane {
  position: relative;
  height: var(--se-lane-h);
  border-top: 1px solid var(--se-line);
}
.se-canvas {
  display: block;
  width: 100%;
  height: 100%;
}
.se-lane-label,
.se-lane-status {
  position: absolute;
  top: 5px;
  padding: 1px 6px;
  background: color-mix(in srgb, var(--se-face) 70%, transparent);
  font-size: 12px;
  pointer-events: none;
}
.se-lane-label {
  left: 6px;
  font-weight: 700;
  letter-spacing: 0.16em;
  text-transform: uppercase;
}
.se-lane-status {
  right: 6px;
  color: var(--se-muted);
}
.se-overlay {
  position: absolute;
  inset: 0;
  pointer-events: none;
}
.se-band {
  position: absolute;
  top: calc(var(--se-ruler-h) + var(--se-sets-h));
  bottom: 0;
  background: color-mix(in srgb, var(--se-set) 14%, transparent);
  border-left: 1px solid color-mix(in srgb, var(--se-set) 70%, transparent);
  border-right: 1px solid color-mix(in srgb, var(--se-set) 70%, transparent);
}
.se-marker {
  position: absolute;
  top: var(--se-ruler-h);
  bottom: 0;
  width: 2px;
  margin-left: -1px;
  background: var(--se-ink);
}
.se-marker span {
  position: absolute;
  top: -1px;
  left: 2px;
  padding: 1px 4px;
  background: var(--se-ink);
  color: var(--se-face);
  font-size: 10px;
  font-weight: 700;
  letter-spacing: 0.1em;
}
.se-marker--out span {
  left: auto;
  right: 2px;
}
.se-playhead {
  position: absolute;
  top: 0;
  bottom: 0;
  width: 0;
  border-left: 1.5px dashed var(--se-ink);
}
/* overview of the whole recording: click / drag to move the view */
.se-overview {
  position: relative;
  height: 30px;
  border-top: 1.5px solid var(--se-line);
  cursor: pointer;
  touch-action: none;
}
.se-overview-set {
  position: absolute;
  bottom: 0;
  height: 5px;
  pointer-events: none;
}
.se-overview-view {
  position: absolute;
  top: 0;
  bottom: 0;
  min-width: 2px;
  border: 1.5px solid var(--se-ink);
  background: color-mix(in srgb, var(--se-ink) 10%, transparent);
  pointer-events: none;
}
.se-overview-playhead {
  position: absolute;
  top: 0;
  bottom: 0;
  border-left: 1.5px dashed var(--se-ink);
  pointer-events: none;
}
/* inspector of the selected set */
.se-inspector {
  gap: 16px;
  min-height: 64px;
  border-top: 1.5px solid var(--se-line);
}
.se-field {
  display: flex;
  flex-direction: column;
  gap: 4px;
}
.se-field > span:first-child {
  color: var(--se-muted);
  font-size: 11px;
  font-weight: 700;
  letter-spacing: 0.16em;
  text-transform: uppercase;
}
.se-field input[type='text'] {
  height: 28px;
  padding: 0 8px;
  border: 1.5px solid var(--se-line);
  border-radius: 2px;
  background: var(--se-face);
  color: var(--se-ink);
  font: inherit;
  font-size: 15px;
  font-weight: 700;
}
.se-field input[type='text']:focus {
  border-color: var(--se-ink);
  outline: none;
}
.se-field--name input {
  width: 220px;
}
.se-row {
  display: flex;
  gap: 4px;
}
.se-time {
  width: 96px;
  font-variant-numeric: tabular-nums;
}
.se-time--error {
  border-color: #e4572e !important;
}
.se-swatches {
  display: flex;
  align-items: center;
  gap: 4px;
}
.se-swatch {
  width: 20px;
  height: 20px;
  padding: 0;
  border: 0;
  border-radius: 2px;
  cursor: pointer;
}
.se-swatch--on {
  outline: 2px solid var(--se-ink);
  outline-offset: 2px;
}
.se-color {
  width: 28px;
  height: 24px;
  padding: 0;
  border: 0;
  background: none;
  cursor: pointer;
}
.se-hint {
  color: var(--se-muted);
  font-size: 13px;
  line-height: 1.5;
}
.se--disabled .se-sets {
  opacity: 0.85;
}
</style>
