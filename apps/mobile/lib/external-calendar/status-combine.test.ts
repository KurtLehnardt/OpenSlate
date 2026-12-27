/** What useCalendarEvents' `status` says about the external calendars (docs/specs/today-screen.md 3.5). */
import { describe, expect, it, vi } from 'vitest'
import type { Asked } from './providers'
import type { ExternalEvent, ExternalEventProvider } from './types'

vi.mock('expo-calendar', () => ({}))
vi.mock('react-native', () => ({ AppState: { addEventListener: () => ({ remove() {} }) } }))
vi.mock('expo-router', () => ({ useFocusEffect: () => {} }))
vi.mock('../../contexts/HouseholdContext', () => ({ useHousehold: () => ({}) }))
vi.mock('../db/client', () => ({ getDb: async () => ({}), getRepos: async () => ({}) }))
vi.mock('../db/kv', () => ({ KV_KEYS: {}, kvGet: async () => null, kvSet: async () => {} }))
vi.mock('../logger', () => ({ logError: () => {} }))

const { createExternalCombine, createExternalStatusCombine, readSelections } = await import('./providers')
const { markIncomplete } = await import('./merge')
const { MAX_ANSWER_AGE_MS: MAX, POLL_INTERVAL_MS: POLL } = await import('./refresh')
type Results = Parameters<ReturnType<typeof createExternalStatusCombine>>[0]

const event = (eventId: string) => ({ key: eventId, sourceKind: 'ics', eventId, title: eventId, start: new Date(0), end: new Date(1), memberIds: [] }) as unknown as ExternalEvent
const T0 = Date.parse('2026-12-04T09:00:00Z')
const waiting = { data: undefined, isPending: true, isFetching: true, isError: false, dataUpdatedAt: 0 }
const failed = { ...waiting, isPending: false, isFetching: false, isError: true }
const answered = (...events: ExternalEvent[]) => ({ data: events, isPending: false, isFetching: false, isError: false, dataUpdatedAt: T0 })
type Answer = ReturnType<typeof answered>
const reading = (answer: Answer) => ({ ...answer, isFetching: true })
/** A later read failed: TanStack keeps what the one before brought. */
const failedAgain = (answer: Answer) => ({ ...answer, isError: true })
const results = (...list: unknown[]) => list as unknown as Results

