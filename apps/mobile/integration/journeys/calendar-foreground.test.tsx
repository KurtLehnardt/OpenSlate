/**
 * What the app reads when it comes back to the front (hooks/useExternalRefresh.ts and useCalendarAccess): every
 * external calendar on screen once, and what was changed in iOS Settings or in Apple Calendar meanwhile shows.
 * Today is Tuesday, 1 December 2026; the iPad's calendar has "Dentist" on Friday the 4th.
 */
import { act } from 'react'
import { expect, it } from 'vitest'
import { DEVICE_EVENT, seedEverything, withDeviceCalendar } from '../dataflow/fixture'
import { renderApp, type App } from '../harness/app'
import { seedHousehold, type SeedFn } from '../harness/seed'

const selected =
  (seed: SeedFn): SeedFn =>
  async (ctx) => {
    await seed(ctx)
    const { patchDeviceSettings } = await import('../../lib/external-calendar/device/settings')
    await patchDeviceSettings(ctx.driver, { selected: ['ek-work'] })
  }

async function appState(app: App, state: 'active' | 'background') {
  await act(async () => {
    app.natives.appState.current = state
    for (const listener of [...app.natives.appState.listeners]) listener(state)
  })
  await app.waitForIdle()
}

/** The app goes to the back, `change` happens outside it, and it returns. */
async function away(app: App, change: () => void = () => {}) {
  await appState(app, 'background')
  change()
  await appState(app, 'active')
}

const rename = (app: App, title: string) => () => void app.natives.calendar.events.splice(0, 1, { ...DEVICE_EVENT, title })

const listed = (title: string) => document.querySelector(`[data-app-root] [aria-label^="${title}, "]`) !== null

it('each external calendar on screen is read once', async () => {
  const app = await renderApp({ seed: selected(seedEverything), natives: withDeviceCalendar })
  await app.advance(30_000)
  const reads: string[] = []
  for (const client of app.natives.queryClients) {
    client.getQueryCache().subscribe((e) => {
      if (e.type === 'updated' && e.action.type === 'fetch' && e.query.queryKey[0] === 'external-events') reads.push(e.query.queryKey.join(' '))
    })
  }
  for (const times of [1, 2]) {
    reads.length = 0
    await away(app)
    expect(reads.filter((key) => key.endsWith(' device')), `return ${times}`).toHaveLength(1)
    expect(reads, `return ${times}`).toEqual([...new Set(reads)])
  }
  await app.advance(30_000)
})

it('calendar access given in iOS Settings, and taken away again, shows on return', async () => {
  const app = await renderApp({
    seed: selected(seedHousehold),
    natives: (w) => {
      withDeviceCalendar(w)
      w.calendar.permission = 'denied'
    },
  })
  await app.press(/^December 4, /)
  expect(listed('Dentist')).toBe(false)
  await away(app, () => (app.natives.calendar.permission = 'granted'))
  expect(listed('Dentist')).toBe(true)
  await away(app, () => (app.natives.calendar.permission = 'denied'))
  expect(listed('Dentist')).toBe(false)
  await app.advance(30_000)
})

it('an event edited in Apple Calendar shows on return', async () => {
  const app = await renderApp({ seed: selected(seedHousehold), natives: withDeviceCalendar })
  await app.press(/^December 4, /)
  expect(listed('Dentist')).toBe(true)
  await away(app, rename(app, 'Moved dentist'))
  expect([listed('Dentist'), listed('Moved dentist')]).toEqual([false, true])
  await app.advance(30_000)
})

it('also for a day that was read before and is not on screen at the return', async () => {
  const app = await renderApp({ seed: selected(seedHousehold), natives: withDeviceCalendar })
  // The split view reads the selected day on its own once another month is browsed; February has no 4 December.
  await app.press(/^December 4, /)
  await app.press('Next month')
  await app.press('Next month')
  expect(listed('Dentist')).toBe(true)
  await app.press('Previous month')
  await app.press('Previous month')

  await away(app, rename(app, 'Moved dentist'))
  await app.press('Next month')
  await app.press('Next month')
  expect([listed('Dentist'), listed('Moved dentist')]).toEqual([false, true])
  await app.advance(30_000)
})
