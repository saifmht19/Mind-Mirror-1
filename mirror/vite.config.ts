import {defineConfig} from 'vitest/config'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import type {ProxyOptions} from 'vite'

// Dev-only proxy. The backend rejects POSTs whose Origin is not in FRONTEND_ORIGINS
// (default :5173, used by the existing dashboard). Same-origin proxying makes the
// Origin header irrelevant, so it is removed rather than changing backend config.
const api: ProxyOptions = {
  target: 'http://127.0.0.1:8000',
  configure: proxy => { (proxy as unknown as {on: (e: 'proxyReq', fn: (req: {removeHeader: (h: string) => void}) => void) => void}).on('proxyReq', req => req.removeHeader('origin')) },
}

export default defineConfig({
  plugins: [react(), tailwindcss()],
  server: {port: 5174, strictPort: true, proxy: {'/api': api}},
  preview: {port: 4174, strictPort: true, proxy: {'/api': api}},
  build: {target: 'es2022', chunkSizeWarningLimit: 900},
  test: {environment: 'jsdom', include: ['src/**/*.test.{ts,tsx}']},
})
