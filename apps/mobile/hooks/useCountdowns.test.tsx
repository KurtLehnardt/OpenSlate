// @vitest-environment jsdom
/**
 * When useCountdowns (#248) reads the time, and in which zone. What is counted
 * is lib/countdowns.test.ts; the query, the bus and midnight are
 * integration/journeys/countdowns.test.tsx. The board clock is the real one.
 */
import { act, createElement } from 'react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { mount } from '../components/testing/mount'
import { countdownWords, type Countdown } from '../lib/countdowns'

const h = vi.hoisted(() => ({
  household: { id: 'h1', settings: {} as object },
  timezone: 'Pacific/Auckland',
  rows: [] as unknown[],
  queryKey: [] as unknown[],
  bounds: { afternoon: '12:00', evening: '17:00' },
}))
vi.mock('react-native', () => ({ AppState: { addEventListener: () => ({ remove: () => undefined }) } }))
vi.mock('@tanstack/react-query', () => ({
  useQuery: (o: { queryKey: unknown[] }) => {
    h.queryKey = o.queryKey
    return { data: h.rows }
  },
  useQueryClient: () => ({}),
}))
vi.mock('../lib/db/client', () => ({}))
// Reaches the Keychain through lib/db/kv; the setting is not read here.
vi.mock('../lib/countdown-store', () => ({}))
vi.mock('../contexts/HouseholdContext', () => ({ useHousehold: () => ({ household: h.household, timezone: h.timezone }) }))
vi.mock('./useSleepSettings', () => ({ useSleepSettings: () => ({ settings: null }) }))
vi.mock('./useTimeBlockBounds', () => ({ useTimeBlockBounds: () => ({ bounds: h.bounds }) }))
const { useCountdowns } = await import('./useCountdowns')

const event = (title: string, start_time: string, end_time: string, over: object = {}) => ({
  id: title, title, start_time, end_time, all_day: false, countdown: true, memberIds: [], exdates: [], recurrence_rule: null, recurrence_parent_id: null, original_start: null, mealType: null, ...over,
})
let items: Countdown[] = []
function Probe() {
  items = useCountdowns()
  return null
}
const says = () => items.map((c) => `${c.title} ${countdownWords(c)}`)

beforeEach(() => {
  vi.useFakeTimers()
  // 01:00 on Tuesday the 15th in Auckland; still Monday the 14th in UTC and in New York.
  vi.setSystemTime(new Date('2026-12-14T12:00:00Z'))
  h.household = { id: 'h1', settings: {} }
})
afterEach(() => vi.useRealTimers())

it("counts from the household's today, not the device's", () => {
  h.rows = [event('Trip', '2026-12-16T09:00:00', '2026-12-16T10:00:00')]
  mount(createElement(Probe))
  expect(says()).toEqual(['Trip tomorrow'])
  expect(h.queryKey).toEqual(['events', 'h1', 'countdowns', '2026-12-15'])
})

it('one that is on now goes at its end, in the household zone, with nobody touching the screen', () => {
  h.rows = [event('Party', '2026-12-14T20:00:00', '2026-12-15T01:20:00')]
  mount(createElement(Probe))
  expect(says()).toEqual(['Party on now'])
  act(() => void vi.advanceTimersByTime(19 * 60_000))
  expect(says()).toEqual(['Party on now'])
  act(() => void vi.advanceTimersByTime(61_000))
  expect(says()).toEqual([])
})

it('reads the time again when the events change, not only when the clock ticks', () => {
  const concert = event('Concert', '2026-12-15T03:00:00', '2026-12-15T04:00:00')
  h.rows = [concert]
  const m = mount(createElement(Probe))
  vi.setSystemTime(new Date('2026-12-14T13:30:00Z')) // 02:30, and no timer has fired
  h.rows = [event('Night feed', '2026-12-15T01:30:00', '2026-12-15T02:00:00'), concert]
  m.rerender(createElement(Probe))
  expect(says()).toEqual(['Concert today', 'Night feed today'])
})

it('computes again for a hidden meal category, and not for any other setting', () => {
  h.rows = [event('Fondue', '2026-12-16T18:00:00', '2026-12-16T19:00:00', { mealType: 'dinner' })]
  const m = mount(createElement(Probe))
  const before = items
  expect(says()).toEqual(['Fondue tomorrow'])
  h.household = { id: 'h1', settings: { other: 1 } }
  m.rerender(createElement(Probe))
  expect(items).toBe(before)
  h.household = { id: 'h1', settings: { meal_plan: { categories: { dinner: { hidden: true } } } } }
  m.rerender(createElement(Probe))
  expect(items).toEqual([])
})

it("counts past what the screen's own filter hides", () => {
  h.rows = [event('Hidden', '2026-12-16T09:00:00', '2026-12-16T10:00:00'), event('Shown', '2026-12-17T09:00:00', '2026-12-17T10:00:00')]
  const visible = (e: { title: string }) => e.title !== 'Hidden'
  function Filtered() {
    items = useCountdowns({ visible })
    return null
  }
  mount(createElement(Filtered))
  expect(says()).toEqual(['Shown in 2 days'])
})
