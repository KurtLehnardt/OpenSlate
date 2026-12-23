import { describe, expect, it, vi } from 'vitest'

// providers.ts pulls in the hook's React, context and database imports; only the registry is under test.
vi.mock('expo-calendar', () => ({}))
vi.mock('react-native', () => ({ AppState: { addEventListener: () => ({ remove() {} }) } }))
vi.mock('expo-router', () => ({ useFocusEffect: () => {} }))
vi.mock('../../contexts/HouseholdContext', () => ({ useHousehold: () => ({}) }))
vi.mock('../db/client', () => ({ getDb: async () => ({}) }))
vi.mock('../db/kv', () => ({ KV_KEYS: {}, kvGet: async () => null, kvSet: async () => {} }))
const { EXTERNAL_PROVIDERS, anyProviderActive, listExternalEvents, routeForExternalEvent, useExternalEvents } = await import('./providers')

describe('provider registry (the shared seam)', () => {
  it('is an array that holds the device provider', () => {
    expect(Array.isArray(EXTERNAL_PROVIDERS)).toBe(true)
    expect(EXTERNAL_PROVIDERS.map((p) => p.kind)).toContain('device')
  })

  it('holds the subscribed-calendar provider next to the device provider, and each routes its own events', () => {
    expect(EXTERNAL_PROVIDERS.map((p) => p.kind)).toEqual(expect.arrayContaining(['device', 'ics']))
    const ics = EXTERNAL_PROVIDERS.find((p) => p.kind === 'ics')!
    expect(typeof ics.isActive).toBe('function')
    expect(ics.routeFor?.({ key: 'ics:s:u:2026-12-01T10:00:00.000Z' } as never)).toBe('/event/external?key=ics%3As%3Au%3A2026-12-01T10%3A00%3A00.000Z')
  })

  it('holds the repeating meals provider (P7), which opens its occurrences on the Meals tab at their week', () => {
    const meals = EXTERNAL_PROVIDERS.find((p) => p.kind === 'meal_series')!
    expect(meals).toBeTruthy()
    expect(typeof meals.isActive).toBe('function')
    expect(routeForExternalEvent({ sourceKind: 'meal_series', eventId: 's1:2027-01-06' } as never)).toBe('/(tabs)/meals?week=2027-01-06')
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

describe('opening an event goes through its own provider (finding 8)', () => {
  const event = (over: Record<string, unknown> = {}) =>
    ({
      key: 'k',
      sourceKind: 'ics',
      sourceId: 's',
      sourceName: 'Subscribed',
      eventId: 'a/b:c',
      title: 'T',
      start: new Date('2026-12-02T10:00:00Z'),
      end: new Date('2026-12-02T11:00:00Z'),
      allDay: false,
      location: null,
      notes: null,
      color: null,
      memberIds: [],
      readOnly: true,
      ...over,
    }) as never

  it('uses the routeFor of the provider of the event kind', () => {
    const ics = { kind: 'ics' as const, list: async () => [], routeFor: (e: { eventId: string }) => `/ics/${e.eventId}` }
    const dev = { kind: 'device' as const, list: async () => [], routeFor: () => '/event/device' }
    expect(routeForExternalEvent(event(), [dev, ics])).toBe('/ics/a/b:c')
    expect(routeForExternalEvent(event({ sourceKind: 'device' }), [dev, ics])).toBe('/event/device')
  })

  it('has no route when the provider has none or is not registered', () => {
    expect(routeForExternalEvent(event(), [{ kind: 'ics', list: async () => [] }])).toBeNull()
    expect(routeForExternalEvent(event(), [])).toBeNull()
  })

  it('the device provider opens the shared event detail with an encoded reference', () => {
    const device = EXTERNAL_PROVIDERS.find((p) => p.kind === 'device')!
    const route = device.routeFor!(event({ sourceKind: 'device', eventId: 'ev:1/x' }))
    expect(route.startsWith('/event/')).toBe(true)
    const ref = decodeURIComponent(route.slice('/event/'.length))
    expect(ref.startsWith('ek:')).toBe(true)
    expect(JSON.parse(ref.slice(3))).toEqual({ e: 'ev:1/x', s: '2026-12-02T10:00:00.000Z' })
  })
})

describe('polling is decided by the providers (finding 10)', () => {
  const p = (kind: 'device' | 'ics', isActive?: () => boolean | Promise<boolean>) => ({ kind, list: async () => [], isActive })
  it('is active when a provider has no isActive check', async () => {
    expect(await anyProviderActive([p('device', () => false), p('ics')])).toBe(true)
  })
  it('is active when only the second provider is, whatever the first says', async () => {
    expect(await anyProviderActive([p('device', async () => false), p('ics', async () => true)])).toBe(true)
  })
  it('is inactive when none is, when there are none, or when the checks fail', async () => {
    expect(await anyProviderActive([p('device', () => false), p('ics', async () => false)])).toBe(false)
    expect(await anyProviderActive([])).toBe(false)
    expect(await anyProviderActive([p('device', () => { throw new Error('x') })])).toBe(false)
  })
})
