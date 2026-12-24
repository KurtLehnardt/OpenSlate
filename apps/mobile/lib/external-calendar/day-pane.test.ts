/**
 * useExternalEvents across a range change. useQueries gives every new key a new
 * observer (TanStack queriesObserver), so a query's placeholderData never saw
 * the last range's data there: after December to January the month grid's
 * EventKit and ICS events, and the split view's day pane's (December 22
 * selected), dropped out until the new range answered. The hook now keeps each
 * provider's last list while its query for the new range is pending
 * (createExternalCombine).
 *
 * These drive a QueriesObserver with the hook's own queries and combine, the
 * way useQueries does: setQueries on a range change, and the result it renders
 * from getOptimisticResult. (The hook itself cannot be rendered under vitest
 * here: @tanstack/react-query resolves the repository root's React, not the
 * app's.)
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { QueriesObserver, QueryClient, environmentManager } from '@tanstack/react-query'
import type { ExternalEvent, ExternalEventProvider } from './types'

vi.mock('expo-calendar', () => ({}))
vi.mock('react-native', () => ({ AppState: { addEventListener: () => ({ remove() {} }) } }))
vi.mock('expo-router', () => ({ useFocusEffect: () => {} }))
vi.mock('../../contexts/HouseholdContext', () => ({ useHousehold: () => ({}) }))
vi.mock('../db/client', () => ({ getDb: async () => ({}), getRepos: async () => ({}) }))
vi.mock('../db/kv', () => ({ KV_KEYS: {}, kvGet: async () => null, kvSet: async () => {} }))
vi.mock('../logger', () => ({ logError: () => {} }))

const { createExternalCombine, externalEventsQueries } = await import('./providers')
const { POLL_INTERVAL_MS } = await import('./refresh')

type Range = { start: Date; end: Date }
type Kind = 'device' | 'ics'

const DEC: Range = { start: new Date('2026-11-24T07:00:00Z'), end: new Date('2027-01-07T07:00:00Z') }
const JAN: Range = { start: new Date('2026-12-25T07:00:00Z'), end: new Date('2027-02-07T07:00:00Z') }
const DAY: Range = { start: new Date('2026-12-15T07:00:00Z'), end: new Date('2026-12-24T07:00:00Z') }

const ev = (kind: Kind, id: string, iso: string): ExternalEvent => ({
  key: `${kind}:cal:${id}:${iso}`,
  sourceKind: kind,
  sourceId: 'cal',
  sourceName: 'Cal',
  eventId: id,
  title: id,
  start: new Date(iso),
  end: new Date(new Date(iso).getTime() + 3600_000),
  allDay: false,
  location: null,
  notes: null,
  color: null,
  memberIds: [],
  readOnly: kind === 'ics',
})

const DEC22_DEVICE = ev('device', 'dentist', '2026-12-22T17:00:00.000Z')
const DEC22_ICS = ev('ics', 'school', '2026-12-22T15:00:00.000Z')

const keyOf = (kind: string, range: Range) => `${kind}:${range.start.toISOString()}:${range.end.toISOString()}`

/** Two providers whose reads answer when the test says so (unset: never). */
function providers() {
  const answers = new Map<string, Promise<ExternalEvent[]>>()
  const calls: string[] = []
  const make = (kind: Kind): ExternalEventProvider => ({
    kind,
    list: (range) => {
      calls.push(keyOf(kind, range))
      return answers.get(keyOf(kind, range)) ?? new Promise(() => {})
    },
  })
  const deferred = (kind: Kind, range: Range) => {
    let answer: (events: ExternalEvent[]) => void = () => {}
    let fail: (error: Error) => void = () => {}
    answers.set(keyOf(kind, range), new Promise<ExternalEvent[]>((resolve, reject) => ((answer = resolve), (fail = reject))))
    return { answer, fail }
  }
  const answered = (kind: Kind, range: Range, events: ExternalEvent[]) => answers.set(keyOf(kind, range), Promise.resolve(events))
  return { list: [make('device'), make('ics')], calls, deferred, answered }
}

/** One useExternalEvents instance, as useQueries runs it. */
function instance(client: QueryClient, list: ExternalEventProvider[], range: Range | null, staleTime?: number) {
  let current = range
  const combine = createExternalCombine(() => current !== null)
  const queries = () => externalEventsQueries(current, staleTime, list).map((q) => client.defaultQueryOptions(q as never))
  const observer = new QueriesObserver<ExternalEvent[]>(client, queries(), { combine } as never)
  const unsubscribe = observer.subscribe(() => {})
  return {
    /** What the hook returns on its next render. */
    events: () => observer.getOptimisticResult(queries(), combine as never)[1]() as unknown as ExternalEvent[],
    setRange: (next: Range | null) => {
      current = next
      observer.setQueries(queries(), { combine } as never)
    },
    unsubscribe,
  }
}

const settle = () => new Promise((r) => setTimeout(r, 0))

const clients: QueryClient[] = []
function client() {
  environmentManager.setIsServer(() => false)
  const made = new QueryClient({ defaultOptions: { queries: { staleTime: Infinity, retry: 1 } } })
  clients.push(made)
  return made
}

afterEach(() => {
  environmentManager.setIsServer(() => typeof window === 'undefined')
  // A cleared client drops its garbage-collection timers (45 minutes each).
  for (const made of clients.splice(0)) made.clear()
})

