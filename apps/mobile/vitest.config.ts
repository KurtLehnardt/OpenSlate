import { resolve } from 'node:path'
import { defineConfig } from 'vitest/config'

// Tests live under lib/, hooks/ and components/ (never app/: expo-router treats every file there as a route).
export default defineConfig({
  test: {
    // lib/utils imports this React Native polyfill, which Node cannot parse; any test that
    // reaches a repository (generateId) would otherwise fail to load.
    alias: {
      'react-native-get-random-values': resolve(import.meta.dirname, 'lib/db/testing/rn-random-values-stub.ts'),
    },
    environment: 'node',
    include: [
      'lib/**/*.test.{ts,tsx}',
      'hooks/**/*.test.{ts,tsx}',
      'components/**/*.test.{ts,tsx}',
    ],
  },
})
