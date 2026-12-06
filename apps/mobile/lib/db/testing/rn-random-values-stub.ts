// Vitest alias target for 'react-native-get-random-values' (see vitest.config.ts):
// the real package is Flow source Node cannot parse, and Node already has
// globalThis.crypto.getRandomValues, which is all lib/utils generateId needs.
export {}
