/**
 * useCalendarDisplay (#254) with the real query client (here because this project has one copy of React for it):
 * a change shows at once and never loses the rest.
 */
import { act, createElement } from 'react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { mount } from '../../components/testing/mount'
import type { CalendarDisplay } from '../../lib/calendar-display'

// The store itself is lib/calendar-display-store.test.ts; here it is one value in memory, written a tick late.
const h = vi.hoisted(() => ({ stored: null as unknown as CalendarDisplay }))
vi.mock('../../lib/db/client', () => ({ getDb: async () => ({}) }))
vi.mock('../../lib/calendar-display-store', () => ({
  loadCalendarDisplay: async () => h.stored,
  saveCalendarDisplay: async (_d: unknown, next: CalendarDisplay) => {
    h.stored = next
  },
}))

const { useCalendarDisplay, useSetCalendarDisplay } = await import('../../hooks/useCalendarDisplay')

let client: QueryClient
beforeEach(() => {
  h.stored = { weekStart: null, dimPast: false, shadeWeekends: false }
  client = new QueryClient({ defaultOptions: { queries: { staleTime: Infinity, gcTime: Infinity, retry: false } } })
})
afterEach(() => client.clear())

let seen: ReturnType<typeof useCalendarDisplay>
let set: ReturnType<typeof useSetCalendarDisplay>
function Reader() {
  seen = useCalendarDisplay()
  return null
}
function Writer() {
  set = useSetCalendarDisplay()
  return null
}
const app = (...parts: (() => null)[]) => mount(createElement(QueryClientProvider, { client }, ...parts.map((p, i) => createElement(p, { key: i }))))
/** Until the query client has told the reader that the read is done (it batches on a timer, so one tick can be early). */
const read = () => vi.waitFor(async () => {
  await act(() => new Promise<void>((r) => setTimeout(r, 0)))
  expect(seen.loaded).toBe(true)
})

it('reads what is stored, and says when it has', async () => {
  h.stored = { weekStart: 1, dimPast: true, shadeWeekends: false }
  app(Reader)
  expect(seen).toEqual({ weekStart: null, dimPast: false, shadeWeekends: false, loaded: false })
  await read()
  expect(seen).toEqual({ weekStart: 1, dimPast: true, shadeWeekends: false, loaded: true })
})

it('two changes in a row both stay, on screen and in the database', async () => {
  app(Reader, Writer)
  await read()
  await act(async () => {
    await Promise.all([set({ dimPast: true }), set({ shadeWeekends: true })])
  })
  await vi.waitFor(async () => {
    await act(() => new Promise<void>((r) => setTimeout(r, 0)))
    expect(seen).toMatchObject({ dimPast: true, shadeWeekends: true })
  })
  expect(seen).toMatchObject({ dimPast: true, shadeWeekends: true })
  expect(h.stored).toEqual({ weekStart: null, dimPast: true, shadeWeekends: true })
})

it('a change before anything was read keeps what is stored', async () => {
  h.stored = { weekStart: 6, dimPast: true, shadeWeekends: false }
  app(Writer)
  await act(async () => set({ shadeWeekends: true }))
  expect(h.stored).toEqual({ weekStart: 6, dimPast: true, shadeWeekends: true })
})
