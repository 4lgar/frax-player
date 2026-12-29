<script setup lang="ts">
/**
 * Password input with "Générer" (a random password, then shown so it can be noted), "Afficher"
 * and "Copier". `v-model` is the password. Styled by the caller through `inputClass`.
 */
import { ref } from 'vue'
import { generatePassword } from '@/lib/password'

const model = defineModel<string>({ default: '' })
withDefaults(
  defineProps<{
    autocomplete?: string
    required?: boolean
    minlength?: number
    placeholder?: string
    inputClass?: string
    label?: string
  }>(),
  { autocomplete: 'new-password', required: false, minlength: 8, placeholder: '', inputClass: 'ui-input', label: 'Mot de passe' },
)

const visible = ref(false)
const copied = ref(false)
const inputRef = ref<HTMLInputElement | null>(null)

function generate() {
  model.value = generatePassword()
  visible.value = true // to be noted (or copied) before it is used
  copied.value = false
}
async function copy() {
  try {
    await navigator.clipboard.writeText(model.value)
    copied.value = true
    setTimeout(() => (copied.value = false), 1500)
  } catch {
    inputRef.value?.select() // no clipboard access (http): selected, ready for Cmd/Ctrl+C
  }
}
defineExpose({ focus: () => inputRef.value?.focus() })
</script>

<template>
  <div class="pf">
    <input
      ref="inputRef"
      v-model="model"
      :class="['pf-input', inputClass]"
      :type="visible ? 'text' : 'password'"
      :autocomplete="autocomplete"
      :required="required"
      :minlength="minlength"
      :placeholder="placeholder"
      :aria-label="label"
      spellcheck="false"
      autocapitalize="none"
    />
    <div class="pf-actions">
      <button type="button" class="pf-btn" title="Générer un mot de passe" @click="generate">Générer</button>
      <button type="button" class="pf-btn" :aria-pressed="visible" @click="visible = !visible">{{ visible ? 'Masquer' : 'Afficher' }}</button>
      <button v-if="model" type="button" class="pf-btn" @click="copy">{{ copied ? 'Copié' : 'Copier' }}</button>
    </div>
  </div>
</template>

<style scoped>
.pf {
  display: flex;
  flex-direction: column;
  gap: 4px;
}
.pf-input {
  width: 100%;
  min-width: 0;
  font-variant-numeric: tabular-nums;
}
.pf-actions {
  display: flex;
  flex-wrap: wrap;
  gap: 2px 10px;
}
.pf-btn {
  padding: 2px 0;
  border: 0;
  background: none;
  color: var(--muted);
  font: inherit;
  font-size: 11px;
  font-weight: 700;
  letter-spacing: 0.14em;
  text-transform: uppercase;
  cursor: pointer;
}
.pf-btn:hover,
.pf-btn:focus-visible {
  color: var(--text);
  outline: none;
}
</style>
