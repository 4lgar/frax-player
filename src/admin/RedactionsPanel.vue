<script setup lang="ts">
/**
 * Admin portal (moderators): the redactions of the ambiance on the timeline. Each block is a part
 * users hear as silence; its name is a note for the moderators (never shown to users). Reuses the
 * SetlistEditor, with the ambiance lane on top.
 */
import { computed, onMounted, ref } from 'vue'
import SetlistEditor from '@/components/SetlistEditor/SetlistEditor.vue'
import type { Artist } from '@/components/ClockTransport/types'
import type { SpectrumLane, SpectrumLoader } from '@/components/SetlistEditor/types'
import { fetchRedactions, saveRedactions, type PlayerConfig, type Redaction } from '@/lib/api'

const props = defineProps<{
  config: PlayerConfig
  endDate: string
  timestamp: number
  playing: boolean
  loadSpectrum: SpectrumLoader | null
}>()
const emit = defineEmits<{
  seek: [timestamp: number]
  'update:playing': [playing: boolean]
  close: []
}>()

const COLOR = '#e4572e'
const LANES: SpectrumLane[] = [
  { id: 'ambiance', label: 'Ambiance' },
  { id: 'line', label: 'Line' },
]
/** A redaction as an editor block. */
type Block = Artist & { id?: number }

const saved = ref<Block[]>([])
const draft = ref<Block[]>([])
const saving = ref(false)
const message = ref('')
const dirty = computed(() => JSON.stringify(draft.value) !== JSON.stringify(saved.value))
defineExpose({ dirty })

const toBlocks = (list: Redaction[]): Block[] =>
  list.map((r, i) => ({ id: r.id, name: r.note ?? `Caviardage ${i + 1}`, start: r.start, end: r.end, color: COLOR }))
const toRedactions = (list: Block[]): Redaction[] => list.map((b) => ({ id: b.id, start: b.start, end: b.end, note: b.name }))

onMounted(async () => {
  try {
    saved.value = toBlocks(await fetchRedactions())
    draft.value = saved.value.map((b) => ({ ...b }))
  } catch (err) {
    message.value = (err as Error).message
  }
})

async function onSave() {
  saving.value = true
  message.value = ''
  try {
    saved.value = toBlocks(await saveRedactions(toRedactions(draft.value)))
    draft.value = saved.value.map((b) => ({ ...b }))
    message.value = 'Enregistré'
  } catch (err) {
    message.value = (err as Error).message
  } finally {
    saving.value = false
  }
}
const total = computed(() => {
  const s = draft.value.reduce((sum, b) => sum + (b.end - b.start), 0)
  const h = Math.floor(s / 3600)
  const m = Math.round((s % 3600) / 60)
  return h ? `${h} h ${String(m).padStart(2, '0')}` : `${m} min`
})
</script>

<template>
  <section class="rp">
    <SetlistEditor
      v-model="draft"
      title="Caviardages"
      item-label="Caviardage"
      :palette="[COLOR]"
      :lanes="LANES"
      :start-date="config.startDate"
      :end-date="endDate"
      :utc-offset-minutes="config.utcOffsetMinutes"
      :timestamp="timestamp"
      :playing="playing"
      :load-spectrum="loadSpectrum"
      :dirty="dirty"
      :saving="saving"
      :message="message"
      @update:playing="emit('update:playing', $event)"
      @seek="emit('seek', $event)"
      @save="onSave"
      @cancel="emit('close')"
    />
    <p class="ui-message rp-note">
      Les parties caviardées de l'ambiance sont du silence pour les utilisateurs (à l'écoute comme dans les téléchargements), comme l'ambiance des sets qui ne leur sont pas ouverts ;
      les modérateurs et les admins entendent tout, et les visiteurs sans compte n'ont pas l'ambiance du tout.
      Le nom d'un caviardage est une note interne. {{ draft.length }} caviardage(s), {{ total }} au total.
    </p>
  </section>
</template>

<style scoped>
.rp-note {
  padding: 12px 18px 18px;
  border-top: 1.5px solid var(--muted);
  line-height: 1.35;
}
</style>
