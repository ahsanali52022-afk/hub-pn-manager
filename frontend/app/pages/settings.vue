<script setup lang="ts">
import type { PortalSettings } from '~/types'

definePageMeta({ layout: false })

const config = useRuntimeConfig()
const auth = useAuth()
const { apiFetch } = useApi()
const toast = useToast()

const baseURL = String(config.app.baseURL || '/')

const loading = ref(true)
const saving = ref(false)
const testing = ref(false)
const error = ref('')
const message = ref('')
const messageKind = ref<'ok' | 'err' | 'info'>('info')

const password = ref('')
const passwordSet = ref(false)

const form = reactive({
  portal_url: 'https://leopardsweb.com/leop/',
  portal_username: '',
})

const ecomPassword = ref('')
const ecomPasswordSet = ref(false)
const ecomSaving = ref(false)
const ecomTesting = ref(false)
const ecomError = ref('')
const ecomMessage = ref('')
const ecomMessageKind = ref<'ok' | 'err' | 'info'>('info')

const ecomForm = reactive({
  ecom_url: 'https://ecomadmin.leopardscourier.com/',
  ecom_username: '',
})

const lfsPassword = ref('')
const lfsPasswordSet = ref(false)
const lfsSaving = ref(false)
const lfsTesting = ref(false)
const lfsError = ref('')
const lfsMessage = ref('')
const lfsMessageKind = ref<'ok' | 'err' | 'info'>('info')

const lfsForm = reactive({
  lfs_username: '',
})

const currentPassword = ref('')
const newPassword = ref('')
const confirmPassword = ref('')
const changingPassword = ref(false)
const passwordError = ref('')
const passwordMessage = ref('')

function applySettings(settings: PortalSettings) {
  form.portal_url = settings.portal_url || 'https://leopardsweb.com/leop/'
  form.portal_username = settings.portal_username || ''
  passwordSet.value = Boolean(settings.portal_password_set)
  ecomForm.ecom_url = settings.ecom_url || 'https://ecomadmin.leopardscourier.com/'
  ecomForm.ecom_username = settings.ecom_username || ''
  ecomPasswordSet.value = Boolean(settings.ecom_password_set)
  lfsForm.lfs_username = settings.lfs_username || ''
  lfsPasswordSet.value = Boolean(settings.lfs_password_set)
}

async function loadSettings() {
  loading.value = true
  error.value = ''

  try {
    const settings = await apiFetch<PortalSettings>('/hub-pn/settings')
    applySettings(settings)
  } catch (err) {
    error.value = apiErrorMessage(err)
  } finally {
    loading.value = false
  }
}

async function saveSettings() {
  error.value = ''
  message.value = ''

  if (!form.portal_url.trim()) {
    error.value = 'Enter the Leopards portal URL.'
    return
  }

  if (!form.portal_username.trim()) {
    error.value = 'Enter the Leopards portal username (email).'
    return
  }

  saving.value = true

  try {
    const response = await apiFetch<{ message: string, settings: PortalSettings }>('/hub-pn/settings', {
      method: 'PUT',
      body: {
        portal_url: form.portal_url.trim(),
        portal_username: form.portal_username.trim(),
        portal_password: password.value.trim() || null,
      },
    })

    applySettings(response.settings)
    password.value = ''
    toast.success('Settings saved', 'The Leopards portal login is stored encrypted on the server.')
  } catch (err) {
    error.value = apiErrorMessage(err)
  } finally {
    saving.value = false
  }
}

async function testConnection() {
  error.value = ''
  message.value = ''
  testing.value = true

  try {
    const response = await apiFetch<{ message: string }>('/hub-pn/settings/test', { method: 'POST' })
    messageKind.value = 'ok'
    message.value = response.message || 'Connected to the Leopards portal successfully.'
    toast.success('Portal connected', message.value)
  } catch (err) {
    messageKind.value = 'err'
    message.value = apiErrorMessage(err)
  } finally {
    testing.value = false
  }
}

