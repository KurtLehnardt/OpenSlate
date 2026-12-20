import { describe, expect, it, vi } from 'vitest'

// providers.ts pulls in the hook's React, context and database imports; only the registry is under test.
vi.mock('expo-calendar', () => ({}))
vi.mock('react-native', () => ({ AppState: { addEventListener: () => ({ remove() {} }) } }))
vi.mock('expo-router', () => ({ useFocusEffect: () => {} }))
vi.mock('../../contexts/HouseholdContext', () => ({ useHousehold: () => ({}) }))
vi.mock('../db/client', () => ({ getDb: async () => ({}) }))
vi.mock('../db/kv', () => ({ KV_KEYS: {}, kvGet: async () => null, kvSet: async () => {} }))
const { EXTERNAL_PROVIDERS, listExternalEvents, useExternalEvents } = await import('./providers')

describe('provider registry (the shared seam)', () => {
  it('is an array that holds the device provider', () => {
    expect(Array.isArray(EXTERNAL_PROVIDERS)).toBe(true)
    expect(EXTERNAL_PROVIDERS.map((p) => p.kind)).toContain('device')
  })

  it('has one provider per kind', () => {
    const kinds = EXTERNAL_PROVIDERS.map((p) => p.kind)
    expect(new Set(kinds).size).toBe(kinds.length)
  })

  it('exports the hook the calendar views consume and a plain list function', () => {
    expect(typeof useExternalEvents).toBe('function')
    expect(typeof listExternalEvents).toBe('function')
  })

  it('lists nothing from an empty registry', async () => {
    const range = { start: new Date('2026-12-01T00:00:00Z'), end: new Date('2026-12-02T00:00:00Z') }
    expect(await listExternalEvents(range, [])).toEqual([])
  })
})
