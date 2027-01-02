/**
 * Going back to Today while nobody uses the display (docs/specs/today-screen.md 7, and journey 12 of section 13). The
 * screensaver comes up after 5 minutes without a touch (its default); after 5 more under it the app is on Today, unless a
 * screen has to stay. The clock starts on Tuesday, 1 December 2026, at 09:00 in America/New_York, on a shared iPad.
 */
import { act } from 'react'
import { describe, expect, it } from 'vitest'
import { layout } from '../../components/testing/rn-dom-mock'
import { touch } from '../../components/testing/rn-touch'
import { fakeQueue } from '../../lib/commands/testing/native-queue'
import { saveDeviceMode } from '../../lib/device-mode-store'
import { patchScreensaverSettings } from '../../lib/screensaver/persist'
import { patchSleepSettings } from '../../lib/screensaver/sleep-persist'
import { saveTodaySettings, skipTodayNotice } from '../../lib/today/store'
import type { CommandsModule } from '../../modules/openslate-commands'
import type { DeviceMode } from '../../lib/device-mode'
import type { TodayDeviceSettings } from '../../lib/today/settings'
import { renderApp, type App, type RenderAppOptions } from '../harness/app'
import { seedHousehold, type SeedContext, type SeedFn } from '../harness/seed'
import { DEVICES, type AppStateName } from '../harness/world'

const MINUTE = 60_000

interface Setup {
  mode?: DeviceMode
  chosen?: TodayDeviceSettings
  more?: (ctx: SeedContext & { hid: string }) => Promise<unknown>
}

const wall =
  ({ mode = 'shared', chosen, more }: Setup = {}): SeedFn =>
  async (ctx) => {
    await seedHousehold(ctx)
    const { id: hid } = (await ctx.repos.households.get())!
    await saveDeviceMode(ctx.driver, mode)
    await skipTodayNotice(ctx.driver)
    if (chosen) await saveTodaySettings(ctx.driver, chosen)
    await patchScreensaverSettings(ctx.driver, { enabled: true })
    await ctx.repos.lists.create({ id: 'shop', household_id: hid, name: 'Groceries', list_type: 'shopping' })
    await ctx.repos.recipes.create({ id: 'stew', household_id: hid, title: 'Beef stew', description: null, ingredients: [], instructions: [], tags: [], source: 'manual' })
    await ctx.repos.tasks.create({ household_id: hid, title: 'Feed the cat', star_value: 1, recurrence: 'DAILY', memberIds: [] })
    await ctx.repos.events.create({ id: 'ev-1', household_id: hid, title: 'Dentist', start_time: '2026-12-01T15:00:00', end_time: '2026-12-01T16:00:00', memberIds: [] })
    await more?.({ ...ctx, hid })
  }

const open = (setup?: Setup, options: RenderAppOptions = {}) => renderApp({ seed: wall(setup), start: 'default', ...options })

const saverUp = (app: App) => app.screen.queryByTestId('screensaver-overlay') !== null
const asleep = (app: App) => app.screen.queryByTestId('sleep-overlay') !== null
const at = (app: App) => app.route().pathname

/** Nobody touches the display: the screensaver comes up, and covers the app for `minutes`. */
async function idle(app: App, minutes: number) {
  await app.advance(5 * MINUTE + 1_000)
  expect(saverUp(app)).toBe(true)
  await app.advance(minutes * MINUTE)
}

/** Somebody taps the cover. */
async function wake(app: App) {
  const cover = app.screen.queryByTestId('screensaver-overlay') ?? app.screen.getByTestId('sleep-overlay')
  for (const type of ['touchstart', 'touchend'] as const) {
    await act(async () => touch(cover, type, 600, 400))
    await app.waitForIdle()
  }
  expect([saverUp(app), asleep(app)]).toEqual([false, false])
}

async function appState(app: App, state: AppStateName) {
  await act(async () => {
    app.natives.appState.current = state
    for (const listener of [...app.natives.appState.listeners]) listener(state)
  })
  await app.waitForIdle()
}

/** The morning digest, tapped in Notification Center: it leads to the Tasks tab. */
async function tapDigest(app: App, identifier: string) {
  const data = { kind: 'digest', url: '/(tabs)/tasks?segment=tasks' }
  const response = { actionIdentifier: 'default', notification: { date: 1, request: { identifier, content: { data } } } }
  await act(async () => {
    for (const listener of [...app.natives.notifications.responseListeners]) (listener as (r: unknown) => void)(response)
  })
  await app.waitForIdle()
}

const field = (app: App, label: string) => (app.screen.getByLabel(label) as HTMLInputElement).value
const ADD = 'Add item to list'