describe('useExternalEvents across a range change', () => {
  it("the day pane keeps the selected day's device and ICS events while the day's own reads are pending", async () => {
    const p = providers()
    p.answered('device', DEC, [DEC22_DEVICE])
    p.answered('ics', DEC, [DEC22_ICS])
    const device = p.deferred('device', DAY)
    const ics = p.deferred('ics', DAY)
    const pane = instance(client(), p.list, DEC)
    await vi.waitFor(() => expect(pane.events()).toEqual([DEC22_ICS, DEC22_DEVICE]))

    // December to January: January does not cover December 22, so the pane reads the day on its own.
    pane.setRange(DAY)
    // Before: [] (each new key got a new observer, with no previous data).
    expect(pane.events()).toEqual([DEC22_ICS, DEC22_DEVICE])

    // One provider answers: its new list, with the other's last list while that one is still pending.
    device.answer([DEC22_DEVICE])
    await settle()
    expect(pane.events()).toEqual([DEC22_ICS, DEC22_DEVICE])
    ics.answer([])
    await vi.waitFor(() => expect(pane.events()).toEqual([DEC22_DEVICE]))
    pane.unsubscribe()
  })

  it("the month grid keeps December's events while January is read", async () => {
    const p = providers()
    p.answered('device', DEC, [DEC22_DEVICE])
    p.answered('ics', DEC, [])
    const device = p.deferred('device', JAN)
    const icsJan = p.deferred('ics', JAN)
    const grid = instance(client(), p.list, DEC)
    await vi.waitFor(() => expect(grid.events()).toEqual([DEC22_DEVICE]))
    grid.setRange(JAN)
    expect(grid.events()).toEqual([DEC22_DEVICE])
    const jan5 = ev('device', 'jan5', '2027-01-05T17:00:00.000Z')
    device.answer([jan5])
    await vi.waitFor(() => expect(grid.events()).toEqual([jan5]))
    // The other provider's read is answered too: an unanswered one holds its 10 s timeout timer past the test.
    icsJan.answer([])
    grid.unsubscribe()
  })

  it('drops a provider whose read for the new range failed, and holds nothing once there is no range', async () => {
    const p = providers()
    p.answered('device', DEC, [DEC22_DEVICE])
    p.answered('ics', DEC, [DEC22_ICS])
    const device = p.deferred('device', DAY)
    p.answered('ics', DAY, [DEC22_ICS])
    const pane = instance(client(), p.list, DEC)
    await vi.waitFor(() => expect(pane.events()).toHaveLength(2))
    pane.setRange(DAY)
    device.fail(new Error('EventKit said no'))
    await vi.waitFor(() => expect(pane.events()).toEqual([DEC22_ICS]))

    pane.setRange(null)
    expect(pane.events()).toEqual([])
    pane.unsubscribe()
  })

  it("the pane joins the month's entries without reading the month again (staleTime POLL_INTERVAL_MS)", async () => {
    const p = providers()
    p.answered('device', JAN, [])
    p.answered('ics', JAN, [])
    p.answered('device', DAY, [DEC22_DEVICE])
    p.answered('ics', DAY, [])
    const qc = client()
    // January on screen; the pane on December 22's own range.
    const screen = instance(qc, p.list, JAN)
    const pane = instance(qc, p.list, DAY, POLL_INTERVAL_MS)
    await vi.waitFor(() => expect(pane.events()).toEqual([DEC22_DEVICE]))
    const monthReads = () => p.calls.filter((c) => c === keyOf('device', JAN)).length
    expect(monthReads()).toBe(1)
    // A day inside January is selected: the pane now observes January's entries, which the screen just read.
    pane.setRange(JAN)
    await settle()
    // With staleTime 0 (the screen's), this was 2: the month read again, ICS expansion included.
    expect(monthReads()).toBe(1)
    screen.unsubscribe()
    pane.unsubscribe()
  })
})

describe('createExternalCombine', () => {
  const result = (data: ExternalEvent[] | undefined, isPending = data === undefined) => ({ data, isPending })

  it('merges only when a provider list changed, not on a fetch-state change', () => {
    const combine = createExternalCombine(() => true)
    const device = [DEC22_DEVICE]
    const ics = [DEC22_ICS]
    const first = combine([result(device), result(ics)])
    expect(first).toEqual([DEC22_ICS, DEC22_DEVICE])
    // The same lists again (TanStack calls combine when only isFetching changed): the same array, no new merge.
    expect(combine([result(device), result(ics)])).toBe(first)
    expect(combine([result(device), result([])])).toEqual([DEC22_DEVICE])
  })

  it('treats a new empty list as no change (a provider with nothing to show answers a new [] each read)', () => {
    const combine = createExternalCombine(() => true)
    const device = [DEC22_DEVICE]
    const first = combine([result(device), result([]), result([])])
    expect(combine([result(device), result([]), result([])])).toBe(first)
    // A list that goes from empty to holding an event is a change.
    expect(combine([result(device), result([DEC22_ICS]), result([])])).not.toBe(first)
  })
})

describe('a revalidation that reads the same events keeps the cached array (PR #332 review, B1)', () => {
  it('keeps the same list, so the combine does not merge again, and takes a changed one', async () => {
    const c = client()
    const p = providers()
    // Equal content, new objects and new Dates on every read.
    let title = 'dentist'
    const read = () => [{ ...DEC22_DEVICE, title, start: new Date(DEC22_DEVICE.start), end: new Date(DEC22_DEVICE.end) }]
    p.list[0] = { kind: 'device', list: async () => read() }
    p.answered('ics', DEC, [])
    const view = instance(c, p.list, DEC)
    await settle()
    const first = view.events()
    expect(first.map((e) => e.title)).toEqual(['dentist'])

    await c.refetchQueries({ queryKey: ['external-events'] })
    await settle()
    expect(view.events()).toBe(first)

    title = 'dentist (moved)'
    await c.refetchQueries({ queryKey: ['external-events'] })
    await settle()
    expect(view.events().map((e) => e.title)).toEqual(['dentist (moved)'])
    view.unsubscribe()
  })
})
