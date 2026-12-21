import { describe, expect, it, vi } from 'vitest'
import { QueryClient } from '@tanstack/react-query'
import type { ExternalEvent, ExternalEventProvider } from '../lib/external-calendar/types'

// The module pulls in the app's context, database and native calendar; only the prefetch is under test.
const listRange = vi.fn(async () => [])
vi.mock('expo-calendar', () => ({}))
vi.mock('react-native', () => ({ AppState: { addEventListener: () => ({ remove() {} }) } }))
vi.mock('expo-router', () => ({ useFocusEffect: () => {} }))
vi.mock('../contexts/HouseholdContext', () => ({ useHousehold: () => ({}) }))
vi.mock('../lib/db/client', () => ({ getDb: async () => ({}), getRepos: async () => ({ events: { listRange } }) }))
vi.mock('../lib/db/kv', () => ({ KV_KEYS: {}, kvGet: async () => null, kvSet: async () => {} }))
vi.mock('../lib/logger', () => ({ logError: () => {} }))

const { prefetchAdjacentMonths } = await import('./usePrefetchAdjacentMonths')
const { eventsQueryOptions } = await import('./queries/useEventsQuery')
const { providerEventsQuery } = await import('../lib/external-calendar/providers')
const { monthQueryRange, wallClockRange } = await import('../lib/calendar-layout')

const TZ = 'America/Denver'

function fakeProvider(kind: 'device' | 'ics', list: ExternalEventProvider['list']): ExternalEventProvider {
  return { kind, list: vi.fn(list) }
}

const event = (key: string): ExternalEvent => ({
  key,
  sourceKind: 'device',
  sourceId: 'cal',
  sourceName: 'Cal',
  eventId: key,
  title: key,
  start: new Date('2027-01-05T17:00:00Z'),
  end: new Date('2027-01-05T18:00:00Z'),
  allDay: false,
  location: null,
  notes: null,
  color: null,
  memberIds: [],
  readOnly: false,
})

/** The client the app builds (app/_layout.tsx): local data stays fresh until invalidated. */
const appClient = () => new QueryClient({ defaultOptions: { queries: { staleTime: Infinity, retry: 1 } } })

describe('prefetchAdjacentMonths', () => {
  it('fills the exact cache entries the month view reads after moving from December to January', async () => {
    const client = appClient()
    const device = fakeProvider('device', async () => [event('jan')])
    const ics = fakeProvider('ics', async () => [])
    await prefetchAdjacentMonths(client, new Date(2026, 11, 21), 'h1', TZ, [device, ics])

    // What the screen asks for once it shows January (monthQueryRange, then wallClockRange for EventKit).
    const jan = monthQueryRange(new Date(2027, 0, 1))
    expect(client.getQueryData(eventsQueryOptions('h1', TZ, jan.start, jan.end).queryKey)).toEqual([])
    const janExternal = wallClockRange(jan, TZ)!
    expect(client.getQueryData(providerEventsQuery(device, janExternal).queryKey)).toEqual([event('jan')])
    expect(client.getQueryData(providerEventsQuery(ics, janExternal).queryKey)).toEqual([])

    // November too, and nothing else: two months, each read once per provider.
    const nov = wallClockRange(monthQueryRange(new Date(2026, 10, 1)), TZ)!
    expect(client.getQueryData(providerEventsQuery(device, nov).queryKey)).toBeDefined()
    expect(device.list).toHaveBeenCalledTimes(2)
    expect(listRange).toHaveBeenCalledWith('h1', jan.start, jan.end)
  })

  it('does not read a month again while its cached entry is fresh', async () => {
    const client = appClient()
    const device = fakeProvider('device', async () => [])
    await prefetchAdjacentMonths(client, new Date(2026, 11, 1), 'h1', TZ, [device])
    await prefetchAdjacentMonths(client, new Date(2026, 11, 1), 'h1', TZ, [device])
    expect(device.list).toHaveBeenCalledTimes(2)
  })

  it('reads it again once it was invalidated (a write, a settings change: the existing invalidation keys)', async () => {
    const client = appClient()
    const device = fakeProvider('device', async () => [])
    await prefetchAdjacentMonths(client, new Date(2026, 11, 1), 'h1', TZ, [device])
    await client.invalidateQueries({ queryKey: ['external-events'] })
    await prefetchAdjacentMonths(client, new Date(2026, 11, 1), 'h1', TZ, [device])
    expect(device.list).toHaveBeenCalledTimes(4)
  })

  it('never rejects when a provider fails, and the other provider still fills its entry', async () => {
    const client = appClient()
    const broken = fakeProvider('device', async () => {
      throw new Error('EventKit said no')
    })
    const ics = fakeProvider('ics', async () => [])
    await expect(prefetchAdjacentMonths(client, new Date(2026, 11, 1), 'h1', TZ, [broken, ics])).resolves.toBeUndefined()
    const jan = wallClockRange(monthQueryRange(new Date(2027, 0, 1)), TZ)!
    expect(client.getQueryData(providerEventsQuery(ics, jan).queryKey)).toEqual([])
    expect(client.getQueryData(providerEventsQuery(broken, jan).queryKey)).toBeUndefined()
  })
})