describe('journey 12: the display sits on the Meals tab', () => {
  it('covered for 4 minutes: Meals is still there', async () => {
    const app = await open()
    await app.press('Meals tab')
    await idle(app, 4)
    await wake(app)
    expect(at(app)).toBe('/meals')
    // That was a break: the next cover counts from its own start.
    await idle(app, 4)
    expect(at(app)).toBe('/meals')
  })

  it('covered for 6 minutes: the app is on Today before the cover goes away, and stays there', async () => {
    const app = await open()
    await app.press('Meals tab')
    await idle(app, 6)
    expect([at(app), saverUp(app)]).toEqual(['/today', true])
    await wake(app)
    expect(app.route()).toMatchObject({ pathname: '/today', stack: ['(tabs)'] })
  })

  it.each(['Calendar tab', 'Tasks tab', 'Lists tab', 'More options tab'])('the same from the %s', async (tab) => {
    const app = await open()
    await app.press(tab)
    await idle(app, 6)
    expect(app.route()).toMatchObject({ pathname: '/today', stack: ['(tabs)'] })
  })
})

describe('a screen over the tabs', () => {
  it.each(['/list/shop', '/rewards', '/settings/about', '/settings/menu/display'])('%s holds nothing: Today, and nothing is left on top of the tabs', async (path) => {
    const app = await open()
    await app.press('Lists tab')
    await app.navigate(path)
    await idle(app, 6)
    expect(app.route()).toMatchObject({ pathname: '/today', stack: ['(tabs)'] })
  })

  it.each(['/recipe/stew', '/event/import', '/recipe/ideas', '/photos', '/settings/data', '/settings/household', '/pantry'])('%s stays', async (path) => {
    const app = await open()
    await app.navigate(path)
    await idle(app, 6)
    await wake(app)
    expect(at(app)).toBe(path)
  })

  it('a list with typed text stays, with its text; once that is added it is left', async () => {
    const app = await open()
    await app.navigate('/list/shop')
    await app.type(ADD, 'Oat mi')
    await idle(app, 60)
    await wake(app)
    expect([at(app), field(app, ADD)]).toEqual(['/list/shop', 'Oat mi'])
    await app.press('Add item')
    await idle(app, 6)
    expect(at(app)).toBe('/today')
  })

  it('a list opened over a recipe stays, because the recipe would go too', async () => {
    const app = await open()
    await app.navigate('/recipe/stew')
    await app.navigate('/list/shop')
    await idle(app, 6)
    expect(app.route()).toMatchObject({ pathname: '/list/shop', stack: ['(tabs)', 'recipe/[id]', 'list/[id]'] })
  })

  it('a list that a link opened, with no tabs behind it: Today takes its place', async () => {
    const app = await open()
    await app.relaunch('/list/shop')
    await idle(app, 6)
    expect(app.route()).toMatchObject({ pathname: '/today', stack: ['(tabs)'] })
  })
})

describe('text in a pane of a tab', () => {
  it('half an item beside the lists: the tab stays', async () => {
    const app = await open()
    await app.press('Lists tab')
    await app.type(ADD, 'Oat mi')
    await idle(app, 6)
    await wake(app)
    expect([at(app), field(app, ADD)]).toEqual(['/lists', 'Oat mi'])
  })

  it('a changed name in the profile: the tab stays, until it is changed back', async () => {
    const app = await open()
    await app.press('More options tab')
    const name = field(app, 'Your name')
    await app.type('Your name', 'Mommy')
    await idle(app, 6)
    await wake(app)
    expect([at(app), field(app, 'Your name')]).toEqual(['/more', 'Mommy'])
    await app.type('Your name', name)
    await idle(app, 6)
    expect(at(app)).toBe('/today')
  })
})

describe('something open over the app', () => {
  it('a sheet keeps the screensaver away, and its text', async () => {
    const app = await open()
    await app.press('Lists tab')
    await app.press('Create new list')
    await app.type('List name', 'Camping')
    await app.advance(6 * MINUTE)
    await app.advance(6 * MINUTE)
    expect([at(app), saverUp(app), field(app, 'List name')]).toEqual(['/lists', false, 'Camping'])
  })

  it('a question of iOS: the list it is about stays, and once it is answered the list is left', async () => {
    const app = await open()
    await app.navigate('/list/shop')
    const { Alert } = await import('react-native')
    const ask = () => act(async () => Alert.alert('Delete List', 'Are you sure?', [{ text: 'Cancel', style: 'cancel' }, { text: 'Delete' }]))
    await ask()
    await idle(app, 6)
    expect(at(app)).toBe('/list/shop')
    await app.answerAlert('Cancel')
    await wake(app)
    await ask()
    await app.answerAlert('Cancel')
    await idle(app, 6)
    expect(at(app)).toBe('/today')
  })
})

