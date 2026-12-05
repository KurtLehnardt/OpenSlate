import { defineConfig } from 'vitest/config'

// Tests live under lib/ (never app/: expo-router treats every file there as a route).
export default defineConfig({
  test: {
    environment: 'node',
    include: ['lib/**/*.test.ts'],
  },
})
