import { fileURLToPath, URL } from 'node:url'
import { defineConfig } from 'vite'
import vue from '@vitejs/plugin-vue'

/** In dev, the API runs on its own (npm run dev:server) and vite proxies /api to it. */
const apiPort = process.env.PORT ?? '3000'

export default defineConfig({
  plugins: [vue()],
  resolve: {
    alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) },
  },
  server: {
    port: 5190,
    proxy: { '/api': `http://localhost:${apiPort}` },
  },
})