it('an alert that comes up over the cover: the screen it is about stays', async () => {
  const app = await open()
  await app.navigate('/list/shop')
  await idle(app, 2)
  const { Alert } = await import('react-native')
  await act(async () => Alert.alert('Could not clear checked items'))
  await app.advance(4 * MINUTE)
  expect(at(app)).toBe('/list/shop')
  await app.answerAlert('OK')
})

describe('an action sheet of iOS', () => {
  const sheet = (app: App) => app.natives.actionSheets.at(-1)!

  it('open when the cover begins and closed under it: the list stays, because iOS may not show the cover', async () => {
    const app = await open()
    await app.navigate('/list/shop')
    await app.press('More')
    await idle(app, 3)
    await act(async () => sheet(app).callback(sheet(app).options.cancelButtonIndex!))
    await app.waitForIdle()
    await app.advance(30 * MINUTE)
    expect(at(app)).toBe('/list/shop')
    // The next cover is a new one.
    await wake(app)
    await idle(app, 6)
    expect(at(app)).toBe('/today')
  })

  it('gone without an answer: a touch on the app proves it, and the list is left', async () => {
    const app = await open()
    await app.navigate('/list/shop')
    await app.press('More')
    await act(async () => touch(app.screen.getByLabel(ADD), 'touchstart', 600, 400))
    await idle(app, 6)
    expect(at(app)).toBe('/today')
  })
})

describe('the tabs start afresh', () => {
  it('the chore wall is closed', async () => {
    const app = await open()
    await app.navigate('/tasks?wall=1')
    expect(app.screen.queryByLabel('Exit wall display')).not.toBeNull()
    await idle(app, 6)
    await wake(app)
    await app.press('Tasks tab')
    expect(app.screen.queryByLabel('Exit wall display')).toBeNull()
  })

  it('the calendar is on today again, in the view it had', async () => {
    const app = await open()
    await app.press('Calendar tab')
    await app.press('Next month')
    expect(app.screen.has('January 2027')).toBe(true)
    await app.press('Today tab')
    // Also when Today was in front already.
    await idle(app, 6)
    await wake(app)
    await app.press('Calendar tab')
    expect([app.screen.has('December 2026'), app.screen.has('January 2027')]).toEqual([true, false])

    await app.press('Week view')
    await idle(app, 6)
    await wake(app)
    await app.press('Calendar tab')
    expect(app.screen.getByLabel('Week view').getAttribute('aria-selected')).toBe('true')
  })

  it.each(['Week view', 'Day view'])('the hours of the %s are at the current hour again', async (view) => {
    const app = await open()
    await app.press('Calendar tab')
    await app.press(view)
    type Grid = HTMLElement & { __onScrollBeginDrag?: () => void; __onContentSizeChange?: (w: number, h: number) => void }
    const grid = Array.from(document.querySelectorAll<Grid>('div')).find((el) => el.__onScrollBeginDrag)!
    act(() => {
      layout(grid, 700, 800)
      grid.__onContentSizeChange?.(700, 1440)
      grid.__onScrollBeginDrag?.()
    })
    app.natives.scrolls.length = 0
    await idle(app, 6)
    // The app is on Today; the calendar behind it moved to the hour it is now, a little after 9.
    expect(app.natives.scrolls.map((c) => c.args[0])).toEqual([{ y: 440, animated: false }])
  })
})

describe('a link or a notification while the app is covered', () => {
  it('a link to another tab wins', async () => {
    const app = await open()
    await app.press('Meals tab')
    await idle(app, 2)
    await app.openLink('/lists')
    await app.advance(30 * MINUTE)
    expect(at(app)).toBe('/lists')
  })

  it('a link to the screen that is open wins too', async () => {
    const app = await open()
    await app.press('Lists tab')
    await idle(app, 2)
    await app.openLink('/lists')
    await app.advance(30 * MINUTE)
    expect(at(app)).toBe('/lists')
  })

  it('a tapped notification opens its event, also after the app went to Today', async () => {
    const app = await open()
    await app.press('Meals tab')
    await idle(app, 6)
    const response = { actionIdentifier: 'default', notification: { date: 1, request: { identifier: 'n1', content: { data: { eventId: 'ev-1' } } } } }
    await act(async () => {
      for (const listener of [...app.natives.notifications.responseListeners]) (listener as (r: unknown) => void)(response)
    })
    await app.advance(2_000)
    expect(app.route()).toMatchObject({ pathname: '/event/ev-1', stack: ['(tabs)', 'event/[id]'] })
    await app.advance(20 * MINUTE)
    expect(at(app)).toBe('/event/ev-1')
  })
})