async function saveEcomSettings() {
  ecomError.value = ''
  ecomMessage.value = ''

  if (!ecomForm.ecom_url.trim()) {
    ecomError.value = 'Enter the Leopards ECOM portal URL.'
    return
  }

  if (!ecomForm.ecom_username.trim()) {
    ecomError.value = 'Enter the Leopards ECOM username.'
    return
  }

  ecomSaving.value = true

  try {
    const response = await apiFetch<{ message: string, settings: PortalSettings }>('/hub-pn/settings', {
      method: 'PUT',
      body: {
        ecom_url: ecomForm.ecom_url.trim(),
        ecom_username: ecomForm.ecom_username.trim(),
        ecom_password: ecomPassword.value.trim() || null,
      },
    })

    applySettings(response.settings)
    ecomPassword.value = ''
    toast.success('ECOM settings saved', 'The Leopards ECOM portal login is stored encrypted on the server.')
  } catch (err) {
    ecomError.value = apiErrorMessage(err)
  } finally {
    ecomSaving.value = false
  }
}

async function testEcomConnection() {
  ecomError.value = ''
  ecomMessage.value = ''
  ecomTesting.value = true

  try {
    const response = await apiFetch<{ message: string }>('/hub-pn/settings/test-ecom', { method: 'POST' })
    ecomMessageKind.value = 'ok'
    ecomMessage.value = response.message || 'Connected to the Leopards ECOM portal successfully.'
    toast.success('ECOM portal connected', ecomMessage.value)
  } catch (err) {
    ecomMessageKind.value = 'err'
    ecomMessage.value = apiErrorMessage(err)
  } finally {
    ecomTesting.value = false
  }
}

async function saveLfsSettings() {
  lfsError.value = ''
  lfsMessage.value = ''

  if (!lfsForm.lfs_username.trim()) {
    lfsError.value = 'Enter the LFS 2.0 portal username.'
    return
  }

  lfsSaving.value = true

  try {
    const response = await apiFetch<{ message: string, settings: PortalSettings }>('/hub-pn/settings', {
      method: 'PUT',
      body: {
        lfs_username: lfsForm.lfs_username.trim(),
        lfs_password: lfsPassword.value.trim() || null,
      },
    })

    applySettings(response.settings)
    lfsPassword.value = ''
    toast.success('LFS settings saved', 'The LFS 2.0 portal login is stored encrypted on the server.')
  } catch (err) {
    lfsError.value = apiErrorMessage(err)
  } finally {
    lfsSaving.value = false
  }
}

async function testLfsConnection() {
  lfsError.value = ''
  lfsMessage.value = ''
  lfsTesting.value = true

  try {
    const response = await apiFetch<{ message: string }>('/hub-pn/settings/test-lfs', { method: 'POST' })
    lfsMessageKind.value = 'ok'
    lfsMessage.value = response.message || 'Connected to the Leopards portal with the LFS login successfully.'
    toast.success('LFS portal connected', lfsMessage.value)
  } catch (err) {
    lfsMessageKind.value = 'err'
    lfsMessage.value = apiErrorMessage(err)
  } finally {
    lfsTesting.value = false
  }
}

async function changePassword() {
  passwordError.value = ''
  passwordMessage.value = ''

  if (!currentPassword.value || !newPassword.value) {
    passwordError.value = 'Enter your current password and a new password.'
    return
  }

  if (newPassword.value.length < 8) {
    passwordError.value = 'The new password must be at least 8 characters.'
    return
  }

  if (newPassword.value !== confirmPassword.value) {
    passwordError.value = 'The new password and confirmation do not match.'
    return
  }

  changingPassword.value = true

  try {
    await apiFetch('/auth/password', {
      method: 'POST',
      body: {
        current_password: currentPassword.value,
        password: newPassword.value,
        password_confirmation: confirmPassword.value,
      },
    })

    currentPassword.value = ''
    newPassword.value = ''
    confirmPassword.value = ''
    passwordMessage.value = 'Password updated. Use the new password next time you sign in.'
    toast.success('Password updated', 'Your account password has been changed.')
  } catch (err) {
    passwordError.value = apiErrorMessage(err)
  } finally {
    changingPassword.value = false
  }
}

