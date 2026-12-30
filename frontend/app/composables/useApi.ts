export const useApi = () => {
  const config = useRuntimeConfig()
  const rawBase = String(config.public.apiBase || '/api').replace(/\/+$/, '')
  const apiBase = /^https?:\/\//i.test(rawBase)
    ? rawBase
    : `${import.meta.client ? window.location.origin : ''}${rawBase.startsWith('/') ? '' : '/'}${rawBase}`
  const { token, clearAuth } = useAuth()

  const apiFetch = $fetch.create({
    baseURL: apiBase,
    onRequest({ options }) {
      const headers = new Headers(options.headers)
      headers.set('Accept', 'application/json')

      if (token.value) {
        headers.set('Authorization', `Bearer ${token.value}`)
      }

      options.headers = headers
    },
    onResponseError({ response }) {
      if (response.status === 401) {
        clearAuth()

        if (import.meta.client && window.location.pathname.replace(/\/$/, '').split('/').pop() !== 'login') {
          const base = String(config.app.baseURL || '/')
          window.location.assign(`${base}login/`)
        }
      }
    },
  })

  return { apiBase, apiFetch }
}
