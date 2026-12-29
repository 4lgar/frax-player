<script setup lang="ts">
/**
 * ClockTransport — SVG clock dial used as the player's transport control.
 * See ./README.md for the full API (props, events, slots, exposed methods).
 */
import { computed, onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue'
import {
  applyHandRotation,
  artistAt,
  clampTimestamp,
  createClockConfig,
  dayLabel,
  easeInOutCubic,
  formatElapsed,
  formatTimestamp,
  lerpAngles,
  pointToAngle,
  timestampToAngles,
  timestampToParts,
  unwrapTowards,
  X_ANGLES,
} from './clockMath'
import { boundaryPoint, boundaryRadius, edgeAt, labelRotation, ringPath, tick } from './dialGeometry'
import { crescentPath, isDaytime, sparklePath, sunRaysPath, type DaylightRange } from './dayNight'
import { X_GLYPH_ARM, X_GLYPH_PATH, X_GLYPH_STROKE, xGlyphTransform } from './xGlyph'
import { FRAX_THEME } from '@/theme'
import Tracklist from '../Tracklist/Tracklist.vue'
import ClockReadout from './ClockReadout.vue'
import { DEFAULT_COLORS, type Artist, type ClockColors, type DateInput, type HandAngles, type HandName } from './types'

export interface ClockTransportProps {
  /** Current timestamp, in seconds since `startDate` (v-model). */
  modelValue?: number
  /** Datetime of timestamp 0. */
  startDate: DateInput
  /** Max datetime. Sets the upper bound and the number of days on the day ring. */
  endDate: DateInput
  /** Sets displayed on the day ring and in the tracklist. */
  artists?: Artist[]
  /** Dial size in px. The tracklist replaces the dial in the same footprint. */
  size?: number
  /** Plays the "X" intro on mount. */
  intro?: boolean
  /** Intro total duration in ms. */
  introDuration?: number
  /** Duration of the eased hand animation when seeking to an artist, in ms. */
  seekDuration?: number
  /** Hours per revolution of the hour hand. */
  hourCycle?: 12 | 24
  /** Minutes east of UTC used to show wall time. `null` = browser offset at startDate. */
  utcOffsetMinutes?: number | null
  /** Locale for dates and day labels. */
  locale?: string
  /** CSS font-family. FRAX uses Josefin Slab (bold); the host page loads the font. */
  fontFamily?: string
  /** Partial color overrides, merged with DEFAULT_COLORS. */
  colors?: Partial<ClockColors>
  /** [sunrise, sunset] wall-clock hours for the sun/moon shown on the day hand. */
  daylight?: DaylightRange
  /** Tracklist open state (v-model:tracklistOpen), toggled by the crown. When open, it replaces the dial. */
  tracklistOpen?: boolean
  /** Closes the tracklist when an artist is selected, so the hands animation is visible. */
  closeOnSelect?: boolean
  /** Drawer open state (v-model:drawerOpen), toggled by the pusher at 2 o'clock. */
  drawerOpen?: boolean
  /** Shows the pusher (at 2 o'clock) that toggles the drawer. */
  drawerPusher?: boolean
  /** Play state (v-model:playing), toggled by the pusher at 4 o'clock and the space bar. The parent plays the audio. */
  playing?: boolean
  /** Shows the pusher (at 4 o'clock) that toggles `playing`. */
  playPusher?: boolean
  /** Engraves the play state (▶ / ❚❚) under the brand on the dial. */
  playIndicator?: boolean
  /** Panel open state (v-model:panelOpen): the `panel` slot replaces the dial, like the tracklist. */
  panelOpen?: boolean
  /** Shows the pusher (at 4 o'clock) that toggles the panel. Takes the place of the play pusher. */
  panelPusher?: boolean
  /** Accessible label of the panel pusher (when the panel is closed). */
  panelLabel?: string
  /** Note panel open state (v-model:noteOpen): the `note` slot replaces the dial, like the panel. */
  noteOpen?: boolean
  /** Shows the pusher on the left side (at 8 o'clock) that toggles the note panel. */
  notePusher?: boolean
  /** Accessible label of the note pusher (when the note panel is closed). */
  noteLabel?: string
  /** Timestamps marked by a thin tick (1px) across the day ring, e.g. comments. */
  marks?: number[]
  /** Color of the marks. */
  markColor?: string
  /** Shows the top drawer (`top` slot), sliding up from behind the top edge of the case. */
  topDrawerOpen?: boolean
  /** Disables drag, keyboard, play and tracklist selection. */
  disabled?: boolean
}

const props = withDefaults(defineProps<ClockTransportProps>(), {
  modelValue: 0,
  artists: () => [],
  size: 360,
  intro: true,
  introDuration: 3600,
  seekDuration: 1200,
  hourCycle: 12,
  utcOffsetMinutes: null,
  locale: 'fr-CH',
  fontFamily: FRAX_THEME.fontFamily,
  colors: () => ({}),
  daylight: () => [6, 21],
  tracklistOpen: false,
  closeOnSelect: true,
  drawerOpen: true,
  drawerPusher: true,
  playing: false,
  playPusher: true,
  playIndicator: true,
  panelOpen: false,
  panelPusher: false,
  panelLabel: 'Ouvrir le panneau',
  noteOpen: false,
  notePusher: false,
  noteLabel: 'Ouvrir les notes',
  marks: () => [],
  markColor: '#ffffff',
  topDrawerOpen: false,
  disabled: false,
})

const emit = defineEmits<{
  /** Continuous while dragging, and once at the end of a seek animation. */
  'update:modelValue': [timestamp: number]
  /** Final timestamp: on drag release, keyboard step or artist selection (after the animation). */
  seek: [timestamp: number]
  'drag-start': [hand: HandName]
  'drag-end': [hand: HandName, timestamp: number]
  'artist-select': [artist: Artist]
  'update:tracklistOpen': [open: boolean]
  'update:drawerOpen': [open: boolean]
  'update:playing': [playing: boolean]
  'update:panelOpen': [open: boolean]
  'update:noteOpen': [open: boolean]
  'intro-end': []
}>()

/** Scope of the `tracklist` slot: what a Tracklist (or anything else) needs to drive the clock. */
export interface TracklistSlotScope {
  artists: Artist[]
  timestamp: number
  currentArtist: Artist | undefined
  startDate: DateInput
  utcOffsetMinutes: number | null
  locale: string
  disabled: boolean
  /** Seeks to the artist (eased hands), closing the tracklist if `closeOnSelect`. */
  select: (artist: Artist) => void
  /** Highlights the artist's segment on the day ring (`null` to clear). */
  highlight: (artist: Artist | null) => void
  /** Closes the tracklist (pushes the crown back). */
  close: () => void
  /** Props + listeners for a Tracklist: `<Tracklist v-bind="scope.bind" />`. */
  bind: {
    artists: Artist[]
    timestamp: number
    startDate: DateInput
    utcOffsetMinutes: number
    locale: string
    fontFamily: string
    colors: { face: string; surface: string; ink: string; muted: string }
    disabled: boolean
    onSelect: (artist: Artist) => void
    onHighlight: (artist: Artist | null) => void
  }
}
/** Scope of the `drawer` slot. Bind it to ClockReadout to keep the default readout. */
export interface DrawerSlotScope {
  timestamp: number
  label: string
  elapsed: string
  total: string
  artist: Artist | undefined
  playing: boolean
}

defineSlots<{
  /** Content shown inside the dial when the crown is pulled. Default: Tracklist. */
  tracklist?(scope: TracklistSlotScope): unknown
  /** Content of the drawer under the case. Default: ClockReadout. */
  drawer?(scope: DrawerSlotScope): unknown
  /** Content shown inside the dial when the pusher at 4 o'clock is pressed (`panelPusher`). */
  panel?(scope: { close: () => void }): unknown
  /** Content shown inside the dial when the pusher at 8 o'clock is pressed (`notePusher`). */
  note?(scope: { close: () => void; timestamp: number; label: string; seek: (timestamp: number) => void }): unknown
  /** Content of the top drawer (`topDrawerOpen`). */
  top?(): unknown
}>()

// ---------------------------------------------------------------- config
const cfg = computed(() =>
  createClockConfig({
    startDate: props.startDate,
    endDate: props.endDate,
    utcOffsetMinutes: props.utcOffsetMinutes,
    hourCycle: props.hourCycle,
  }),
)
const palette = computed<ClockColors>(() => ({ ...DEFAULT_COLORS, ...props.colors }))
const cssVars = computed(() => ({
  '--ct-face': palette.value.face,
  '--ct-ring': palette.value.ring,
  '--ct-ink': palette.value.ink,
  '--ct-muted': palette.value.muted,
  '--ct-accent': palette.value.accent,
  '--ct-artist': palette.value.artist,
  '--ct-size': `${props.size}px`,
  '--ct-font': props.fontFamily,
  '--ct-radius': `${(props.size * 10) / 400}px`,
}))

// ---------------------------------------------------------------- displayed state
/** Local value while dragging, so the dial follows even without v-model. */
const dragValue = ref<number | null>(null)
/** Target of a running seek animation (shown in the readout). */
const seekTarget = ref<number | null>(null)
/** Angle override while an animation runs. */
const animAngles = ref<HandAngles | null>(null)
/** Intro effects. At rest: glyph hidden, dial and hands fully shown, xMorph 0. */
const fx = reactive({ glyphDraw: 0, glyphFill: 0, glyphOpacity: 0, dialOpacity: 1, handsOpacity: 1, xMorph: 0 })

const timestamp = computed(() => clampTimestamp(dragValue.value ?? seekTarget.value ?? props.modelValue, cfg.value))
const restAngles = computed(() => timestampToAngles(dragValue.value ?? props.modelValue, cfg.value))
const angles = computed(() => animAngles.value ?? restAngles.value)

const label = computed(() => formatTimestamp(timestamp.value, cfg.value, props.locale))
const elapsed = computed(() => formatElapsed(timestamp.value))
const total = computed(() => formatElapsed(cfg.value.duration))
const sortedArtists = computed(() => [...props.artists].sort((a, b) => a.start - b.start))
const currentArtist = computed(() => artistAt(sortedArtists.value, timestamp.value))
const daytime = computed(() => isDaytime(timestamp.value, cfg.value, props.daylight))
const SUN_RAYS = sunRaysPath()
const MOON = crescentPath()
const MOON_STAR = sparklePath(3.4, -3.6)
const currentDay = computed(() => timestampToParts(timestamp.value, cfg.value).dayIndex)

// ---------------------------------------------------------------- geometry (viewBox -200..200)
const R = 196
const RING_IN = 166
const RING_MID = (R + RING_IN) / 2
/** Glyph scale: the X is ~250 units tall on the 400-unit dial. */
const X_SCALE = 0.36
const X_LENGTH = X_GLYPH_ARM * X_SCALE
const X_WIDTH = X_GLYPH_STROKE * X_SCALE
const glyphTransform = xGlyphTransform(X_SCALE)

const HANDS: { name: HandName; length: number; tail: number; width: number }[] = [
  { name: 'day', length: RING_MID, tail: 0, width: 2 },
  { name: 'hour', length: 92, tail: 16, width: 11 },
  { name: 'minute', length: 138, tail: 20, width: 6 },
  { name: 'second', length: 152, tail: 34, width: 1.5 },
]
const handColor = (h: HandName) => palette.value[`${h}Hand` as const]
const mix = (a: number, b: number) => a + (b - a) * fx.xMorph
/** The day hand reaches the middle of the day ring, wherever the outline is. */
const handLength = (h: (typeof HANDS)[number]) =>
  mix(h.name === 'day' ? boundaryRadius(RING_MID, angles.value.day) : h.length, X_LENGTH)

const dayAngle = (ts: number) => timestampToAngles(ts, cfg.value).day
const dayStep = computed(() => 360 / cfg.value.dayCount)

/** Label right after the sector start, reading clockwise along the edge (sector middles can fall in the corners). */
const daySectors = computed(() =>
  Array.from({ length: cfg.value.dayCount }, (_, i) => {
    const a = i * dayStep.value
    const sep = [boundaryPoint(RING_IN, a), boundaryPoint(R, a)] as const
    const at = a + Math.min(5, dayStep.value / 8)
    const p = boundaryPoint(RING_MID, at)
    const anchor = edgeAt(at) === 'bottom' ? 'end' : 'start'
    return { i, label: dayLabel(i, cfg.value, props.locale), x: p.x, y: p.y, rotate: labelRotation(at), anchor, sep }
  }),
)
/** Parts of the day ring outside the recording. */
const offAir = computed(() => {
  const a0 = dayAngle(0)
  const a1 = dayAngle(cfg.value.duration)
  return [a0 > 0.01 ? ringPath(RING_MID, 0, a0) : null, a1 < 359.99 ? ringPath(RING_MID, a1, 360) : null].filter(
    (p): p is string => p !== null,
  )
})
const artistArcs = computed(() =>
  sortedArtists.value.map((a) => ({
    artist: a,
    d: ringPath(RING_IN + 5, dayAngle(a.start) + 0.2, dayAngle(Math.min(a.end, cfg.value.duration)) - 0.2),
  })),
)
/** Marks across the day ring (outside the recording: not drawn). */
const markLines = computed(() =>
  props.marks
    .filter((ts) => ts >= 0 && ts <= cfg.value.duration)
    .map((ts) => {
      const a = dayAngle(ts)
      const p1 = boundaryPoint(RING_IN, a)
      const p2 = boundaryPoint(R, a)
      return { x1: p1.x, y1: p1.y, x2: p2.x, y2: p2.y }
    }),
)
const ticks = computed(() =>
  Array.from({ length: 60 }, (_, i) => ({ ...tick(160, i % 5 === 0 ? 14 : 6, i * 6), major: i % 5 === 0 })),
)
const numerals = computed(() =>
  Array.from({ length: props.hourCycle }, (_, i) => {
    const n = i === 0 ? props.hourCycle : i
    const r = props.hourCycle === 24 ? 133 : 128
    const p = boundaryPoint(r, (i / props.hourCycle) * 360)
    return { n: props.hourCycle === 24 && n === 24 ? 0 : n, x: p.x, y: p.y }
  }),
)

// ---------------------------------------------------------------- animation helpers
let rafId = 0
function resetFx() {
  Object.assign(fx, { glyphDraw: 0, glyphFill: 0, glyphOpacity: 0, dialOpacity: 1, handsOpacity: 1, xMorph: 0 })
}
function cancelAnimation() {
  cancelAnimationFrame(rafId)
  rafId = 0
  animAngles.value = null
  seekTarget.value = null
  resetFx()
}
function tween(duration: number, onFrame: (t: number) => void, onDone: () => void) {
  cancelAnimationFrame(rafId)
  const t0 = performance.now()
  const step = (now: number) => {
    const t = duration <= 0 ? 1 : Math.min(1, (now - t0) / duration)
    onFrame(t)
    if (t < 1) rafId = requestAnimationFrame(step)
    else {
      rafId = 0
      onDone()
    }
  }
  rafId = requestAnimationFrame(step)
}
const clamp01 = (x: number) => Math.min(1, Math.max(0, x))

/** Animates the hands (eased) to `target`, then emits update:modelValue + seek. */
function seekTo(target: number) {
  const to = clampTimestamp(target, cfg.value)
  const from = angles.value
  const dest = timestampToAngles(to, cfg.value)
  const end = unwrapTowards(from, dest, to >= timestamp.value ? 1 : -1, { linearDay: true })
  dragValue.value = null
  seekTarget.value = to
  tween(
    props.seekDuration,
    (t) => (animAngles.value = lerpAngles(from, end, easeInOutCubic(t))),
    () => {
      emit('update:modelValue', to)
      emit('seek', to)
      animAngles.value = null
      seekTarget.value = null
    },
  )
}

/**
 * Intro: the Josefin Slab "X" is traced, filled, then splits into the four hands
 * (same angles and thickness) which spin to the current position while the dial appears.
 */
function playIntro() {
  cancelAnimation()
  const DRAW = 0.28 // outline traced
  const FILL = 0.4 // glyph filled
  const SWAP = 0.5 // hands appear on the strokes, serifs fade out
  const SPIN = 0.6 // hands spin to the current time, dial appears
  animAngles.value = { ...X_ANGLES }
  Object.assign(fx, { glyphDraw: 0, glyphFill: 0, glyphOpacity: 1, dialOpacity: 0, handsOpacity: 0, xMorph: 1 })
  tween(
    props.introDuration,
    (t) => {
      fx.glyphDraw = easeInOutCubic(t / DRAW)
      fx.glyphFill = easeInOutCubic((t - DRAW) / (FILL - DRAW))
      const swap = easeInOutCubic((t - SWAP) / (SPIN - SWAP))
      fx.handsOpacity = swap
      fx.glyphOpacity = 1 - swap
      if (t < SPIN) return
      const k = easeInOutCubic((t - SPIN) / (1 - SPIN))
      fx.dialOpacity = clamp01((k - 0.1) / 0.6)
      fx.xMorph = 1 - k
      // Target recomputed each frame so the intro lands correctly while playing.
      animAngles.value = lerpAngles(X_ANGLES, unwrapTowards(X_ANGLES, restAngles.value, 1), k)
    },
    () => {
      cancelAnimation()
      emit('intro-end')
    },
  )
}

onMounted(() => {
  if (props.intro) playIntro()
})
onBeforeUnmount(() => cancelAnimationFrame(rafId))

// ---------------------------------------------------------------- drag
const svgRef = ref<SVGSVGElement | null>(null)
const dragging = ref<HandName | null>(null)
let lastAngle = 0
let accum = 0

function pointerAngle(e: PointerEvent): number {
  const rect = svgRef.value!.getBoundingClientRect()
  return pointToAngle(e.clientX, e.clientY, rect.left + rect.width / 2, rect.top + rect.height / 2)
}

function onHandDown(hand: HandName, e: PointerEvent) {
  if (props.disabled || e.button > 0) return
  e.preventDefault()
  cancelAnimation()
  ;(e.currentTarget as Element).setPointerCapture(e.pointerId)
  dragging.value = hand
  lastAngle = pointerAngle(e)
  accum = clampTimestamp(props.modelValue, cfg.value)
  dragValue.value = accum
  emit('drag-start', hand)
}

function onHandMove(e: PointerEvent) {
  if (!dragging.value) return
  const a = pointerAngle(e)
  accum = applyHandRotation(accum, dragging.value, lastAngle, a, cfg.value)
  lastAngle = a
  const rounded = Math.round(accum)
  if (rounded !== dragValue.value) {
    dragValue.value = rounded
    emit('update:modelValue', rounded)
  }
}

function onHandUp() {
  if (!dragging.value) return
  const hand = dragging.value
  const final = Math.round(accum)
  dragging.value = null
  dragValue.value = null
  emit('update:modelValue', final)
  emit('seek', final)
  emit('drag-end', hand, final)
}

// ---------------------------------------------------------------- keyboard
function onKey(e: KeyboardEvent) {
  if (props.disabled) return
  const steps: Record<string, number> = {
    ArrowRight: 60,
    ArrowLeft: -60,
    ArrowUp: 3600,
    ArrowDown: -3600,
    PageUp: 86400,
    PageDown: -86400,
  }
  let next: number
  if (e.key === ' ') {
    e.preventDefault()
    togglePlaying()
    return
  }
  if (e.key in steps) next = props.modelValue + steps[e.key]! * (e.shiftKey ? 10 : 1)
  else if (e.key === 'Home') next = 0
  else if (e.key === 'End') next = cfg.value.duration
  else return
  e.preventDefault()
  cancelAnimation()
  const ts = clampTimestamp(next, cfg.value)
  emit('update:modelValue', ts)
  emit('seek', ts)
}

// ---------------------------------------------------------------- tracklist (crown)
const open = ref(props.tracklistOpen)
watch(
  () => props.tracklistOpen,
  (v) => (open.value = v),
)
function setOpen(v: boolean) {
  if (open.value === v) return
  open.value = v
  emit('update:tracklistOpen', v)
  if (v) setPanel(false) // same footprint: one at a time
  if (v) setNote(false)
}

// ---------------------------------------------------------------- panel (pusher at 4 o'clock)
const panel = ref(props.panelOpen)
watch(
  () => props.panelOpen,
  (v) => (panel.value = v),
)
function setPanel(v: boolean) {
  if (panel.value === v) return
  panel.value = v
  emit('update:panelOpen', v)
  if (v) setOpen(false)
  if (v) setNote(false)
}

// ---------------------------------------------------------------- note panel (pusher at 8 o'clock)
const note = ref(props.noteOpen)
watch(
  () => props.noteOpen,
  (v) => (note.value = v),
)
function setNote(v: boolean) {
  if (note.value === v) return
  note.value = v
  emit('update:noteOpen', v)
  if (v) setOpen(false)
  if (v) setPanel(false)
}

// ---------------------------------------------------------------- drawer (pusher at 2 o'clock)
const drawerVisible = ref(props.drawerOpen)
watch(
  () => props.drawerOpen,
  (v) => (drawerVisible.value = v),
)
function toggleDrawer() {
  drawerVisible.value = !drawerVisible.value
  emit('update:drawerOpen', drawerVisible.value)
}

// ---------------------------------------------------------------- play (pusher at 4 o'clock)
const running = ref(props.playing)
watch(
  () => props.playing,
  (v) => (running.value = v),
)
function togglePlaying() {
  if (props.disabled) return
  running.value = !running.value
  emit('update:playing', running.value)
}

/** Artist hovered/focused in the tracklist: its segment is highlighted on the day ring. */
const hoveredArtist = ref<Artist | null>(null)
watch(open, (v) => !v && (hoveredArtist.value = null))
function selectArtist(a: Artist) {
  if (props.disabled) return
  emit('artist-select', a)
  if (props.closeOnSelect) setOpen(false)
  seekTo(a.start)
}
const highlightArtist = (a: Artist | null) => (hoveredArtist.value = a)
const tracklistScope = computed<TracklistSlotScope>(() => {
  const data = {
    artists: sortedArtists.value,
    timestamp: timestamp.value,
    startDate: props.startDate,
    utcOffsetMinutes: cfg.value.offsetSeconds / 60,
    locale: props.locale,
    disabled: props.disabled,
  }
  return {
    ...data,
    currentArtist: currentArtist.value,
    select: selectArtist,
    highlight: highlightArtist,
    close: () => setOpen(false),
    bind: {
      ...data,
      fontFamily: props.fontFamily,
      colors: { face: palette.value.face, surface: palette.value.ring, ink: palette.value.ink, muted: palette.value.muted },
      onSelect: selectArtist,
      onHighlight: highlightArtist,
    },
  }
})
const drawerScope = computed<DrawerSlotScope>(() => ({
  timestamp: timestamp.value,
  label: label.value,
  elapsed: elapsed.value,
  total: total.value,
  artist: currentArtist.value,
  playing: running.value,
}))

defineExpose({ playIntro, seekTo, togglePlaying })
</script>

<template>
  <div class="ct" :class="{ 'ct--open': open, 'ct--disabled': disabled }" :style="cssVars">
    <div class="ct-stage">
      <svg
        ref="svgRef"
        class="ct-svg"
        :width="size"
        :height="size"
        viewBox="-200 -200 400 400"
        role="slider"
        tabindex="0"
        :aria-valuemin="0"
        :aria-valuemax="cfg.duration"
        :aria-valuenow="timestamp"
        :aria-valuetext="label"
        aria-label="Position de lecture"
        @keydown="onKey"
      >
        <!-- background: always drawn, the intro glyph sits on it -->
        <rect x="-200" y="-200" width="400" height="400" rx="10" :fill="palette.face" />

        <g class="ct-dialface" :opacity="fx.dialOpacity">
          <!-- day ring -->
          <!-- the ring runs to the case edge so the crown and pusher attach to it -->
          <rect x="-200" y="-200" width="400" height="400" rx="10" :fill="palette.ring" />
          <rect :x="-RING_IN" :y="-RING_IN" :width="2 * RING_IN" :height="2 * RING_IN" rx="2" :fill="palette.face" />
          <path v-for="(d, i) in offAir" :key="i" :d="d" class="ct-offair" :stroke-width="R - RING_IN" fill="none" />
          <g v-for="s in daySectors" :key="s.i">
            <line :x1="s.sep[0].x" :y1="s.sep[0].y" :x2="s.sep[1].x" :y2="s.sep[1].y" :stroke="palette.face" stroke-width="2" />
            <text
              :x="s.x"
              :y="s.y"
              class="ct-daylabel"
              :text-anchor="s.anchor"
              :class="{ 'ct-daylabel--active': currentDay === s.i }"
              :transform="`rotate(${s.rotate} ${s.x} ${s.y})`"
            >
              {{ s.label }}
            </text>
          </g>
          <!-- marks (comments…): 1px whatever the size, under the set arcs -->
          <g class="ct-marks" :stroke="markColor">
            <line
              v-for="(m, i) in markLines"
              :key="i"
              :x1="m.x1"
              :y1="m.y1"
              :x2="m.x2"
              :y2="m.y2"
              stroke-width="1"
              vector-effect="non-scaling-stroke"
            />
          </g>

          <path
            v-for="arc in artistArcs"
            :key="arc.artist.name + arc.artist.start"
            :d="arc.d"
            class="ct-artist-arc"
            :class="{
              'ct-artist-arc--colored': !!arc.artist.color,
              'ct-artist-arc--active': arc.artist === currentArtist,
              'ct-artist-arc--hover': arc.artist === hoveredArtist,
            }"
            :style="arc.artist.color ? { stroke: arc.artist.color } : undefined"
            fill="none"
          >
            <title>{{ arc.artist.name }}</title>
          </path>

          <!-- face -->
          <line
            v-for="(t, i) in ticks"
            :key="i"
            :x1="t.x1"
            :y1="t.y1"
            :x2="t.x2"
            :y2="t.y2"
            :stroke="t.major ? palette.ink : palette.muted"
            :stroke-width="t.major ? 3 : 1"
          />
          <text
            v-for="n in numerals"
            :key="n.n"
            :x="n.x"
            :y="n.y"
            class="ct-numeral"
            :class="{ 'ct-numeral--small': hourCycle === 24 }"
          >
            {{ n.n }}
          </text>
          <text y="62" class="ct-brand">FRAX</text>
          <!-- engraved play state, read like a watch's run indicator -->
          <g v-if="playIndicator" class="ct-playmark" :data-state="running ? 'playing' : 'paused'" transform="translate(0 86)" :fill="palette.muted">
            <path v-if="running" d="M-5 -6h3.5v12h-3.5zM1.5 -6h3.5v12h-3.5z" />
            <path v-else d="M-4 -6.5L6 0L-4 6.5z" />
          </g>
        </g>

        <!-- intro glyph: Josefin Slab Bold "X", traced then filled -->
        <path
          v-if="fx.glyphOpacity > 0"
          class="ct-glyph"
          :d="X_GLYPH_PATH"
          :transform="glyphTransform"
          pathLength="1"
          :stroke="palette.ink"
          :stroke-width="4 / X_SCALE"
          :stroke-dasharray="1"
          :stroke-dashoffset="1 - fx.glyphDraw"
          :fill="palette.ink"
          :fill-opacity="fx.glyphFill"
          :opacity="fx.glyphOpacity"
        />

        <!-- hands: day, hour, minute, second (bottom to top) -->
        <g :opacity="fx.handsOpacity">
          <g
            v-for="h in HANDS"
            :key="h.name"
            class="ct-hand"
            :class="[`ct-hand--${h.name}`, { 'ct-hand--dragging': dragging === h.name }]"
            :transform="`rotate(${angles[h.name]})`"
          >
            <line
              :y1="h.tail * (1 - fx.xMorph)"
              :y2="-handLength(h)"
              :stroke="handColor(h.name)"
              :stroke-width="mix(h.width, X_WIDTH)"
            />
            <!-- day hand: diamond riding the day ring, with an upright sun / moon -->
            <g
              v-if="h.name === 'day'"
              class="ct-daytip"
              :transform="`translate(0 ${-handLength(h)})`"
              :opacity="1 - fx.xMorph"
            >
              <rect x="-11" y="-11" width="22" height="22" transform="rotate(45)" :fill="palette.face" :stroke="handColor('day')" stroke-width="2" />
              <g :transform="`rotate(${-angles.day})`" :fill="handColor('day')">
                <g class="ct-sun" :class="{ 'ct-icon--off': !daytime }" data-icon="sun">
                  <path :d="SUN_RAYS" />
                  <circle r="3.3" :fill="palette.face" />
                  <circle r="1.7" />
                </g>
                <g class="ct-moon" :class="{ 'ct-icon--off': daytime }" data-icon="moon">
                  <path :d="MOON" transform="rotate(-25) translate(-0.6 0.4)" />
                  <path :d="MOON_STAR" />
                </g>
              </g>
            </g>
            <circle
              v-if="h.name === 'second'"
              :cy="-handLength(h) + 36"
              r="5"
              :fill="palette.face"
              :stroke="handColor('second')"
              stroke-width="1.5"
              :opacity="1 - fx.xMorph"
            />
            <line
              class="ct-hit"
              :data-hand="h.name"
              :y1="h.tail"
              :y2="-handLength(h) - (h.name === 'day' ? 9 : 4)"
              stroke="transparent"
              stroke-width="22"
              stroke-linecap="round"
              @pointerdown="onHandDown(h.name, $event)"
              @pointermove="onHandMove"
              @pointerup="onHandUp"
              @pointercancel="onHandUp"
            />
          </g>
          <rect x="-7" y="-7" width="14" height="14" :fill="palette.ink" :opacity="1 - fx.xMorph" />
          <rect x="-2.5" y="-2.5" width="5" height="5" :fill="palette.face" :opacity="1 - fx.xMorph" />
        </g>
      </svg>

      <Transition name="ct-swap">
        <div v-if="open" class="ct-tracklist">
          <slot name="tracklist" v-bind="tracklistScope">
            <Tracklist v-bind="tracklistScope.bind" />
          </slot>
        </div>
      </Transition>
      <Transition name="ct-swap">
        <div v-if="panel && panelPusher" class="ct-tracklist ct-panel">
          <slot name="panel" :close="() => setPanel(false)" />
        </div>
      </Transition>
      <Transition name="ct-swap">
        <div v-if="note && notePusher" class="ct-tracklist ct-panel">
          <slot name="note" :close="() => setNote(false)" :timestamp="timestamp" :label="label" :seek="seekTo" />
        </div>
      </Transition>

      <!-- watch crown (3 o'clock): pulled out while the line-up is shown. Deliberately unlabeled visually. -->
      <button
        type="button"
        class="ct-crown"
        :class="{ 'ct-crown--pulled': open }"
        :aria-expanded="open"
        :aria-label="open ? 'Revenir au cadran' : 'Ouvrir la line-up'"
        :style="{ opacity: fx.dialOpacity }"
        @click="setOpen(!open)"
      >
        <span class="ct-crown-stem" />
        <span class="ct-crown-head" />
      </button>
      <!-- pusher (2 o'clock): pressed in while the drawer is in -->
      <button
        v-if="drawerPusher"
        type="button"
        class="ct-pusher"
        :class="{ 'ct-pusher--in': !drawerVisible }"
        :aria-pressed="!drawerVisible"
        :aria-label="drawerVisible ? 'Rentrer le tiroir' : 'Sortir le tiroir'"
        :style="{ opacity: fx.dialOpacity }"
        @click="toggleDrawer"
      >
        <span class="ct-pusher-stem" />
        <span class="ct-pusher-head" />
      </button>
      <!-- note pusher (8 o'clock), on the left side: pressed in while the note panel is shown -->
      <button
        v-if="notePusher"
        type="button"
        class="ct-pusher ct-pusher--note"
        :class="{ 'ct-pusher--in': note }"
        :aria-expanded="note"
        :aria-label="note ? 'Revenir au cadran' : noteLabel"
        :style="{ opacity: fx.dialOpacity }"
        @click="setNote(!note)"
      >
        <span class="ct-pusher-head" />
        <span class="ct-pusher-stem" />
      </button>
      <!-- panel pusher (4 o'clock), in place of the start/stop one: pressed in while the panel is shown -->
      <button
        v-if="panelPusher"
        type="button"
        class="ct-pusher ct-pusher--panel"
        :class="{ 'ct-pusher--in': panel }"
        :aria-expanded="panel"
        :aria-label="panel ? 'Revenir au cadran' : panelLabel"
        :style="{ opacity: fx.dialOpacity }"
        @click="setPanel(!panel)"
      >
        <span class="ct-pusher-stem" />
        <span class="ct-pusher-head" />
      </button>
      <!-- start/stop pusher (4 o'clock), as on a chronograph: pressed in while playing -->
      <button
        v-else-if="playPusher"
        type="button"
        class="ct-pusher ct-pusher--play"
        :class="{ 'ct-pusher--in': running }"
        :aria-pressed="running"
        :aria-label="running ? 'Pause' : 'Lecture'"
        :disabled="disabled"
        :style="{ opacity: fx.dialOpacity }"
        @click="togglePlaying"
      >
        <span class="ct-pusher-stem" />
        <span class="ct-pusher-head" />
      </button>
    </div>

    <!-- top drawer: slides up from behind the top edge of the case, over what is above (no layout shift) -->
    <div
      v-if="$slots.top"
      class="ct-topdrawer"
      :class="{ 'ct-topdrawer--open': topDrawerOpen }"
      :aria-hidden="!topDrawerOpen"
      :inert="!topDrawerOpen"
    >
      <div class="ct-topdrawer-body">
        <slot name="top" />
      </div>
    </div>

    <!-- drawer: slides out from under the case, toggled by the pusher at 2 o'clock -->
    <div
      class="ct-drawer"
      :class="{ 'ct-drawer--open': drawerVisible }"
      :aria-hidden="!drawerVisible"
      :inert="!drawerVisible"
      :style="{ opacity: fx.dialOpacity }"
    >
      <div class="ct-drawer-clip">
        <div class="ct-drawer-body">
          <slot name="drawer" v-bind="drawerScope">
            <ClockReadout v-bind="drawerScope" />
          </slot>
        </div>
      </div>
    </div>
  </div>
</template>

<style scoped>
.ct {
  position: relative;
  display: inline-flex;
  flex-direction: column;
  width: var(--ct-size);
  color: var(--ct-ink);
  font-family: var(--ct-font);
  user-select: none;
}
.ct-stage {
  position: relative;
  z-index: 1; /* the drawer slides from behind the case */
  width: var(--ct-size);
  height: var(--ct-size);
}
.ct-svg {
  display: block;
  touch-action: none;
  border-radius: var(--ct-radius);
  outline-offset: 4px;
  transition:
    opacity 0.25s,
    transform 0.25s;
}
.ct-svg:focus-visible {
  outline: 2px solid var(--ct-ink);
}
.ct-svg text {
  font-family: var(--ct-font);
}
.ct-offair {
  stroke: var(--ct-face);
  stroke-dasharray: 1.5 3;
  opacity: 0.9;
}
.ct-daylabel {
  fill: var(--ct-muted);
  font-size: 14px;
  font-weight: 700;
  letter-spacing: 0.18em;
  text-transform: uppercase;
  dominant-baseline: central;
  pointer-events: none;
}
.ct-daylabel--active {
  fill: var(--ct-ink);
}
.ct-artist-arc {
  stroke: var(--ct-artist);
  stroke-width: 4;
}
.ct-artist-arc--active {
  stroke: var(--ct-accent);
}
/* a set with a color paints its stretch of the band; the current one is wider */
.ct-artist-arc--colored {
  stroke-width: 6;
  opacity: 0.75;
}
.ct-artist-arc--colored.ct-artist-arc--active {
  stroke-width: 10;
  opacity: 1;
}
.ct-artist-arc--hover {
  stroke: var(--ct-ink) !important;
  stroke-width: 8;
  opacity: 1;
}
.ct-numeral {
  fill: var(--ct-ink);
  font-size: 26px;
  font-weight: 700;
  text-anchor: middle;
  dominant-baseline: central;
  pointer-events: none;
}
.ct-numeral--small {
  font-size: 15px;
}
.ct-brand {
  fill: var(--ct-muted);
  font-size: 16px;
  font-weight: 700;
  letter-spacing: 0.45em;
  text-anchor: middle;
  pointer-events: none;
}
.ct-sun,
.ct-moon {
  transition:
    opacity 0.4s,
    transform 0.4s;
}
.ct-icon--off {
  opacity: 0;
  transform: scale(0.4);
}
.ct-glyph {
  pointer-events: none;
}
.ct-hit {
  cursor: grab;
  touch-action: none;
}
.ct--disabled .ct-hit {
  cursor: default;
}
.ct-hand--dragging .ct-hit {
  cursor: grabbing;
}
.ct-hand--dragging line:not(.ct-hit) {
  filter: drop-shadow(0 0 5px var(--ct-ink));
}
.ct-crown,
.ct-pusher {
  position: absolute;
  display: flex;
  align-items: center;
  padding: 0;
  border: 0;
  background: transparent;
  cursor: pointer;
  z-index: 2;
  transition:
    transform 0.18s cubic-bezier(0.3, 1.6, 0.5, 1),
    opacity 0.2s;
}
.ct-crown:focus-visible,
.ct-pusher:focus-visible {
  outline: 1.5px solid var(--ct-muted);
  outline-offset: 3px;
}
/* crown: stem + knurled head, on the right edge at 3 o'clock */
.ct-crown {
  top: calc(50% - 22px);
  right: -17px;
  height: 44px;
}
.ct-crown-stem {
  width: 5px;
  height: 14px;
  background: var(--ct-muted);
}
.ct-crown-head {
  width: 12px;
  height: 44px;
  border: 1.5px solid var(--ct-muted);
  border-radius: 2px 4px 4px 2px;
  background: repeating-linear-gradient(to bottom, var(--ct-muted) 0 1.5px, var(--ct-face) 1.5px 4px);
}
.ct-crown:hover,
.ct-pusher:hover {
  --ct-muted: var(--ct-ink);
}
.ct-crown:active {
  transform: translateX(-3px);
}
.ct-crown--pulled {
  transform: translateX(7px);
}
.ct-crown--pulled:active {
  transform: translateX(4px);
}
/* pusher: smooth plunger with a single groove, at 2 o'clock */
.ct-pusher {
  right: -12px;
  top: calc(var(--ct-size) * 0.2 - 9px);
  height: 18px;
}
.ct-pusher-stem {
  width: 4px;
  height: 8px;
  background: var(--ct-muted);
}
.ct-pusher-head {
  width: 8px;
  height: 18px;
  border-radius: 1px 3px 3px 1px;
  background: linear-gradient(to right, var(--ct-muted) 0 3px, var(--ct-face) 3px 4.5px, var(--ct-muted) 4.5px);
}
.ct-pusher:active,
.ct-pusher--in {
  transform: translateX(-4px);
}
/* panel pusher at 4 o'clock: plain head, so it reads apart from the drawer and play pushers */
.ct-pusher--panel {
  top: calc(var(--ct-size) * 0.8 - 9px);
}
.ct-pusher--panel .ct-pusher-head {
  background: var(--ct-muted);
}
/* start/stop pusher at 4 o'clock: two grooves, so it reads apart from the drawer pusher */
.ct-pusher--play {
  top: calc(var(--ct-size) * 0.8 - 9px);
}
.ct-pusher--play .ct-pusher-head {
  background: linear-gradient(
    to right,
    var(--ct-muted) 0 2.5px,
    var(--ct-face) 2.5px 3.5px,
    var(--ct-muted) 3.5px 5px,
    var(--ct-face) 5px 6px,
    var(--ct-muted) 6px
  );
}
/* note pusher at 8 o'clock, on the left side: mirrored, plain head with one groove on the outside */
.ct-pusher--note {
  right: auto;
  left: -12px;
  top: calc(var(--ct-size) * 0.8 - 9px);
}
.ct-pusher--note .ct-pusher-head {
  border-radius: 3px 1px 1px 3px;
  background: linear-gradient(to left, var(--ct-muted) 0 3px, var(--ct-face) 3px 4.5px, var(--ct-muted) 4.5px);
}
.ct-pusher--note:active,
.ct-pusher--note.ct-pusher--in {
  transform: translateX(4px);
}
.ct-marks {
  pointer-events: none;
}
/* top drawer: absolutely placed above the case, clipped so it seems to come from behind it */
.ct-topdrawer {
  position: absolute;
  bottom: calc(100% - var(--ct-radius));
  left: 12%;
  width: 76%;
  overflow: hidden;
  pointer-events: none;
}
.ct-topdrawer-body {
  padding: 7px 7px calc(var(--ct-radius) + 0px);
  background: var(--ct-ring);
  border-radius: 6px 6px 0 0;
  box-shadow:
    inset 2px 0 0 var(--ct-face),
    inset -2px 0 0 var(--ct-face);
  transform: translateY(100%);
  transition: transform 0.45s cubic-bezier(0.5, 0, 0.2, 1);
}
.ct-topdrawer--open {
  pointer-events: auto;
}
.ct-topdrawer--open .ct-topdrawer-body {
  transform: translateY(0);
}
.ct-pusher:disabled {
  cursor: default;
}
.ct-playmark {
  pointer-events: none;
}
/* drawer: part of the case, slides out from behind its bottom edge */
.ct-drawer {
  display: grid;
  grid-template-rows: 0fr;
  width: calc(var(--ct-size) * 0.76);
  margin: 0 auto;
  transition: grid-template-rows 0.45s cubic-bezier(0.5, 0, 0.2, 1);
}
.ct-drawer--open {
  grid-template-rows: 1fr;
}
.ct-drawer-clip {
  min-height: 0;
  overflow: hidden;
}
.ct-drawer-body {
  position: relative;
  padding: 0 7px 7px;
  background: var(--ct-ring);
  border-radius: 0 0 6px 6px;
  transform: translateY(-100%);
  transition: transform 0.45s cubic-bezier(0.5, 0, 0.2, 1);
  /* side rails, like a sliding tray */
  box-shadow:
    inset 2px 0 0 var(--ct-face),
    inset -2px 0 0 var(--ct-face);
}
.ct-drawer--open .ct-drawer-body {
  transform: translateY(0);
}
/* tracklist: inside the dial face (within the day ring, 34/400 of the size from the edge) */
.ct-tracklist {
  --ct-inset: calc(var(--ct-size) * 34 / 400);
  position: absolute;
  inset: var(--ct-inset);
  display: flex;
  flex-direction: column;
  background: var(--ct-face);
  border-radius: 2px;
  overflow: hidden;
}
.ct-swap-enter-active,
.ct-swap-leave-active {
  transition:
    opacity 0.25s,
    transform 0.25s;
}
.ct-swap-enter-from,
.ct-swap-leave-to {
  opacity: 0;
  transform: scale(1.04);
}
</style>
