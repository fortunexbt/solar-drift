import { defineConfig } from 'vitest/config'

export default defineConfig({
  // Relative assets keep the build portable between the domain root and a GitHub Pages project path.
  base: './',
  build: { target: 'es2022' },
  server: { open: false },
  test: {
    environment: 'node',
    include: ['src/**/*.test.ts'],
    testTimeout: 60_000,
  },
})
