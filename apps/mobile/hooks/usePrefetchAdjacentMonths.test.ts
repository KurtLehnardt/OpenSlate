import { afterEach, describe, expect, it, vi } from 'vitest'
import { QueryClient, QueryObserver, environmentManager } from '@tanstack/react-query'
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
const { POLL_INTERVAL_MS, PREFETCH_GC_TIME_MS } = await import('../lib/external-calendar/refresh')
const { eventsQueryOptions } = await import('./queries/useEventsQuery')
const { providerEventsQuery, screenProviderEventsQuery } = await import('../lib/external-calendar/providers')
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
  afterEach(() => {
    vi.useRealTimers()
    environmentManager.setIsServer(() => typeof window === 'undefined')
  })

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

  it('reads the next month before the previous one, not both at once (ICS expansion blocks the JS thread)', async () => {
    const client = appClient()
    const order: string[] = []
    let release: () => void = () => {}
    const gate = new Promise<void>((resolve) => (release = resolve))
    const device = fakeProvider('device', async (range) => {
      order.push(range.start.getTime() > new Date(2026, 11, 1).getTime() ? 'jan' : 'nov')
      await gate
      return []
    })
    const done = prefetchAdjacentMonths(client, new Date(2026, 11, 21), 'h1', TZ, [device])
    await vi.waitFor(() => expect(order).toEqual(['jan']))
    release()
    await done
    expect(order).toEqual(['jan', 'nov'])
  })

  it('keeps a prefetched month for 6 minutes with no screen on it (app runtime, not the node/server gcTime)', async () => {
    environmentManager.setIsServer(() => false)
    vi.useFakeTimers()
    const client = appClient()
    const device = fakeProvider('device', async () => [event('jan')])
    await prefetchAdjacentMonths(client, new Date(2026, 11, 21), 'h1', TZ, [device])
    const jan = monthQueryRange(new Date(2027, 0, 1))
    const janExternal = wallClockRange(jan, TZ)!
    const externalKey = providerEventsQuery(device, janExternal).queryKey
    const localKey = eventsQueryOptions('h1', TZ, jan.start, jan.end).queryKey

    await vi.advanceTimersByTimeAsync(6 * 60_000)
    expect(client.getQueryData(externalKey)).toEqual([event('jan')])
    expect(client.getQueryData(localKey)).toEqual([])
    await vi.advanceTimersByTimeAsync(60 * 60_000)
    expect(client.getQueryData(externalKey)).toBeUndefined()
  })

  it('a prefetched month shows its cached events at once and is read again when it comes on screen', async () => {
    const client = appClient()
    let version = 'jan-v1'
    const device = fakeProvider('device', async () => [event(version)])
    await prefetchAdjacentMonths(client, new Date(2026, 11, 21), 'h1', TZ, [device])
    version = 'jan-v2' // changed in another app since the prefetch
    const janExternal = wallClockRange(monthQueryRange(new Date(2027, 0, 1)), TZ)!
    // The options the screen's observer uses (useExternalEvents builds them with the same function).
    const observer = new QueryObserver<ExternalEvent[]>(client, screenProviderEventsQuery(device, janExternal))
    expect(observer.getCurrentResult().data).toEqual([event('jan-v1')])
    const unsubscribe = observer.subscribe(() => {})
    await vi.waitFor(() => expect(observer.getCurrentResult().data).toEqual([event('jan-v2')]))
    unsubscribe()
  })

  it('the screen options revalidate (staleTime 0) and keep the month for 45 min', () => {
    const opts = screenProviderEventsQuery(fakeProvider('device', async () => []), wallClockRange(monthQueryRange(new Date(2027, 0, 1)), TZ)!)
    expect(opts.staleTime).toBe(0)
    expect(opts.gcTime).toBe(PREFETCH_GC_TIME_MS)
    expect(eventsQueryOptions('h1', TZ, 'a', 'b').gcTime).toBe(PREFETCH_GC_TIME_MS)
  })

  it('stops after the first month once the screen moved on', async () => {
    const client = appClient()
    let current = true
    const device = fakeProvider('device', async () => {
      current = false
      return []
    })
    await prefetchAdjacentMonths(client, new Date(2026, 11, 21), 'h1', TZ, [device], () => current)
    expect(device.list).toHaveBeenCalledTimes(1)
  })

  describe('wall display flows (45 min retention)', () => {
    const setup = () => {
      environmentManager.setIsServer(() => false)
      vi.useFakeTimers()
      const client = appClient()
      const device = fakeProvider('device', async () => [event('jan')])
      const janRange = wallClockRange(monthQueryRange(new Date(2027, 0, 1)), TZ)!
      const decRange = wallClockRange(monthQueryRange(new Date(2026, 11, 1)), TZ)!
      return { client, device, janKey: providerEventsQuery(device, janRange).queryKey, decKey: providerEventsQuery(device, decRange).queryKey }
    }

    it('left on December for 50 min: January is still cached after the re-read at the gate interval', async () => {
      const { client, device, janKey } = setup()
      await prefetchAdjacentMonths(client, new Date(2026, 11, 21), 'h1', TZ, [device])
      // The hook re-runs its prefetch once PREFETCH_GC_TIME_MS - POLL_INTERVAL_MS has passed (hook gate).
      await vi.advanceTimersByTimeAsync(PREFETCH_GC_TIME_MS - POLL_INTERVAL_MS)
      await prefetchAdjacentMonths(client, new Date(2026, 11, 21), 'h1', TZ, [device])
      await vi.advanceTimersByTimeAsync(10 * 60_000)
      expect(client.getQueryData(janKey)).toEqual([event('jan')])
    })

    it('Dec to Jan then 6 min: December is still cached (no observer left on it)', async () => {
      const { client, device, decKey } = setup()
      const observer = new QueryObserver<ExternalEvent[]>(client, screenProviderEventsQuery(device, wallClockRange(monthQueryRange(new Date(2026, 11, 1)), TZ)!))
      const unsubscribe = observer.subscribe(() => {})
      await vi.advanceTimersByTimeAsync(10)
      unsubscribe() // the screen moved to January
      await vi.advanceTimersByTimeAsync(6 * 60_000)
      expect(client.getQueryData(decKey)).toEqual([event('jan')])
    })
  })
})
