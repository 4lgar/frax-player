<script setup lang="ts">
/**
 * VolumeControl — one horizontal fader per track, like the graduated rule of a watch.
 * Fills its container width (ClockTransport's drawer or dial, or any box).
 * See ./README.md for the full API (props, events, slots, exposed methods).
 */
import { computed, ref } from 'vue'
import { FRAX_THEME } from '@/theme'
import { clampDb, dbToRatio, dragDb, faderTicks, formatDb, settleDb } from './volumeControlLogic'
import { DEFAULT_CHANNELS, DEFAULT_COLORS, type VolumeChannel, type VolumeControlColors, type Volumes } from './types'

export interface VolumeControlProps {
  /** Volumes in dB by channel id (v-model). A missing id is 0 dB. */
  modelValue?: Volumes
  /** Faders, top to bottom. */
  channels?: VolumeChannel[]
  /** Bottom of the faders, in dB: silence. */
  min?: number
  /** Top of the faders, in dB. */
  max?: number
  /** Value grid, in dB. */
  step?: number
  /** Graduation spacing, in dB (from 0 dB, which is marked longer). */
  tickEvery?: number
  /** Shows the value next to each label. */
  showValues?: boolean
  /** Width in px; `null` = fills the container. */
  width?: number | null
  /** CSS font-family. The host page loads Josefin Slab. */
  fontFamily?: string
  /** Partial color overrides, merged with DEFAULT_COLORS. */
  colors?: Partial<VolumeControlColors>
  /** Disables interactions. */
  disabled?: boolean
}

const props = withDefaults(defineProps<VolumeControlProps>(), {
  modelValue: () => ({}),
  channels: () => DEFAULT_CHANNELS,
  min: -40,
  max: 6,
  step: 0.5,
  tickEvery: 6,
  showValues: true,
  width: null,
  fontFamily: FRAX_THEME.fontFamily,
  colors: () => ({}),
  disabled: false,
})

const emit = defineEmits<{
  /** Whole record, continuously while dragging and on every keyboard step. */
  'update:modelValue': [volumes: Volumes]
  /** Final volume of one channel: on release, keyboard step or reset. */
  change: [id: string, db: number]
}>()

defineSlots<{
  /** Replaces the label line above a fader. */
  label?(scope: { channel: VolumeChannel; db: number; text: string }): unknown
}>()

const palette = computed<VolumeControlColors>(() => ({ ...DEFAULT_COLORS, ...props.colors }))
const cssVars = computed(() => ({
  '--vc-face': palette.value.face,
  '--vc-surface': palette.value.surface,
  '--vc-ink': palette.value.ink,
  '--vc-muted': palette.value.muted,
  '--vc-font': props.fontFamily,
  '--vc-width': props.width === null ? '100%' : `${props.width}px`,
}))

/** Local value of the fader being dragged, so it follows even without v-model. */
const dragging = ref<{ id: string; db: number } | null>(null)
const valueOf = (id: string) =>
  dragging.value?.id === id ? dragging.value.db : clampDb(props.modelValue[id] ?? 0, props.min, props.max, props.step)
const ticks = computed(() => faderTicks(props.min, props.max, props.tickEvery))
const ratio = (id: string) => dbToRatio(valueOf(id), props.min, props.max)

function commit(id: string, db: number, final: boolean) {
  emit('update:modelValue', { ...props.modelValue, [id]: db })
  if (final) emit('change', id, db)
}

// ---------------------------------------------------------------- drag (relative, grab anywhere on the rule)
let lastX = 0
let accum = 0
let width = 1

function onDown(id: string, e: PointerEvent) {
  if (props.disabled || e.button > 0) return
  e.preventDefault()
  const el = e.currentTarget as HTMLElement
  el.setPointerCapture(e.pointerId)
  el.focus()
  width = el.getBoundingClientRect().width
  lastX = e.clientX
  accum = valueOf(id)
  dragging.value = { id, db: accum }
}
function onMove(e: PointerEvent) {
  const d = dragging.value
  if (!d) return
  accum = dragDb(accum, e.clientX - lastX, width, props.min, props.max)
  lastX = e.clientX
  const db = settleDb(accum, props.min, props.max, props.step)
  if (db !== d.db) {
    d.db = db
    commit(d.id, db, false)
  }
}
function onUp() {
  const d = dragging.value
  if (!d) return
  dragging.value = null
  commit(d.id, d.db, true)
}

// ---------------------------------------------------------------- keyboard
function onKey(id: string, e: KeyboardEvent) {
  if (props.disabled) return
  const steps: Record<string, number> = { ArrowRight: 1, ArrowUp: 1, ArrowLeft: -1, ArrowDown: -1, PageUp: 6, PageDown: -6 }
  const current = valueOf(id)
  let next: number
  if (e.key in steps) next = current + steps[e.key]! * (e.shiftKey ? 10 : 1)
  else if (e.key === 'Home') next = props.min
  else if (e.key === 'End') next = props.max
  else if (e.key === '0') next = 0
  else return
  e.preventDefault()
  commit(id, clampDb(next, props.min, props.max, props.step), true)
}

