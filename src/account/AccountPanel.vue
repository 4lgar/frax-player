<script setup lang="ts">
/**
 * Account, shown inside the watch (ClockTransport `panel` slot, pusher at 4 o'clock). Fills its
 * box, styled like the Tracklist that takes the same place.
 * - visitor: two tabs, "Connexion" and "Créer un compte" (pending until a moderator approves it);
 * - logged in: two tabs, "Compte" (who, admin portal, logout) and "Mot de passe".
 */
import { ref, watch } from 'vue'
import { changePassword, hasRole, login, logout, ROLE_LABELS, signup, type Session, type User } from '@/lib/api'
import PasswordField from '@/ui/PasswordField.vue'

const props = defineProps<{ user: User | null }>()
const emit = defineEmits<{
  /** Logged in or out: the page applies the new session. */
  session: [session: Session]
  /** "Portail admin" (moderators and admins). */
  portal: []
}>()

const tab = ref<'account' | 'password'>('account')
const visitorTab = ref<'login' | 'signup'>('login')
/** Sign-up done: the account waits for its validation. */
const signedUp = ref('')
const username = ref('')
const password = ref('')
const current = ref('')
const next = ref('')
const busy = ref(false)
const message = ref('')
const failed = ref(false)

// a new account (or none): back to the first tab, nothing left in the fields
watch(
  () => props.user?.id,
  () => {
    tab.value = 'account'
    password.value = current.value = next.value = message.value = ''
  },
)
watch([tab, visitorTab], () => (message.value = ''))

async function run(task: () => Promise<string | void>) {
  busy.value = true
  message.value = ''
  failed.value = false
  try {
    message.value = (await task()) ?? ''
  } catch (err) {
    message.value = (err as Error).message
    failed.value = true
  } finally {
    busy.value = false
  }
}
const onLogin = () =>
  run(async () => {
    const s = await login(username.value.trim(), password.value)
    password.value = ''
    emit('session', s)
  })
const onSignup = () =>
  run(async () => {
    const name = username.value.trim()
    await signup(name, password.value)
    password.value = ''
    signedUp.value = name
  })
const onLogout = () => run(async () => emit('session', await logout()))
const onPassword = () =>
  run(async () => {
    await changePassword(current.value, next.value)
    current.value = next.value = ''
    return 'Mot de passe changé'
  })
</script>

<template>
  <section class="ap" aria-label="Compte">
    <!-- visitor: login, or sign-up -->
    <template v-if="!props.user">
      <header class="ap-head ap-tabs" role="tablist">
        <button type="button" role="tab" class="ap-tab" :class="{ 'ap-tab--on': visitorTab === 'login' }" :aria-selected="visitorTab === 'login'" @click="visitorTab = 'login'">
          Connexion
        </button>
        <button type="button" role="tab" class="ap-tab" :class="{ 'ap-tab--on': visitorTab === 'signup' }" :aria-selected="visitorTab === 'signup'" @click="visitorTab = 'signup'">
          Créer un compte
        </button>
      </header>
      <div v-if="visitorTab === 'signup' && signedUp" class="ap-body" role="tabpanel">
        <strong class="ap-name">Compte « {{ signedUp }} » créé</strong>
        <p class="ap-text">
          Il doit être validé avant de pouvoir servir : la validation est manuelle, faite par un modérateur. Réessayez de vous
          connecter un peu plus tard.
        </p>
        <span class="ap-grow" />
        <button type="button" class="ap-btn" @click="(signedUp = ''), (visitorTab = 'login')">Se connecter</button>
      </div>
      <form v-else-if="visitorTab === 'signup'" class="ap-body" role="tabpanel" @submit.prevent="onSignup">
        <p class="ap-text">Le compte sera validé manuellement par un modérateur avant de pouvoir servir.</p>
        <label class="ap-field">
          <span>Identifiant</span>
          <input v-model="username" type="text" autocomplete="username" autocapitalize="none" minlength="2" maxlength="64" required />
        </label>
        <div class="ap-field">
          <span>Mot de passe (8 caractères min.)</span>
          <PasswordField v-model="password" input-class="" required />
        </div>
        <p v-if="message" class="ap-message" :class="{ 'ap-message--error': failed }" role="alert">{{ message }}</p>
        <button type="submit" class="ap-btn ap-btn--main" :disabled="busy">{{ busy ? 'Création…' : 'Créer le compte' }}</button>
      </form>
      <form v-else class="ap-body" role="tabpanel" @submit.prevent="onLogin">
        <p class="ap-text">Les sets publics s'écoutent sans compte. Connectez-vous pour les autres et pour l'ambiance.</p>
        <label class="ap-field">
          <span>Identifiant</span>
          <input v-model="username" type="text" autocomplete="username" autocapitalize="none" required />
        </label>
        <label class="ap-field">
          <span>Mot de passe</span>
          <input v-model="password" type="password" autocomplete="current-password" required />
        </label>
        <p v-if="message" class="ap-message" :class="{ 'ap-message--error': failed }" role="alert">{{ message }}</p>
        <button type="submit" class="ap-btn ap-btn--main" :disabled="busy">{{ busy ? 'Connexion…' : 'Se connecter' }}</button>
      </form>
    </template>

    <!-- logged in: tabs -->
    <template v-else>
      <header class="ap-head ap-tabs" role="tablist">
        <button type="button" role="tab" class="ap-tab" :class="{ 'ap-tab--on': tab === 'account' }" :aria-selected="tab === 'account'" @click="tab = 'account'">
          Compte
        </button>
        <button type="button" role="tab" class="ap-tab" :class="{ 'ap-tab--on': tab === 'password' }" :aria-selected="tab === 'password'" @click="tab = 'password'">
          Mot de passe
        </button>
      </header>

      <div v-if="tab === 'account'" class="ap-body" role="tabpanel">
        <div class="ap-who">
          <strong class="ap-name">{{ props.user.displayName || props.user.username }}</strong>
          <span class="ap-text">{{ props.user.username }} · {{ ROLE_LABELS[props.user.role] }}</span>
        </div>
        <span class="ap-grow" />
        <button v-if="hasRole(props.user, 'moderator')" type="button" class="ap-btn ap-btn--main" @click="emit('portal')">Portail admin</button>
        <p v-if="message" class="ap-message ap-message--error" role="alert">{{ message }}</p>
        <button type="button" class="ap-btn" :disabled="busy" @click="onLogout">Se déconnecter</button>
      </div>

      <form v-else class="ap-body" role="tabpanel" @submit.prevent="onPassword">
        <!-- lets password managers know whose password changes -->
        <input type="text" autocomplete="username" hidden readonly :value="props.user.username" />
        <label class="ap-field">
          <span>Actuel</span>
          <input v-model="current" type="password" autocomplete="current-password" required />
        </label>
        <div class="ap-field">
          <span>Nouveau (8 caractères min.)</span>
          <PasswordField v-model="next" input-class="" label="Nouveau mot de passe" required />
        </div>
        <p v-if="message" class="ap-message" :class="{ 'ap-message--error': failed }" role="status">{{ message }}</p>
        <button type="submit" class="ap-btn ap-btn--main" :disabled="busy">Changer</button>
      </form>
    </template>
  </section>
