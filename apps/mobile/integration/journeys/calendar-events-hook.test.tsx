/**
 * useCalendarEvents with a second screen mounted at the same time as the calendar (docs/specs/today-screen.md 10):
 * one cache, and no calendar read twice. The second screen stands in the countdown band's place, inside the real
 * app, so it has the real providers, queries and repositories.
 */
import { act, type ComponentType } from 'react'
import { beforeEach, expect, it, vi } from 'vitest'
import type { CalendarEventsOptions } from '../../hooks/useCalendarEvents'
import { seedEverything, withDeviceCalendar } from '../dataflow/fixture'
import { renderApp, type App } from '../harness/app'

const h = vi.hoisted(() => ({ Second: null as null | ComponentType }))
vi.mock('../../components/calendar/CountdownBand', async () => {
  const { createElement } = await import('react')
  return { CountdownBand: () => (h.Second ? createElement(h.Second) : null) }
})

let nextDay = 9
beforeEach(() => {
  h.Second = null
  nextDay = 9
})

/** Mounts a second reader of December (the month the calendar shows) and returns what it last saw. */
async function secondScreen(app: App, options: CalendarEventsOptions = {}) {
  const { useCalendarEvents } = await import('../../hooks/useCalendarEvents')
  const { monthQueryRange } = await import('../../lib/calendar-layout')
  const { POLL_INTERVAL_MS } = await import('../../lib/external-calendar/refresh')
  const range = monthQueryRange(new Date())
  const seen: { titles: string[] | undefined; mounted: boolean } = { titles: undefined, mounted: false }
  h.Second = function SecondScreen() {
    const { events } = useCalendarEvents(range, { staleTime: POLL_INTERVAL_MS, ...options })
    seen.titles = events?.map((e) => e.title)
    seen.mounted = true
    return null
  }
  // Any render of the calendar draws it: choose another day.
  nextDay += 1
  await app.press(new RegExp(`^December ${nextDay}, `))
  expect(seen.mounted).toBe(true)
  return seen
}

/** The key of every read that starts from now on. */
function readsFrom(app: App): string[] {
  const reads: string[] = []
  for (const client of app.natives.queryClients) {
    client.getQueryCache().subscribe((e) => {
      if (e.type === 'updated' && e.action.type === 'fetch') reads.push(e.query.queryKey.join(' '))
    })
  }
  return reads
}

/** A row everywhere, with the iPad's own calendar turned on. */
const launch = () =>
  renderApp({
    seed: async (ctx) => {
      await seedEverything(ctx)
      const { patchDeviceSettings } = await import('../../lib/external-calendar/device/settings')
      await patchDeviceSettings(ctx.driver, { selected: ['ek-work'] })
    },
    natives: withDeviceCalendar,
  })

async function appState(app: App, state: 'active' | 'background') {
  await act(async () => {
    app.natives.appState.current = state
    for (const listener of [...app.natives.appState.listeners]) listener(state)
  })
  await app.waitForIdle()
}

it('it sees everything the calendar shows, and reads nothing again', async () => {
  const app = await launch()
  await app.advance(10_000)
  const reads = readsFrom(app)
  const seen = await secondScreen(app)
  expect(seen.titles).toEqual(expect.arrayContaining(['Soccer', 'Piano recital', 'Dentist', 'Book fair', 'Bake sale']))
  expect(seen.titles!.filter((t) => t === 'Dentist')).toHaveLength(1)
  expect(reads).toEqual([])
  // The wait at the start had the neighbouring months read ahead: let the watch over that end.
  await app.advance(10_000)
})

it('the app comes back to the front: the second screen reads no external calendar a second time', async () => {
  const app = await launch()
  await app.advance(10_000)
  const reads = readsFrom(app)
  const foreground = async () => {
    reads.length = 0
    await appState(app, 'background')
    await appState(app, 'active')
    return reads.filter((key) => key.startsWith('external-events ')).sort()
  }
  const alone = await foreground()
  expect(alone.filter((key) => key.endsWith(' device')).length).toBeGreaterThan(0)

  await secondScreen(app)
  expect(await foreground()).toEqual(alone)
  // And again the next time.
  expect(await foreground()).toEqual(alone)
  await app.advance(10_000)
})

it('hidden meal categories are left out; external and merge switch those parts off', async () => {
  const app = await launch()
  const repos = await app.repos()
  const all = await secondScreen(app)
  expect(all.titles!.some((t) => t.includes('Oats'))).toBe(true)
  await act(async () => {
    await repos.households.patchSettings({ meal_plan: { categories: { breakfast: { hidden: true } } } })
  })
  await app.waitForIdle()
  expect(all.titles!.some((t) => t.includes('Oats'))).toBe(false)

  const own = await secondScreen(app, { external: false })
  expect(own.titles).toContain('Soccer')
  expect(own.titles).not.toContain('Dentist')

  const none = await secondScreen(app, { merge: false })
  expect(none.titles).toBeUndefined()
  await app.advance(30_000)
})