/** Sets one channel (or all) back to 0 dB. */
function reset(id?: string) {
  if (props.disabled) return
  const ids = id ? [id] : props.channels.map((c) => c.id)
  const zero = clampDb(0, props.min, props.max, props.step)
  emit('update:modelValue', { ...props.modelValue, ...Object.fromEntries(ids.map((i) => [i, zero])) })
  for (const i of ids) emit('change', i, zero)
}

defineExpose({ reset })
</script>

<template>
  <div class="vc" :class="{ 'vc--disabled': disabled }" :style="cssVars">
    <div v-for="c in channels" :key="c.id" class="vc-channel" :class="{ 'vc-channel--dragging': dragging?.id === c.id }">
      <div class="vc-label">
        <slot name="label" :channel="c" :db="valueOf(c.id)" :text="formatDb(valueOf(c.id), min)">
          <span class="vc-name">{{ c.label }}</span>
          <span v-if="showValues" class="vc-value">{{ formatDb(valueOf(c.id), min) }}</span>
        </slot>
      </div>
      <div
        class="vc-rule"
        role="slider"
        :tabindex="disabled ? -1 : 0"
        :aria-label="`Volume ${c.label}`"
        :aria-valuemin="min"
        :aria-valuemax="max"
        :aria-valuenow="valueOf(c.id)"
        :aria-valuetext="formatDb(valueOf(c.id), min)"
        :aria-disabled="disabled"
        :data-channel="c.id"
        :style="{ '--vc-ratio': ratio(c.id) }"
        @pointerdown="onDown(c.id, $event)"
        @pointermove="onMove"
        @pointerup="onUp"
        @pointercancel="onUp"
        @keydown="onKey(c.id, $event)"
        @dblclick="reset(c.id)"
      >
        <span class="vc-groove" />
        <span class="vc-fill" />
        <span
          v-for="t in ticks"
          :key="t.db"
          class="vc-tick"
          :class="{ 'vc-tick--major': t.major }"
          :style="{ left: `calc(var(--vc-knob) / 2 + (100% - var(--vc-knob)) * ${t.ratio})` }"
        />
        <span class="vc-knob" />
      </div>
    </div>
  </div>
</template>

<style scoped>
.vc {
  display: flex;
  flex-direction: column;
  gap: 10px;
  width: var(--vc-width);
  padding: 10px 12px 12px;
  background: var(--vc-face);
  color: var(--vc-ink);
  font-family: var(--vc-font);
  border-radius: 2px;
  user-select: none;
}
.vc-label {
  display: flex;
  justify-content: space-between;
  align-items: baseline;
  margin-bottom: 2px;
}
.vc-name {
  font-size: 13px;
  font-weight: 700;
  letter-spacing: 0.18em;
  text-transform: uppercase;
}
.vc-value {
  color: var(--vc-muted);
  font-size: 13px;
  font-variant-numeric: tabular-nums;
}
/* the rule: knob travels on a groove; the inset keeps the knob inside at both ends */
.vc-rule {
  --vc-knob: 10px;
  --vc-x: calc(var(--vc-knob) / 2 + (100% - var(--vc-knob)) * var(--vc-ratio));
  position: relative;
  height: 24px;
  cursor: grab;
  touch-action: none;
  outline-offset: 3px;
}
.vc-rule:focus-visible {
  outline: 1.5px solid var(--vc-muted);
}
.vc-channel--dragging .vc-rule {
  cursor: grabbing;
}
.vc-groove,
.vc-fill {
  position: absolute;
  top: 7px;
  height: 3px;
}
.vc-groove {
  left: 0;
  right: 0;
  background: var(--vc-surface);
}
.vc-fill {
  left: 0;
  width: var(--vc-x);
  background: var(--vc-ink);
}
.vc-tick {
  position: absolute;
  top: 15px;
  width: 1px;
  height: 5px;
  margin-left: -0.5px;
  background: var(--vc-muted);
}
.vc-tick--major {
  top: 13px;
  width: 2px;
  height: 9px;
  margin-left: -1px;
  background: var(--vc-ink);
}
.vc-knob {
  position: absolute;
  top: 0;
  left: var(--vc-x);
  width: var(--vc-knob);
  height: 17px;
  margin-left: calc(var(--vc-knob) / -2);
  border-radius: 1px;
  /* single groove, like the pushers of ClockTransport */
  background: linear-gradient(to right, var(--vc-ink) 0 4px, var(--vc-face) 4px 6px, var(--vc-ink) 6px);
  transition: transform 0.18s cubic-bezier(0.3, 1.6, 0.5, 1);
}
.vc-rule:hover .vc-knob,
.vc-channel--dragging .vc-knob {
  transform: scaleY(1.12);
}
.vc-channel--dragging .vc-knob {
  filter: drop-shadow(0 0 4px var(--vc-ink));
}
.vc--disabled {
  opacity: 0.6;
}
.vc--disabled .vc-rule {
  cursor: default;
}
</style>