</template>

<style scoped>
.ap {
  display: flex;
  flex-direction: column;
  width: 100%;
  height: 100%;
  background: var(--bg);
  color: var(--text);
  font-family: var(--font-frax);
}
/* same header as the Tracklist */
.ap-head {
  flex: none;
  display: flex;
  padding: 10px 12px 8px;
  border-bottom: 1.5px solid var(--text);
  font-size: 16px;
  font-weight: 700;
  letter-spacing: 0.2em;
  text-transform: uppercase;
}
.ap-tabs {
  gap: 4px;
  padding: 6px 6px 0;
}
.ap-tab {
  flex: 1;
  min-width: 0;
  padding: 6px 4px 5px;
  border: 0;
  border-radius: 2px 2px 0 0;
  background: none;
  color: var(--muted);
  font: inherit;
  font-size: 13px;
  letter-spacing: 0.16em;
  text-transform: uppercase;
  white-space: nowrap;
  cursor: pointer;
}
.ap-tab:hover,
.ap-tab:focus-visible {
  color: var(--text);
  outline: none;
}
/* chosen: inverted, like the active row of the tracklist */
.ap-tab--on,
.ap-tab--on:hover {
  background: var(--text);
  color: var(--bg);
}
.ap-body {
  flex: 1;
  min-height: 0;
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 10px 12px 12px;
  overflow-y: auto;
}
.ap-who {
  display: flex;
  flex-direction: column;
  gap: 2px;
}
.ap-name {
  font-size: 20px;
  line-height: 1.15;
  overflow-wrap: anywhere;
}
.ap-text {
  margin: 0;
  color: var(--muted);
  font-size: 14px;
  line-height: 1.3;
}
.ap-grow {
  flex: 1;
}
.ap-field {
  display: flex;
  flex-direction: column;
  gap: 3px;
}
.ap-field > span {
  color: var(--muted);
  font-size: 11px;
  font-weight: 700;
  letter-spacing: 0.16em;
  text-transform: uppercase;
}
.ap-field input,
.ap-field :deep(input) {
  height: 30px;
  min-width: 0;
  padding: 0 8px;
  border: 1.5px solid var(--muted);
  border-radius: 2px;
  background: var(--bg);
  color: var(--text);
  font: inherit;
  font-size: 15px;
}
.ap-field input:focus-visible,
.ap-field :deep(input:focus-visible) {
  border-color: var(--text);
  outline: none;
}
.ap-btn {
  flex: none;
  height: 32px;
  border: 1.5px solid var(--muted);
  border-radius: 2px;
  background: var(--bg);
  color: var(--muted);
  font: inherit;
  font-size: 12px;
  font-weight: 700;
  letter-spacing: 0.16em;
  text-transform: uppercase;
  cursor: pointer;
}
.ap-btn:hover:not(:disabled),
.ap-btn:focus-visible {
  border-color: var(--text);
  color: var(--text);
  outline: none;
}
.ap-btn:disabled {
  opacity: 0.35;
  cursor: not-allowed;
}
.ap-btn--main {
  border-color: var(--text);
  background: var(--text);
  color: var(--bg);
}
.ap-btn--main:hover:not(:disabled),
.ap-btn--main:focus-visible {
  color: var(--bg);
  outline: 1.5px solid var(--bg);
  outline-offset: -4px;
}
.ap-message {
  margin: 0;
  color: var(--muted);
  font-size: 13px;
}
.ap-message--error {
  color: #e4572e;
}
</style>
