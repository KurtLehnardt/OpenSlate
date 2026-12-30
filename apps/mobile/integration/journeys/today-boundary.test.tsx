/**
 * One part of Today that cannot be drawn takes away that part and nothing else (#594). The clock starts on Tuesday,
 * 1 December 2026, at 15:12 in America/New_York, on a shared iPad, which opens on Today.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { saveDeviceMode } from '../../lib/device-mode-store'
import { MEMBER_COLORS } from '../../lib/member-colors'
import { completeOnboarding } from '../../lib/onboarding/setup'
import { renderApp, type App } from '../harness/app'
import type { SeedFn } from '../harness/seed'

/** Parts of the screen that a test breaks. No row does this to them today, so they are made to throw. */
const broken = vi.hoisted(() => ({ agenda: false, countdowns: false }))
vi.mock('../../lib/today/agenda', async (original) => {
  const m = await original<typeof import('../../lib/today/agenda')>()
  return {
    ...m,
    buildAgenda: (...args: Parameters<typeof m.buildAgenda>) => {
      if (broken.agenda) throw new TypeError('an event that cannot be read')
      return m.buildAgenda(...args)
    },
  }
})
vi.mock('../../lib/countdowns', async (original) => {
  const m = await original<typeof import('../../lib/countdowns')>()
  return {
    ...m,
    nextCountdowns: (...args: Parameters<typeof m.nextCountdowns>) => {
      if (broken.countdowns) throw new TypeError('a countdown that cannot be read')
      return m.nextCountdowns(...args)
    },
  }
})
beforeEach(() => void Object.assign(broken, { agenda: false, countdowns: false }))

const TODAY = '2026-12-01'
const MINUTE = 60_000

/** A shared iPad with a chore, an event and dinner. `badDinner`: a meal row that the table takes and no screen can read. */
const family =
  (badDinner: boolean): SeedFn =>
  async ({ repos, driver }) => {
    await completeOnboarding(repos, driver, {
      householdName: 'Home',
      timezone: 'America/New_York',
      members: [{ name: 'Ann', role: 'admin', color: MEMBER_COLORS[0] }],
    })
    const [{ id: hid }] = await driver.all<{ id: string }>('SELECT id FROM households')
    await saveDeviceMode(driver, 'shared')
    await repos.tasks.create({ household_id: hid, title: 'Sweep', recurrence: 'DAILY' })
    await repos.events.create({ household_id: hid, title: 'Soccer', start_time: `${TODAY}T16:00:00`, end_time: `${TODAY}T17:00:00`, all_day: false, memberIds: [] })
    await repos.meals.upsertSlot({ household_id: hid, date: TODAY, meal_type: 'dinner', title: 'Soup', dishes: [{ title: 'Soup' }] })
    if (badDinner) await driver.run(`UPDATE meals SET extra_dishes = '[null]'`)
  }

const logged = vi.fn()
async function open(badDinner: boolean): Promise<App> {
  logged.mockClear()
  const app = await renderApp({ seed: family(badDinner), now: `${TODAY}T15:12:00`, start: 'default' })
  app.allowConsoleError(/could not be shown|cannot be read|reading 'trim'|The above error/)
  return app
}
/** How often the boundary of `scope` has caught something. */
function caught(scope: string): () => number {
  const spy = vi.spyOn(console, 'error')
  return () => spy.mock.calls.filter((args) => String(args[0]).startsWith(`[skylite:${scope}]`)).length
}

const text = (app: App) => app.screen.queryByTestId('today-tiles')?.textContent ?? ''
const page = () => document.body.textContent!

describe('a meal row that cannot be read', () => {
  it('takes the dinner tile and nothing else: the app opens, and the tabs can be used', async () => {
    const app = await open(true)
    expect(app.route().pathname).toBe('/today')
    expect(page()).not.toContain('Something went wrong')
    expect(text(app)).toContain('Dinner could not be shown.')
    expect(text(app)).toContain('Chores')
    expect(app.screen.getByLabel(/^Add to /)).toBeTruthy()
    expect(app.screen.getByLabel(/Soccer/)).toBeTruthy()
    expect(app.screen.getByTestId('today-notice')).toBeTruthy()

    for (const tab of ['Calendar tab', 'Tasks tab', 'Lists tab']) await app.press(tab)
    expect(app.route().pathname).toBe('/lists')
    expect(page()).not.toContain('Something went wrong')
    await app.press('Today tab')
    expect(text(app)).toContain('Dinner could not be shown.')
  })

  it('is tried again when Today comes to the front, once, and not by itself', async () => {
    const times = caught('today-dinner')
    const app = await open(true)
    app.allowConsoleError(/could not be shown|reading 'trim'/)
    await app.press('Calendar tab')
    const before = times()
    await app.advance(10 * MINUTE)
    expect(times()).toBe(before)
    await app.press('Today tab')
    expect(times()).toBe(before + 1)
    await app.advance(10 * MINUTE)
    expect(times()).toBe(before + 1)
  })

  it('comes back when the meal is changed', async () => {
    const app = await open(true)
    expect(text(app)).toContain('Dinner could not be shown.')
    const repos = await app.repos()
    const { id } = app.db.get<{ id: string }>('SELECT id FROM meals')!
    const { id: hid } = app.db.get<{ id: string }>('SELECT id FROM households')!
    await repos.meals.remove(id)
    await repos.meals.upsertSlot({ household_id: hid, date: TODAY, meal_type: 'dinner', title: 'Stew', dishes: [{ title: 'Stew' }] })
    await app.waitForIdle()
    expect(text(app)).toContain('Stew')
    expect(text(app)).not.toContain('could not be shown')
  })
})

describe('what Today reads itself', () => {
  it('a failing agenda leaves the date and the tiles, and is tried again', async () => {
    broken.agenda = true
    const app = await open(false)
    expect(page()).toContain('The calendar could not be shown.')
    expect(text(app)).toContain('Soup')
    expect(app.screen.getByLabel(/December.*3:12/)).toBeTruthy()

    broken.agenda = false
    await app.press('Calendar tab')
    await app.press('Today tab')
    expect(page()).not.toContain('could not be shown')
    expect(app.screen.getByLabel(/Soccer/)).toBeTruthy()
  })

  it('what nothing inside catches leaves the tabs and the notice', async () => {
    broken.countdowns = true
    const app = await open(false)
    expect(page()).toContain('Today could not be shown.')
    expect(page()).not.toContain('Something went wrong')
    expect(app.screen.getByTestId('today-notice')).toBeTruthy()
    await app.press('Lists tab')
    expect(app.route().pathname).toBe('/lists')
  })
})