describe('sleep mode', () => {
  const night: Setup = { more: ({ driver }) => patchSleepSettings(driver, { enabled: true, bedtime: '22:00', wakeTime: '06:00' }) }
  const evening = { now: '2026-12-01T21:59:00' }

  it('covers the app like the screensaver', async () => {
    const app = await open(night, evening)
    await app.press('Meals tab')
    await app.advance(MINUTE + 1_000)
    expect(asleep(app)).toBe(true)
    await app.advance(4 * MINUTE)
    expect(at(app)).toBe('/meals')
    await app.advance(2 * MINUTE)
    expect([at(app), asleep(app)]).toEqual(['/today', true])
  })

  it('bedtime comes while somebody types: the text is still there in the morning', async () => {
    const app = await open(night, evening)
    await app.navigate('/list/shop')
    await app.type(ADD, 'Oat mi')
    await app.advance(MINUTE + 1_000)
    expect(asleep(app)).toBe(true)
    await app.advance(9 * 60 * MINUTE)
    expect([at(app), field(app, ADD)]).toEqual(['/list/shop', 'Oat mi'])
  })

  it('is decided once: what is saved later does not move the app when somebody looks at Control Center', async () => {
    const app = await open(night, evening)
    await app.press('More options tab')
    await app.type('Your name', 'Mommy')
    await app.advance(MINUTE + 1_000)
    await app.advance(6 * MINUTE)
    expect([at(app), asleep(app)]).toEqual(['/more', true])
    // The same name arrives from another device, so nothing is unsaved any more.
    const repos = await app.repos()
    const { id } = app.db.get<{ id: string }>("SELECT id FROM members WHERE name = 'Mom'")!
    await act(async () => void (await repos.members.update(id, { name: 'Mommy' })))
    await app.waitForIdle()
    await appState(app, 'inactive')
    await appState(app, 'active')
    expect(at(app)).toBe('/more')
  })

  it('takes over from the screensaver without a break', async () => {
    const app = await open(night, { now: '2026-12-01T21:52:00' })
    await app.press('Meals tab')
    // The screensaver from 21:57, sleep mode from 22:00, five minutes at 22:02.
    await idle(app, 2)
    await app.advance(MINUTE)
    await app.advance(2_000)
    expect([saverUp(app), asleep(app), at(app)]).toEqual([false, true, '/meals'])
    await app.advance(MINUTE + 55_000)
    await app.advance(5_000)
    expect(at(app)).toBe('/today')
  })

  describe('iOS locks the device under it, and no timer runs', () => {
    /** Covered for 2 minutes, then locked for `minutes`. */
    async function locked(minutes: number) {
      const app = await open(night, evening)
      await app.press('Meals tab')
      await app.advance(MINUTE + 1_000)
      await app.advance(2 * MINUTE)
      await appState(app, 'inactive')
      await appState(app, 'background')
      expect(asleep(app)).toBe(false)
      // Suspended: only the clock goes on.
      const { vi } = await import('vitest')
      vi.setSystemTime(Date.now() + minutes * MINUTE)
      return app
    }

    it('for the night: Today as soon as the app is back', async () => {
      const app = await locked(9 * 60)
      expect(at(app)).toBe('/meals')
      await appState(app, 'active')
      expect([at(app), asleep(app)]).toEqual(['/today', false])
    })

    it('for one minute: nothing changed', async () => {
      const app = await locked(1)
      await appState(app, 'active')
      expect([at(app), asleep(app)]).toEqual(['/meals', true])
    })

    it('and the night ended meanwhile: the app does not go away under the hands of who unlocked it', async () => {
      const app = await open(
        { more: ({ driver }) => patchSleepSettings(driver, { enabled: true, bedtime: '22:00', wakeTime: '22:03' }) },
        evening
      )
      await app.press('Meals tab')
      await app.advance(MINUTE + 1_000)
      expect(asleep(app)).toBe(true)
      await app.advance(MINUTE)
      await appState(app, 'background')
      // Until 22:04: covered for four minutes, and awake.
      const { vi } = await import('vitest')
      vi.setSystemTime(Date.now() + 3 * MINUTE)
      await appState(app, 'active')
      expect([at(app), asleep(app)]).toEqual(['/meals', false])
      await app.advance(3 * MINUTE)
      expect([at(app), saverUp(app)]).toEqual(['/meals', false])
      // The screensaver comes up later: it counts from its own start.
      await app.advance(2 * MINUTE + 2_000)
      expect(saverUp(app)).toBe(true)
      await app.advance(4 * MINUTE)
      expect(at(app)).toBe('/meals')
      await app.advance(2 * MINUTE)
      expect(at(app)).toBe('/today')
    })

    it.each(['before', 'after'])('and the tapped digest opened it, told %s the app is active: Tasks, also when it was open already', async (order) => {
      const app = await open(night, evening)
      await app.press('Tasks tab')
      await app.advance(MINUTE + 1_000)
      await app.advance(2 * MINUTE)
      await appState(app, 'background')
      const { vi } = await import('vitest')
      vi.setSystemTime(Date.now() + 10 * 60 * MINUTE)
      if (order === 'before') await tapDigest(app, 'd1')
      await appState(app, 'active')
      if (order === 'after') await tapDigest(app, 'd1')
      await app.advance(2_000)
      expect(at(app)).toBe('/tasks')
    })

    it('and a link opened it: the link wins', async () => {
      const app = await locked(9 * 60)
      await app.openLink('/lists')
      await appState(app, 'active')
      expect(at(app)).toBe('/lists')
    })
  })
})

