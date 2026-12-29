<script setup lang="ts">
import { onMounted, ref } from 'vue'
import type { Health } from '../server/app.ts'

const health = ref<Health>()
const error = ref('')

async function load() {
  error.value = ''
  try {
    const res = await fetch('/api/health')
    if (!res.ok) throw new Error(`HTTP ${res.status}`)
    health.value = (await res.json()) as Health
  } catch (err) {
    error.value = (err as Error).message
  }
}

onMounted(load)
</script>

<template>
  <main>
    <h1>FRAX</h1>
    <p class="sub">hello world · déploiement</p>
    <p v-if="error" class="ko">API injoignable : {{ error }}</p>
    <template v-else-if="health">
      <dl>
        <dt>Node</dt>
        <dd>{{ health.node }} ({{ health.nodeEnv }})</dd>
        <dt>Système</dt>
        <dd>{{ health.platform }}</dd>
        <dt>Dossier</dt>
        <dd>{{ health.cwd }}</dd>
        <dt>Uptime</dt>
        <dd>{{ health.uptime }} s</dd>
        <template v-for="(check, name) in health.checks" :key="name">
          <dt>{{ name }}</dt>
          <dd :class="check.ok ? 'ok' : 'ko'">{{ check.ok ? '✓' : '✗' }} {{ check.detail }}</dd>
        </template>
      </dl>
    </template>
    <p v-else>…</p>
    <button type="button" @click="load">Rafraîchir</button>
  </main>
</template>

<style scoped>
main {
  max-width: 40rem;
  padding: 2rem;
}
h1 {
  font-size: 3rem;
  letter-spacing: 0.3em;
  margin: 0;
}
.sub {
  margin-top: 0;
  opacity: 0.6;
}
dl {
  display: grid;
  grid-template-columns: max-content 1fr;
  gap: 0.4rem 1.2rem;
}
dt {
  font-weight: 700;
}
dd {
  margin: 0;
  word-break: break-all;
}
.ok {
  color: #fff;
}
.ko {
  color: #f55;
}
button {
  font: inherit;
  background: #000;
  color: #fff;
  border: 1px solid #fff;
  border-radius: 0;
  padding: 0.4rem 1.2rem;
  cursor: pointer;
}
</style>
