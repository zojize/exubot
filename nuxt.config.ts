import path from 'node:path'
import process from 'node:process'
import { pwa } from './app/config/pwa'
import { appDescription } from './app/constants/index'

const publicReference = process.env.EXUBOT_PUBLIC_REFERENCE === 'true'
const privateDashboard = !publicReference && process.env.EXUBOT_PRIVATE_DASHBOARD === 'true'

const referenceLocales = ['zh-CN', 'en-US', 'en-GB']
const referenceRoutes = ['/commands', '/api/discord/reference']

export default defineNuxtConfig({
  modules: [
    'nuxt-discord',
    '@vueuse/nuxt',
    '@unocss/nuxt',
    '@pinia/nuxt',
    '@nuxtjs/color-mode',
    '@vite-pwa/nuxt',
    '@nuxt/eslint',
  ],

  // apparently this cause issues
  devtools: false,

  app: {
    head: {
      viewport: 'width=device-width,initial-scale=1',
      link: [
        { rel: 'icon', href: '/favicon.ico', sizes: 'any' },
        { rel: 'icon', type: 'image/svg+xml', href: '/nuxt.svg' },
        { rel: 'apple-touch-icon', href: '/apple-touch-icon.png' },
      ],
      meta: [
        { name: 'viewport', content: 'width=device-width, initial-scale=1' },
        { name: 'description', content: appDescription },
        { name: 'apple-mobile-web-app-status-bar-style', content: 'black-translucent' },
        { name: 'theme-color', media: '(prefers-color-scheme: light)', content: 'white' },
        { name: 'theme-color', media: '(prefers-color-scheme: dark)', content: '#222222' },
      ],
    },
  },

  colorMode: {
    classSuffix: '',
  },

  alias: {
    'prts-widgets': path.resolve(__dirname, 'deps/prts-widgets/src'),
  },

  build: {
    transpile: [/mooncell-widget/],
  },

  future: {
    compatibilityVersion: 4,
  },

  experimental: {
    // when using generate, payload js assets included in sw precache manifest
    // but missing on offline, disabling extraction it until fixed
    payloadExtraction: false,
    renderJsonPayloads: true,
    typedPages: true,
  },

  compatibilityDate: '2024-08-14',

  nitro: {
    esbuild: {
      options: {
        target: 'esnext',
      },
    },
    hooks: {
      'prerender:generate': function (page) {
        if (!publicReference)
          return
        // Static hosts need a distinct file for each localized Nitro response.
        const [route, locale] = page.route.split('?locale=')
        if (!route || !referenceRoutes.includes(route))
          return
        if (locale && referenceLocales.includes(locale)) {
          page.route = `${route}/${locale}`
          page.fileName = route === '/commands'
            ? `${page.route}/index.html`
            : `${route}-${locale}.json`
        }
        if (route === '/commands' && page.contents) {
          page.contents = page.contents
            .replace(/href="\?locale=([\w-]+)"/g, 'href="/commands/$1/"')
            .replace(/<a href="\/commands"([^>]*)>Default<\/a>/, locale === 'zh-CN'
              ? ''
              : '<a href="/commands/" lang="zh-CN"$1>简体中文</a>')
        }
      },
    },
    prerender: {
      crawlLinks: false,
      routes: privateDashboard
        ? []
        : ['/'],
      ...(publicReference && { failOnError: true }),
    },
  },

  typescript: {
    // Both contexts import the prts-widgets sources through Nitro's generated types.
    tsConfig: {
      compilerOptions: { noUncheckedIndexedAccess: false },
    },
    serverTsConfig: {
      compilerOptions: { noUncheckedIndexedAccess: false },
      include: ['../discord/**/*.ts'],
    },
  },

  hooks: {
    'nitro:config': function (config) {
      if (!publicReference)
        return
      // Only this public, static deployment can prerender the reference.
      config.routeRules ??= {}
      for (const route of referenceRoutes) {
        config.routeRules[route] = { ...config.routeRules[route], prerender: true }
        for (const locale of referenceLocales)
          config.prerender?.routes?.push(`${route}?locale=${locale}`)
      }
    },
  },

  discord: {
    autoStart: !publicReference,
    dashboard: privateDashboard,
    health: privateDashboard,
    gatewayTimeout: privateDashboard ? 120_000 : 0,
    reference: publicReference
      ? { access: 'public', showAdminLink: false }
      : false,
    watch: {
      enabled: true,
      sync: false,
    },
  },

  eslint: {
    config: {
      standalone: false,
      nuxt: {
        sortConfigKeys: true,
      },
    },
  },

  pwa: privateDashboard
    ? { disable: true }
    : pwa,
})