describe('createExternalStatusCombine', () => {
  let now = T0
  const create = () => {
    now = T0
    const combine = createExternalStatusCombine(createExternalCombine(() => true), () => now)
    return (list: Results, asked: Partial<Asked> = {}) => combine(list, { polled: true, since: [], ...asked })
  }
  const complete = { pending: false, partial: false }

  it('pending until each provider has answered, with events or with a failure', () => {
    const combine = create()
    const fair = [event('fair')]
    expect(combine(results(waiting, waiting))).toEqual({ events: [], pending: true, partial: false })
    expect(combine(results(answered(...fair), waiting))).toEqual({ events: fair, pending: true, partial: false })
    expect(combine(results(answered(...fair), answered()))).toEqual({ events: fair, ...complete })
  })

  it('pending again for a new range, while the events of the last one are held', () => {
    const combine = create()
    const list = answered(event('fair'))
    expect(combine(results(list, answered())).pending).toBe(false)
    expect(combine(results(waiting, waiting))).toEqual({ events: list.data, ...complete, pending: true })
    expect(combine(results(answered(), answered()))).toEqual({ events: [], ...complete })
  })

  it('the same object while nothing changed, so that nothing is drawn again: a poll that finds the same', () => {
    const combine = create()
    const list = answered(event('fair'))
    const first = combine(results(list, answered()))
    now = T0 + POLL
    expect(combine(results(reading(list), reading(answered())))).toBe(first)
    expect(combine(results({ ...list, dataUpdatedAt: now }, { ...answered(), dataUpdatedAt: now }))).toBe(first)
  })

  it('partial once a provider could not be read, also while it is read again, until it answers', () => {
    const combine = create()
    const fair = answered(event('fair'))
    expect(combine(results(fair, failed))).toEqual({ events: fair.data, ...complete, partial: true })
    expect(combine(results(fair, waiting))).toMatchObject({ pending: true, partial: true })
    expect(combine(results(fair, failed))).toMatchObject({ pending: false, partial: true })
    // At midnight too, in the first read of the new range.
    expect(combine(results(waiting, waiting))).toMatchObject({ pending: true, partial: true })
    expect(combine(results(fair, answered()))).toEqual({ events: fair.data, ...complete })
  })

  it('partial when a list says that something is missing from it, and no longer when the next one does not', () => {
    const combine = create()
    const list = answered()
    markIncomplete(list.data)
    expect(combine(results(list, answered()))).toEqual({ events: [], ...complete, partial: true })
    expect(combine(results(reading(list), answered())).partial).toBe(true)
    expect(combine(results(answered(), answered())).partial).toBe(false)
  })

  it('a failed read leaves the last answer standing until it is too old', () => {
    const combine = create()
    const list = answered(event('fair'))
    now = T0 + MAX
    expect(combine(results(failedAgain(list), answered()))).toEqual({ events: list.data, ...complete })
    now += 1
    expect(combine(results(failedAgain(list), answered()))).toEqual({ events: list.data, ...complete, partial: true })
    expect(combine(results(reading(failedAgain(list)), answered()))).toMatchObject({ partial: true })
  })

  it('pending while an old answer is read again; one that nobody reads again is what there is', () => {
    const combine = create()
    const list = answered(event('fair'))
    now = T0 + MAX
    expect(combine(results(reading(list), answered()))).toEqual({ events: list.data, ...complete })
    now += 1
    expect(combine(results(list, answered()))).toEqual({ events: list.data, ...complete })
    expect(combine(results(reading(list), answered()))).toEqual({ events: list.data, ...complete, pending: true })
    expect(combine(results({ ...list, dataUpdatedAt: now }, answered()))).toEqual({ events: list.data, ...complete })
  })

  it('while nothing polls an answer does not age, but a failed read counts at once: no poll will follow', () => {
    const combine = create()
    const list = answered()
    now = T0 + 38 * 60 * 60_000
    const asked = { polled: false }
    expect(combine(results(reading(list), answered()), asked)).toEqual({ events: [], ...complete })
    expect(combine(results(failedAgain(list), answered()), asked).partial).toBe(true)
    expect(combine(results(reading(failedAgain(list)), answered()), asked).partial).toBe(true)
    expect(combine(results(list, answered()), asked)).toEqual({ events: [], ...complete })
  })

  it.each([true, false])('an answer from before a calendar was turned on is out of date (polled: %s)', (polled) => {
    const combine = create()
    const asked = { polled, since: [T0 + 1, 0] }
    now = T0 + 1000
    expect(combine(results(reading(answered()), reading(answered())), asked)).toMatchObject({ pending: true, partial: false })
    expect(combine(results(failedAgain(answered()), answered()), asked)).toMatchObject({ pending: false, partial: true })
    expect(combine(results({ ...answered(), dataUpdatedAt: T0 + 1 }, answered()), asked)).toEqual({ events: [], ...complete })
    // Only that provider's.
    expect(combine(results({ ...answered(), dataUpdatedAt: T0 + 1 }, reading(answered())), asked)).toEqual({ events: [], ...complete })
  })
})

describe('readSelections', () => {
  const provider = (selection: () => Promise<string>) => ({ kind: 'ics', list: async () => [], selection }) as ExternalEventProvider
  it('says since when a selection is the one it is; one that cannot be read has not changed', async () => {
    let chosen = 'a'
    const providers = [provider(async () => { if (chosen === '?') throw new Error('disk'); return chosen }), { kind: 'meal_series', list: async () => [] } as ExternalEventProvider]
    const first = await readSelections(undefined, providers)
    expect(first).toEqual([{ chosen: 'a', since: 0 }, { chosen: '', since: 0 }])
    expect(await readSelections(first, providers)).toEqual(first)
    chosen = 'a,b'
    const before = Date.now()
    const second = await readSelections(first, providers)
    expect(second).toEqual([{ chosen: 'a,b', since: expect.any(Number) }, first[1]])
    expect(second[0].since).toBeGreaterThanOrEqual(before)
    chosen = '?'
    expect(await readSelections(second, providers)).toEqual(second)
  })
})
