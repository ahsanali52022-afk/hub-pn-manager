import type { AuthUser, LoginResponse, MeResponse } from '~/types'

const TOKEN_KEY = 'hubpn_token'
const SESSION_KEY = 'hubpn_session_token'
const HUB_COOKIE = 'bhubtian_token'

function readCookie(name: string): string | null {
  if (!import.meta.client) return null
  try {
    const parts = document.cookie ? document.cookie.split('; ') : []
    for (const part of parts) {
      const index = part.indexOf('=')
      if (index < 0) continue
      if (part.slice(0, index) === name) {
        return decodeURIComponent(part.slice(index + 1)) || null
      }
    }
  } catch {
    // ignore malformed cookies
  }
  return null
}

function normalizeUser(raw: any): AuthUser {
  return {
    id: Number(raw?.id || 0),
    name: String(raw?.name || ''),
    email: String(raw?.email || ''),
    is_admin: Boolean(raw?.is_admin === true || raw?.is_admin === 1 || raw?.role === 'admin'),
    role: typeof raw?.role === 'string' ? raw.role : undefined,
    permissions: Array.isArray(raw?.permissions) ? raw.permissions : undefined,
  }
}

/**
 * Auth for the standalone portal and the embedded hub build.
 *
 * - Own token: POST /auth/login (standalone Laravel backend or the hub API when
 *   embedded). Stored in localStorage (remember) or sessionStorage.
 * - Embedded at bhu.twobros.pk/hub-pn/: when no own token exists, the hub's
 *   `bhubtian_token` cookie is reused so a signed-in hub member lands directly
 *   in the portal without a second sign-in.
 */
export const useAuth = () => {
  const config = useRuntimeConfig()
  // ApiBase is either a full URL (local dev) or an origin-relative path like
  // /api (embedded build under /hub-pn/). Resolve it against the origin so
  // Nuxt's $fetch never prefixes it with the app baseURL.
  const rawBase = String(config.public.apiBase || '/api').replace(/\/+$/, '')
  const apiBase = /^https?:\/\//i.test(rawBase)
    ? rawBase
    : `${import.meta.client ? window.location.origin : ''}${rawBase.startsWith('/') ? '' : '/'}${rawBase}`

  const token = useState<string | null>('auth.token', () => null)
  const tokenSource = useState<'own' | 'hub' | null>('auth.tokenSource', () => null)
  const user = useState<AuthUser | null>('auth.user', () => null)

  if (import.meta.client && token.value === null) {
    const own = window.localStorage.getItem(TOKEN_KEY) ?? window.sessionStorage.getItem(SESSION_KEY)
    if (own) {
      token.value = own
      tokenSource.value = 'own'
    } else {
      const hub = readCookie(HUB_COOKIE)
      if (hub) {
        token.value = hub
        tokenSource.value = 'hub'
      }
    }
  }

  const isAuthenticated = computed(() => Boolean(token.value))
  const isAdmin = computed(() => Boolean(user.value?.is_admin))

  const initials = computed(() => {
    const name = user.value?.name?.trim() || 'User'
    return name
      .split(/\s+/)
      .slice(0, 2)
      .map(part => part.charAt(0).toUpperCase())
      .join('') || 'U'
  })

  function persistOwnToken(value: string, remember: boolean) {
    if (!import.meta.client) return
    window.localStorage.removeItem(TOKEN_KEY)
    window.sessionStorage.removeItem(SESSION_KEY)
    if (remember) window.localStorage.setItem(TOKEN_KEY, value)
    else window.sessionStorage.setItem(SESSION_KEY, value)
  }

  function clearAuth() {
    token.value = null
    tokenSource.value = null
    user.value = null

    if (import.meta.client) {
      window.localStorage.removeItem(TOKEN_KEY)
      window.sessionStorage.removeItem(SESSION_KEY)
    }
  }

  async function login(email: string, password: string, remember = true): Promise<AuthUser> {
    const response = await $fetch<LoginResponse>(`${apiBase}/auth/login`, {
      method: 'POST',
      body: { email, password },
    })

    token.value = response.token
    tokenSource.value = 'own'
    user.value = normalizeUser(response.user)
    persistOwnToken(response.token, remember)

    return user.value
  }

  async function fetchMe(): Promise<AuthUser | null> {
    if (!token.value) return null

    try {
      const response = await $fetch<MeResponse>(`${apiBase}/auth/me`, {
        headers: { Authorization: `Bearer ${token.value}` },
      })
      user.value = normalizeUser(response.user)
      return user.value
    } catch {
      clearAuth()
      return null
    }
  }

  async function logout(): Promise<void> {
    const source = tokenSource.value

    if (token.value && source === 'own') {
      try {
        await $fetch(`${apiBase}/auth/logout`, {
          method: 'POST',
          headers: { Authorization: `Bearer ${token.value}` },
        })
      } catch {
        // local session is cleared even if the token already expired
      }
    }

    if (source === 'hub' && import.meta.client) {
      // Do not revoke the hub's API token here; just drop the shared cookie.
      document.cookie = `${HUB_COOKIE}=; Max-Age=0; path=/`
    }

    clearAuth()
    await navigateTo('/login')
  }

  return {
    token,
    tokenSource,
    user,
    isAuthenticated,
    isAdmin,
    initials,
    login,
    fetchMe,
    logout,
    clearAuth,
  }
}
