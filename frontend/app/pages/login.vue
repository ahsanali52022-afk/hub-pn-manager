<script setup lang="ts">
const route = useRoute()
const auth = useAuth()
const config = useRuntimeConfig()

const email = ref('')
const password = ref('')
const remember = ref(true)
const error = ref('')
const submitting = ref(false)

const hubUrl = computed(() => String(config.public.hubUrl || ''))

async function submit() {
  if (submitting.value) return

  error.value = ''
  submitting.value = true

  try {
    await auth.login(email.value.trim(), password.value, remember.value)

    const redirect = typeof route.query.redirect === 'string' && route.query.redirect.startsWith('/')
      ? route.query.redirect
      : '/'

    await navigateTo(redirect)
  } catch (err) {
    error.value = apiErrorMessage(err)
  } finally {
    submitting.value = false
  }
}
</script>

<template>
  <div class="auth-page">
    <div class="auth-shell">
      <section class="auth-info">
        <div class="auth-brand">
          <div class="auth-mark" aria-hidden="true">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
              <path d="M3 21h18" /><path d="M5 21V7l7-4 7 4v14" /><path d="M9 21v-6h6v6" />
            </svg>
          </div>
          <div>
            <div class="auth-brand-title">Hub PN Manager</div>
            <div class="auth-brand-sub">Leopards MUX Zone · All Sheet</div>
          </div>
        </div>

        <div>
          <div class="auth-eyebrow">
            <svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
              <path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z" />
            </svg>
            Operations data portal
          </div>
          <h1>Every shipment.<br><span>One live sheet.</span></h1>
          <p>
            Search, filter and edit the full All Sheet with live Excel formulas, dashboards,
            INPROCESS COD and Last Activity pivots, bulk import / export and shared publishing
            for the whole MUX Zone team.
          </p>
        </div>

        <div class="auth-features">
          <div class="auth-feature">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="11" cy="11" r="7" /><path d="m20 20-3.2-3.2" /></svg>
            <span>255,618 rows · 71 columns · multi-select filters and search</span>
          </div>
          <div class="auth-feature">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M4 19V5" /><path d="M4 19h16" /><path d="m7 15 4-4 3 3 5-6" /></svg>
            <span>Live dashboard, pivots and drill-down reports</span>
          </div>
          <div class="auth-feature">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M12 3v12" /><path d="m7 10 5 5 5-5" /><path d="M5 21h14" /></svg>
            <span>Personal working copy saved on the server, publish changes to everyone</span>
          </div>
        </div>

        <div class="auth-footnote">
          Leopards Courier Service · MUX Zone · Internal operations portal
        </div>
      </section>

      <section class="auth-panel">
        <div class="auth-panel-head">
          <div class="auth-panel-icon" aria-hidden="true">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
              <rect x="4" y="11" width="16" height="10" rx="2" /><path d="M8 11V7a4 4 0 0 1 8 0v4" />
            </svg>
          </div>
          <div>
            <h2>Sign in</h2>
            <p>Use your Hub PN Manager account.</p>
          </div>
        </div>

        <form class="auth-form" @submit.prevent="submit">
          <label class="auth-field">
            <span>Email address</span>
            <input
              v-model="email"
              type="email"
              class="auth-input"
              autocomplete="username"
              placeholder="you@example.com"
              required
              autofocus
            />
          </label>

          <label class="auth-field">
            <span>Password</span>
            <input
              v-model="password"
              type="password"
              class="auth-input"
              autocomplete="current-password"
              placeholder="Enter your password"
              required
            />
          </label>

          <label class="auth-check">
            <input v-model="remember" type="checkbox" />
            <span>Keep me signed in on this device</span>
          </label>

          <div v-if="error" class="auth-error" role="alert">
            <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" style="flex:0 0 auto;margin-top:1px">
              <circle cx="12" cy="12" r="9" /><path d="M12 8v5" /><path d="M12 16h.01" />
            </svg>
            <span>{{ error }}</span>
          </div>

          <button type="submit" class="auth-submit" :disabled="submitting">
            {{ submitting ? 'Signing in…' : 'Sign in securely' }}
          </button>
        </form>

        <div class="auth-note">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
            <path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z" />
          </svg>
          <span>Protected with Laravel Sanctum. When the portal is opened from the Operations Hub (bhu.twobros.pk), your hub sign-in is used automatically.</span>
        </div>

        <div class="auth-footer">
          <span>© 2026 Hub PN Manager</span>
          <span>
            <a v-if="hubUrl" :href="hubUrl">← Operations Hub</a>
            &nbsp;·&nbsp;Developed by TWO BROS
          </span>
        </div>
      </section>
    </div>
  </div>
</template>
