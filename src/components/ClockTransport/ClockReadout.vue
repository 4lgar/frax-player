<script setup lang="ts">
/**
 * ClockReadout — the drawer window of ClockTransport: datetime, elapsed time, current artist.
 * Default content of the `drawer` slot; reusable in a custom drawer (bind the slot scope).
 * Colors come from ClockTransport's CSS variables, with FRAX fallbacks.
 */
import type { Artist } from './types'

// The drawer scope (timestamp, playing…) can be bound whole: extra keys are not attributes.
defineOptions({ inheritAttrs: false })

withDefaults(
  defineProps<{
    /** Formatted datetime. */
    label: string
    /** Elapsed time since the start ("1j 05:42:10"). */
    elapsed: string
    /** Total duration, shown dimmed after the elapsed time. */
    total?: string
    /** Current artist; "—" when none. */
    artist?: Artist
  }>(),
  { total: '', artist: undefined },
)
</script>

<template>
  <div class="cr">
    <div class="cr-date">{{ label }}</div>
    <div class="cr-meta">
      T+{{ elapsed }} <span v-if="total" class="cr-dim">/ {{ total }}</span>
    </div>
    <div class="cr-artist">{{ artist?.name ?? '—' }}</div>
  </div>
</template>

<style scoped>
.cr {
  padding: 10px 8px 9px;
  background: var(--ct-face, #000);
  color: var(--ct-ink, #fff);
  border-radius: 0 0 2px 2px;
  text-align: center;
}
.cr-date {
  font-size: 18px;
  font-weight: 700;
  font-variant-numeric: tabular-nums;
  text-transform: capitalize;
}
.cr-meta {
  font-size: 14px;
  font-variant-numeric: tabular-nums;
  margin-top: 2px;
}
.cr-dim {
  color: var(--ct-muted, #7c7c7c);
}
.cr-artist {
  margin-top: 4px;
  font-weight: 700;
  font-size: 16px;
  letter-spacing: 0.04em;
  text-transform: uppercase;
}
</style>
