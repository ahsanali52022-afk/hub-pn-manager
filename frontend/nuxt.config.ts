// Hub PN Manager — standalone portal for the "all" sheet (Leopards MUX Zone).
//
// Production builds are statically generated (NUXT_APP_BASE_URL=/hub-pn/) and
// embedded in the Logistic Bhubtian hub public folder, so the portal is served
// from https://bhu.twobros.pk/hub-pn/ and calls the same-origin /api proxy
// (the hub worker forwards /api/* to the Laravel API).
//
// Local dev talks straight to the standalone Laravel backend on port 8020.
const baseURL = process.env.NUXT_APP_BASE_URL || '/'

const defaultApiBase =
  process.env.NODE_ENV === 'production' ? '/api' : 'http://127.0.0.1:8020/api'

const defaultHubUrl =
  process.env.NODE_ENV === 'production' ? '/' : 'http://localhost:3010/'

export default defineNuxtConfig({
  compatibilityDate: '2026-12-30',
  ssr: false,
  devtools: { enabled: false },
  css: ['~/assets/css/portal.css', '~/assets/css/app.css'],
  app: {
    baseURL,
    head: {
      title: 'Hub PN Manager — All Sheet',
      htmlAttrs: { lang: 'en' },
      meta: [
        { charset: 'utf-8' },
        { name: 'viewport', content: 'width=device-width, initial-scale=1, viewport-fit=cover' },
        { name: 'theme-color', content: '#1e1b4b' },
        {
          name: 'description',
          content:
            'Hub PN Manager — the All Sheet master table with live Excel formulas, dashboard, INPROCESS COD and Last Activity pivots, import / export and shared publishing.',
        },
        { name: 'application-name', content: 'Hub PN Manager' },
        { name: 'mobile-web-app-capable', content: 'yes' },
        { name: 'apple-mobile-web-app-capable', content: 'yes' },
        { name: 'apple-mobile-web-app-title', content: 'Hub PN Manager' },
      ],
      link: [
        {
          rel: 'icon',
          type: 'image/svg+xml',
          href: `${baseURL}portal/favicon.svg`,
        },
      ],
    },
  },
  runtimeConfig: {
    public: {
      apiBase: process.env.NUXT_PUBLIC_API_BASE || defaultApiBase,
      hubUrl: process.env.NUXT_PUBLIC_HUB_URL || defaultHubUrl,
      appBase: baseURL,
    },
  },
  devServer: {
    port: 3045,
    host: '0.0.0.0',
  },
  vite: {
    build: {
      rollupOptions: {
        output: {
          // Hex chunk hashes: base64url hashes can start with "-" (e.g.
          // -BsoCz_Y.js), which Cloudflare static assets do not serve.
          hashCharacters: 'hex',
        },
      },
    },
  },
  nitro: {
    prerender: {
      concurrency: 1,
    },
  },
})
