import { fileURLToPath } from 'node:url'
import { defineConfig, mergeConfig } from 'vitest/config'
import viteConfig from './vite.config.ts'

export default mergeConfig(
  viteConfig,
  defineConfig({
    test: {
      // Client tests run in jsdom; server tests opt into node with `// @vitest-environment node`.
      environment: 'jsdom',
      include: ['src/**/*.test.ts', 'server/**/*.test.ts'],
      root: fileURLToPath(new URL('./', import.meta.url)),
    },
  }),
)