const signOut = () => auth.logout()

onMounted(loadSettings)
</script>

<template>
  <div class="settings-page">
    <header class="settings-topbar">
      <div class="settings-topbar-inner">
        <a class="settings-back" :href="baseURL">← All Sheet portal</a>
        <div class="settings-title">
          <h1>Settings</h1>
          <p>Leopards ERP, ECOM &amp; LFS portal logins</p>
        </div>
        <div class="settings-account">
          <span>{{ auth.user.value?.email }}</span>
          <button type="button" class="settings-back" @click="signOut">Sign out</button>
        </div>
      </div>
    </header>

    <main class="settings-main">
      <div v-if="loading" class="settings-card settings-loading">
        <div class="settings-spinner" />
        <span>Loading settings…</span>
      </div>

      <template v-else>
        <section v-if="!auth.isAdmin.value" class="settings-card">
          <div class="settings-card-head">
            <div>
              <h2>Administrator access required</h2>
              <p>
                Only administrators can view or change the Leopards portal username and password.
                You are signed in as <strong>{{ auth.user.value?.name || auth.user.value?.email }}</strong>.
              </p>
            </div>
          </div>
        </section>

        <template v-else>
          <section class="settings-card">
            <div class="settings-card-head">
              <div>
                <h2>Leopards portal login</h2>
                <p>
                  These credentials are used by the backend to sign in to the Leopards ERP portal
                  (for example to test the connection and for future data syncs). The password is
                  stored encrypted and is never sent back to the browser.
                </p>
              </div>
              <span class="settings-badge" :class="{ 'settings-badge--muted': !passwordSet }">
                {{ passwordSet ? 'Password saved' : 'Password not set' }}
              </span>
            </div>

            <form class="settings-form" autocomplete="off" @submit.prevent="saveSettings">
              <label class="settings-field">
                <span>Portal URL</span>
                <input
                  v-model="form.portal_url"
                  type="url"
                  inputmode="url"
                  placeholder="https://leopardsweb.com/leop/"
                  required
                />
                <small>Default Leopards ERP portal address: https://leopardsweb.com/leop/</small>
              </label>

              <label class="settings-field">
                <span>Username (email)</span>
                <input
                  v-model="form.portal_username"
                  type="text"
                  autocomplete="off"
                  spellcheck="false"
                  placeholder="e.g. mux@leopardscourier.com"
                  required
                />
                <small>The email / username you use to sign in at the Leopards portal.</small>
              </label>

              <label class="settings-field">
                <span>
                  Password
                  <span v-if="passwordSet" class="settings-badge">Saved ✓</span>
                </span>
                <input
                  v-model="password"
                  type="password"
                  autocomplete="new-password"
                  spellcheck="false"
                  :placeholder="passwordSet ? '•••••••• (leave blank to keep the saved password)' : 'Enter the portal password'"
                />
                <small>
                  {{ passwordSet
                    ? 'A password is already saved. Leave this blank to keep it, or type a new one to replace it.'
                    : 'No password saved yet. Enter the Leopards portal password to save it.' }}
                </small>
              </label>

              <div v-if="error" class="settings-msg settings-msg--err" role="alert">{{ error }}</div>
              <div v-if="message" class="settings-msg" :class="`settings-msg--${messageKind}`">{{ message }}</div>

              <div class="settings-actions">
                <button type="submit" class="settings-btn settings-btn--primary" :disabled="saving">
                  {{ saving ? 'Saving…' : 'Save settings' }}
                </button>
                <button type="button" class="settings-btn" :disabled="testing || !passwordSet || !form.portal_username" @click="testConnection">
                  {{ testing ? 'Connecting…' : 'Test connection' }}
                </button>
              </div>
            </form>
          </section>

          <section class="settings-card">
            <div class="settings-card-head">
              <div>
                <h2>Leopards ECOM portal login</h2>
                <p>
                  Separate credentials for the Leopards ECOM Admin portal (ecomadmin.leopardscourier.com),
                  used for ECOM packet and COD lookups. The password is stored encrypted and is never sent
                  back to the browser.
                </p>
              </div>
              <span class="settings-badge" :class="{ 'settings-badge--muted': !ecomPasswordSet }">
                {{ ecomPasswordSet ? 'Password saved' : 'Password not set' }}
              </span>
            </div>

            <form class="settings-form" autocomplete="off" @submit.prevent="saveEcomSettings">
              <label class="settings-field">
                <span>ECOM portal URL</span>
                <input
                  v-model="ecomForm.ecom_url"
                  type="url"
                  inputmode="url"
                  placeholder="https://ecomadmin.leopardscourier.com/"
                  required
                />
                <small>Default Leopards ECOM Admin portal address: https://ecomadmin.leopardscourier.com/</small>
              </label>

              <label class="settings-field">
                <span>Username</span>
                <input
                  v-model="ecomForm.ecom_username"
                  type="text"
                  autocomplete="off"
                  spellcheck="false"
                  placeholder="e.g. your ECOM username"
                  required
                />
                <small>The username you use to sign in at the Leopards ECOM portal.</small>
              </label>

              <label class="settings-field">
                <span>
                  Password
                  <span v-if="ecomPasswordSet" class="settings-badge">Saved ✓</span>
                </span>
                <input
                  v-model="ecomPassword"
                  type="password"
                  autocomplete="new-password"
                  spellcheck="false"
                  :placeholder="ecomPasswordSet ? '•••••••• (leave blank to keep the saved password)' : 'Enter the ECOM portal password'"
                />
                <small>
                  {{ ecomPasswordSet
                    ? 'A password is already saved. Leave this blank to keep it, or type a new one to replace it.'
                    : 'No password saved yet. Enter the Leopards ECOM password to save it.' }}
                </small>
              </label>

              <div v-if="ecomError" class="settings-msg settings-msg--err" role="alert">{{ ecomError }}</div>
              <div v-if="ecomMessage" class="settings-msg" :class="`settings-msg--${ecomMessageKind}`">{{ ecomMessage }}</div>

              <div class="settings-actions">
                <button type="submit" class="settings-btn settings-btn--primary" :disabled="ecomSaving">
                  {{ ecomSaving ? 'Saving…' : 'Save ECOM settings' }}
                </button>
                <button type="button" class="settings-btn" :disabled="ecomTesting || !ecomPasswordSet || !ecomForm.ecom_username" @click="testEcomConnection">
                  {{ ecomTesting ? 'Connecting…' : 'Test ECOM connection' }}
                </button>
              </div>
            </form>
          </section>

          <section class="settings-card">
            <div class="settings-card-head">
              <div>
                <h2>LFS 2.0 portal login</h2>
                <p>
                  Optional dedicated Leopards portal user for LFS 2.0 reports and syncs. It signs in to the
                  Leopards portal URL configured in the Leopards portal login above. The password is stored
                  encrypted and is never sent back to the browser.
                </p>
              </div>
              <span class="settings-badge" :class="{ 'settings-badge--muted': !lfsPasswordSet }">
                {{ lfsPasswordSet ? 'Password saved' : 'Password not set' }}
              </span>
            </div>

            <form class="settings-form" autocomplete="off" @submit.prevent="saveLfsSettings">
              <label class="settings-field">
                <span>LFS username (email)</span>
                <input
                  v-model="lfsForm.lfs_username"
                  type="text"
                  autocomplete="off"
                  spellcheck="false"
                  placeholder="e.g. ashir.riaz or name@leopardscourier.com"
                  required
                />
                <small>The dedicated LFS 2.0 portal user email / username.</small>
              </label>

              <label class="settings-field">
                <span>
                  Password
                  <span v-if="lfsPasswordSet" class="settings-badge">Saved ✓</span>
                </span>
                <input
                  v-model="lfsPassword"
                  type="password"
                  autocomplete="new-password"
                  spellcheck="false"
                  :placeholder="lfsPasswordSet ? '•••••••• (leave blank to keep the saved password)' : 'Enter the LFS portal password'"
                />
                <small>
                  {{ lfsPasswordSet
                    ? 'A password is already saved. Leave this blank to keep it, or type a new one to replace it.'
                    : 'No password saved yet. Enter the LFS portal password to save it.' }}
                </small>
              </label>

              <div v-if="lfsError" class="settings-msg settings-msg--err" role="alert">{{ lfsError }}</div>
              <div v-if="lfsMessage" class="settings-msg" :class="`settings-msg--${lfsMessageKind}`">{{ lfsMessage }}</div>

              <div class="settings-actions">
                <button type="submit" class="settings-btn settings-btn--primary" :disabled="lfsSaving">
                  {{ lfsSaving ? 'Saving…' : 'Save LFS settings' }}
                </button>
                <button type="button" class="settings-btn" :disabled="lfsTesting || !lfsPasswordSet || !lfsForm.lfs_username" @click="testLfsConnection">
                  {{ lfsTesting ? 'Connecting…' : 'Test LFS connection' }}
                </button>
              </div>
            </form>
          </section>

          <div class="settings-grid2">
            <section class="settings-card">
              <div class="settings-card-head">
                <div>
                  <h2>Change my password</h2>
                  <p>Change the password you use to sign in to this portal account.</p>
                </div>
              </div>

              <form class="settings-form" autocomplete="off" @submit.prevent="changePassword">
                <label class="settings-field">
                  <span>Current password</span>
                  <input v-model="currentPassword" type="password" autocomplete="current-password" required />
                </label>
                <label class="settings-field">
                  <span>New password</span>
                  <input v-model="newPassword" type="password" autocomplete="new-password" placeholder="At least 8 characters" required />
                </label>
                <label class="settings-field">
                  <span>Confirm new password</span>
                  <input v-model="confirmPassword" type="password" autocomplete="new-password" required />
                </label>

                <div v-if="passwordError" class="settings-msg settings-msg--err" role="alert">{{ passwordError }}</div>
                <div v-if="passwordMessage" class="settings-msg settings-msg--ok">{{ passwordMessage }}</div>

                <div class="settings-actions">
                  <button type="submit" class="settings-btn settings-btn--primary" :disabled="changingPassword">
                    {{ changingPassword ? 'Updating…' : 'Update password' }}
                  </button>
                </div>
              </form>
            </section>

            <section class="settings-card">
              <div class="settings-card-head">
                <div>
                  <h2>How it works</h2>
                  <p>Good to know before you save the Leopards portal login.</p>
                </div>
              </div>
              <ul class="settings-list">
                <li>The Leopards ERP, Leopards ECOM and LFS 2.0 logins are saved in separate slots on the Laravel backend (passwords encrypted at rest with the application key).</li>
                <li><strong>Test connection</strong> signs in to the Leopards ERP portal with the saved ERP credentials; <strong>Test ECOM connection</strong> signs in to the Leopards ECOM Admin portal with the ECOM credentials; <strong>Test LFS connection</strong> signs in to the Leopards portal with the LFS user.</li>
                <li>The ECOM login is used by the <strong>IP Summary</strong> tab to fetch the fresh Multan (MUX) zone report into the database.</li>
                <li>If a password is left blank while saving, the previously saved password stays unchanged.</li>
                <li>Only administrators can open this Settings page. Members with portal access never see the passwords.</li>
                <li>Keep all logins up to date — future syncs from the Leopards ERP, ECOM or LFS portals will use these saved values.</li>
              </ul>
            </section>
          </div>
        </template>
      </template>
    </main>
  </div>
</template>
