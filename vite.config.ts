import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { VitePWA } from 'vite-plugin-pwa'

const previewHost = (globalThis as { process?: { env?: Record<string, string | undefined> } }).process
  ?.env?.PREVIEW_HOST

export default defineConfig({
  plugins: [
    react(),
    VitePWA({
      registerType: 'autoUpdate',
      includeAssets: ['icons/apple-touch-icon.png', 'icons/favicon-32.png'],
      manifest: {
        id: '/',
        name: 'JES Cafe',
        short_name: 'JES Cafe',
        description: 'JES Cafe — take orders, run the kitchen and bill tables in real time.',
        lang: 'en-IN',
        categories: ['business', 'food', 'productivity'],
        theme_color: '#08080a',
        background_color: '#08080a',
        display: 'standalone',
        display_override: ['window-controls-overlay', 'standalone'],
        orientation: 'any',
        start_url: '/',
        scope: '/',
        icons: [
          { src: '/icons/jes-icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
          { src: '/icons/jes-icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
          {
            src: '/icons/jes-maskable-192.png',
            sizes: '192x192',
            type: 'image/png',
            purpose: 'maskable'
          },
          {
            src: '/icons/jes-maskable-512.png',
            sizes: '512x512',
            type: 'image/png',
            purpose: 'maskable'
          }
        ]
      },
      workbox: {
        globPatterns: ['**/*.{js,css,html,png,svg,woff2}'],
        navigateFallback: '/index.html',
        cleanupOutdatedCaches: true,
        // A closed app must never keep an old worker that stops taking alerts:
        // the new worker takes over at once and controls the open page.
        skipWaiting: true,
        clientsClaim: true,
        // phone pop-up notifications live in this small extra script
        importScripts: ['push-sw.js']
      }
    })
  ],
  server: {
    host: '0.0.0.0',
    port: 3000,
    // Hostnames allowed to reach the dev server. Set PREVIEW_HOST when the app
    // is opened through a preview or tunnel hostname that Vite does not own.
    ...(previewHost ? { allowedHosts: [previewHost] } : {})
  }
})
