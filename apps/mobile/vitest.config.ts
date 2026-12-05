import { defineConfig } from 'vitest/config'

// Tests live under lib/, hooks/ and components/ (never app/: expo-router treats every file there as a route).
export default defineConfig({
  test: {
    environment: 'node',
    include: [
      'lib/**/*.test.{ts,tsx}',
      'hooks/**/*.test.{ts,tsx}',
      'components/**/*.test.{ts,tsx}',
    ],
  },
})
