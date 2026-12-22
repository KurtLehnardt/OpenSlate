/**
 * The split view's day pane across a month change (December to January with
 * December 22 selected). January's range does not cover the selected day, so
 * the pane reads that day on its own. The screen now points the pane's external
 * observer at the month's entries while the month covers the day, so the move
 * keeps the day's EventKit and ICS events as placeholder data until the day's
 * own read answers; from an observer with no data the pane showed none of them
 * for as long as that read took.
 */
import { describe, expect, it, vi } from 'vitest'
import { QueryClient, QueryObserver } from '@tanstack/react-query'
import type { ExternalEvent, ExternalEventProvider } from './types'

vi.mock('expo-calendar', () => ({}))
vi.mock('react-native', () => ({ AppState: { addEventListener: () => ({ remove() {} }) } }))
vi.mock('expo-router', () => ({ useFocusEffect: () => {} }))
vi.mock('../../contexts/HouseholdContext', () => ({ useHousehold: () => ({}) }))
vi.mock('../db/client', () => ({ getDb: async () => ({}), getRepos: async () => ({}) }))
vi.mock('../db/kv', () => ({ KV_KEYS: {}, kvGet: async () => null, kvSet: async () => {} }))
vi.mock('../logger', () => ({ logError: () => {} }))

const { screenProviderEventsQuery } = await import('./providers')
const { monthQueryRange, selectedDayQueryRange, wallClockRange } = await import('../calendar-layout')

const TZ = 'America/Denver'

const dec22: ExternalEvent = {
  key: 'device:cal:e1:2026-12-22T17:00:00.000Z',
  sourceKind: 'device',
  sourceId: 'cal',
  sourceName: 'Cal',
  eventId: 'e1',
  title: 'e1',
  start: new Date('2026-12-22T17:00:00Z'),
  end: new Date('2026-12-22T18:00:00Z'),
  allDay: false,
  location: null,
  notes: null,
  color: null,
  memberIds: [],
  readOnly: false,
}

describe('day pane external events across a month change', () => {
  it('January does not cover December 22, so the pane reads the day on its own', () => {
    const jan = monthQueryRange(new Date(2027, 0, 1))
    expect(selectedDayQueryRange(new Date(2026, 11, 22), monthQueryRange(new Date(2026, 11, 1)))).toBeNull()
    expect(selectedDayQueryRange(new Date(2026, 11, 22), jan)).not.toBeNull()
  })

  it("keeps the month's events for the day while the day's own read is under way", async () => {
    const client = new QueryClient({ defaultOptions: { queries: { staleTime: Infinity, retry: 1 } } })
    let answerDay: (events: ExternalEvent[]) => void = () => {}
    const provider: ExternalEventProvider = {
      kind: 'device',
      list: vi.fn(async (range) =>
        range.end.getTime() - range.start.getTime() > 20 * 86_400_000 ? [dec22] : new Promise<ExternalEvent[]>((r) => (answerDay = r))
      ),
    }
    const decRange = wallClockRange(monthQueryRange(new Date(2026, 11, 1)), TZ)!
    const dayRange = wallClockRange(selectedDayQueryRange(new Date(2026, 11, 22), monthQueryRange(new Date(2027, 0, 1)))!, TZ)!

    // While December is on screen the pane observes December's entry (the screen's own observer filled it).
    const pane = new QueryObserver<ExternalEvent[]>(client, screenProviderEventsQuery(provider, decRange))
    const unsubscribe = pane.subscribe(() => {})
    await vi.waitFor(() => expect(pane.getCurrentResult().data).toEqual([dec22]))

    // January: the pane moves to the day's own range.
    pane.setOptions(screenProviderEventsQuery(provider, dayRange))
    const during = pane.getCurrentResult()
    expect(during.isPlaceholderData).toBe(true)
    expect(during.data).toEqual([dec22])

    await vi.waitFor(() => expect(provider.list).toHaveBeenCalledTimes(2))
    answerDay([dec22])
    await vi.waitFor(() => expect(pane.getCurrentResult().isPlaceholderData).toBe(false))
    expect(pane.getCurrentResult().data).toEqual([dec22])
    unsubscribe()
  })

  it('from an observer with no range (the old wiring) the pane has nothing until the read answers', () => {
    const client = new QueryClient({ defaultOptions: { queries: { staleTime: Infinity, retry: 1 } } })
    const provider: ExternalEventProvider = { kind: 'device', list: vi.fn(() => new Promise<ExternalEvent[]>(() => {})) }
    const dayRange = wallClockRange(selectedDayQueryRange(new Date(2026, 11, 22), monthQueryRange(new Date(2027, 0, 1)))!, TZ)!
    // The old wiring's disabled observer (providers.ts, a null range): no data, previous data kept as placeholder.
    const pane = new QueryObserver<ExternalEvent[]>(client, {
      ...screenProviderEventsQuery(provider, dayRange),
      queryKey: ['external-events', 'none', 'device'] as unknown as [string, number, number, string],
      queryFn: async (): Promise<ExternalEvent[]> => [],
      enabled: false,
    })
    const unsubscribe = pane.subscribe(() => {})
    pane.setOptions(screenProviderEventsQuery(provider, dayRange))
    expect(pane.getCurrentResult().data).toBeUndefined()
    unsubscribe()
  })
})
