/**
 * The split view's pane of the selected day (iPad) once another month is browsed, where it reads that day on its
 * own: what it lists, and what it reads. Today is Tuesday, 1 December 2026; Thursday the 3rd has an event of each
 * kind.
 */
import { beforeEach, expect, it, vi } from 'vitest'
import { DEVICE_EVENT, ID, seedEverything, withDeviceCalendar } from '../dataflow/fixture'
import { renderApp, type App } from '../harness/app'

const h = vi.hoisted(() => ({ dayMerges: 0 }))
// The pane's merge is counted by the name it is traced under.
vi.mock('../../lib/calendar-trace', async (original) => {
  const m = await original<typeof import('../../lib/calendar-trace')>()
  const calTimed: typeof m.calTimed = (step, work, detail) => {
    if (step === 'day.merge') h.dayMerges++
    return m.calTimed(step, work, detail)
  }
  return { ...m, calTimed }
})
beforeEach(() => {
  h.dayMerges = 0
})

const launch = () =>
  renderApp({
    seed: async (ctx) => {
      await seedEverything(ctx)
      await ctx.repos.events.create({ household_id: ID.household, title: 'Library', start_time: '2026-12-03T09:00:00', end_time: '2026-12-03T10:00:00', memberIds: [] })
      const { patchDeviceSettings } = await import('../../lib/external-calendar/device/settings')
      await patchDeviceSettings(ctx.driver, { selected: ['ek-work'] })
    },
    natives: (w) => {
      withDeviceCalendar(w)
      w.calendar.events.push({ ...DEVICE_EVENT, id: 'ek-vet', title: 'Vet', startDate: '2026-12-03T19:00:00.000Z', endDate: '2026-12-03T20:00:00.000Z' })
    },
  })

/** OpenSlate's own, the iPad calendar's and the subscription's events of 3 December. */
const OF_THE_DAY = ['Library', 'Vet', 'Book fair', 'Bake sale']
const listed = () => OF_THE_DAY.filter((title) => document.querySelector(`[data-app-root] [aria-label^="${title}, "]`) !== null)

const selectTheDay = (app: App) => app.press(/^December 3, /)

/** The selected day stays selected while February is shown, which does not hold it. */
async function browseTwoMonthsOn(app: App) {
  await app.press('Next month')
  await app.press('Next month')
  expect(app.screen.queryByText(/^[A-Z][a-z]+ 20\d\d$/)?.textContent).toBe('February 2027')
}

/** The key of every read of an external calendar that starts from now on. */
function externalReads(app: App): string[] {
  const reads: string[] = []
  for (const client of app.natives.queryClients) {
    client.getQueryCache().subscribe((e) => {
      if (e.type === 'updated' && e.action.type === 'fetch' && e.query.queryKey[0] === 'external-events') reads.push(e.query.queryKey.join(' '))
    })
  }
  return reads
}

it('keeps the selected day’s own, device and subscribed events two months on, and merges only then', async () => {
  const app = await launch()
  await selectTheDay(app)
  expect(listed()).toEqual(OF_THE_DAY)
  // While the month holds the day, the pane shows the month's events: nothing to merge a second time.
  expect(h.dayMerges).toBe(0)
  await browseTwoMonthsOn(app)
  expect(listed()).toEqual(OF_THE_DAY)
  expect(h.dayMerges).toBeGreaterThan(0)
  await app.advance(30_000)
})

it('does not read again what the month has just read', async () => {
  const app = await launch()
  await selectTheDay(app)
  await browseTwoMonthsOn(app)
  await app.advance(10_000)
  const reads = externalReads(app)
  // A day of the month on screen: the pane joins the month's entries.
  await app.press(/^February 10, /)
  expect(reads).toEqual([])
  await app.advance(30_000)
})

it('leaves the five minute read to the month: each calendar on screen is read once', async () => {
  const app = await launch()
  await selectTheDay(app)
  await browseTwoMonthsOn(app)
  await app.advance(10_000)
  const reads = externalReads(app)
  await app.advance(5 * 60_000)
  // The month's range and the day's own.
  expect(reads.filter((key) => key.endsWith(' device'))).toHaveLength(2)
  expect(reads).toEqual([...new Set(reads)])
  await app.advance(30_000)
})