it('the app was away without a cover: nothing changes', async () => {
  const app = await open()
  await app.press('Meals tab')
  await appState(app, 'background')
  await app.advance(60 * MINUTE)
  await appState(app, 'active')
  expect(at(app)).toBe('/meals')
})

describe('where it is off, nothing changes', () => {
  it.each([
    ['a personal iPad', { mode: 'personal' }, 'ipad'],
    ['"Go back to Today" off', { chosen: { goBack: false } }, 'ipad'],
    ['Today off', { chosen: { show: false } }, 'ipad'],
    ['a personal iPhone', { mode: 'personal' }, 'iphone'],
    ['a shared iPhone', {}, 'iphone'],
    ['a personal iPhone with Today', { mode: 'personal', chosen: { show: true } }, 'iphone'],
  ] as const)('%s', async (_, setup, device) => {
    const app = await open(setup, { device: DEVICES[device] })
    await app.navigate('/list/shop')
    await idle(app, 30)
    await wake(app)
    expect(app.route()).toMatchObject({ pathname: '/list/shop', stack: ['(tabs)', 'list/[id]'] })
    await app.press('Back')
    await app.navigate('/tasks?wall=1')
    await idle(app, 6)
    await wake(app)
    expect([at(app), app.screen.queryByLabel('Exit wall display') !== null]).toEqual(['/tasks', true])
  })
})

it.each(['/meals', '/more', '/settings/menu/display'])('an iPhone on which it was chosen goes back to Today from %s', async (path) => {
  const app = await open({ mode: 'personal', chosen: { show: true, goBack: true } }, { device: DEVICES.iphone })
  await app.navigate(path)
  await idle(app, 6)
  await wake(app)
  expect(app.route()).toMatchObject({ pathname: '/today', stack: ['(tabs)'] })
  expect(app.screen.queryByLabel('More')).not.toBeNull()
})

it('the setting: "Go back to Today" follows the device mode until it is chosen', async () => {
  const app = await open({ mode: 'personal' })
  const checked = () => app.screen.queryByLabel('Go back to Today')?.getAttribute('aria-checked')
  await app.navigate('/settings/today')
  expect(checked()).toBe('false')
  await app.press('Go back to Today')
  expect(checked()).toBe('true')
  await app.press('Back')
  await app.press('Meals tab')
  await idle(app, 6)
  await wake(app)
  expect(at(app)).toBe('/today')
  await app.navigate('/settings/today')
  await app.press('Show Today')
  expect(checked()).toBeUndefined()
})

it('what was said to Siri still waits, on Today', async () => {
  const id = '00000000-0000-4000-8000-000000000001'
  const queue = fakeQueue()
  queue.put(id, JSON.stringify({ version: 1, id, command: { kind: 'grocery.add', items: 'milk' }, createdAt: '2026-11-22T14:00:00Z', timeZone: 'America/New_York', source: 'siri', locked: true, voiceOnly: null }))
  const app = await open()
  const { startCommandRuntime } = await import('../../components/commands/commandRuntime')
  const stop = startCommandRuntime(queue as unknown as CommandsModule)
  await app.waitForIdle()
  await app.press('Lists tab')
  expect(app.screen.has('Add milk?')).toBe(true)
  await idle(app, 6)
  await wake(app)
  expect([at(app), app.screen.has('Add milk?')]).toEqual(['/today', true])
  await app.press('Add')
  expect(app.db.all<{ text: string }>('SELECT text FROM list_items').map((r) => r.text)).toEqual(['Milk'])
  stop()
})
