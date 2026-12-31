/**
 * Today on an iPhone (docs/specs/today-screen.md 5 and 13, journey 11): it is there when somebody turns it on, or on a
 * shared iPhone; then More is a button on Today and has no tab. The clock starts on Tuesday, 1 December 2026, at 09:00
 * in America/New_York. The iPhone in the harness is 393 x 852; other sizes are named in the test.
 */
import { act } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { fakeQueue } from '../../lib/commands/testing/native-queue'
import { saveDeviceMode } from '../../lib/device-mode-store'
import { SETTINGS_CATEGORIES } from '../../lib/settings/menu'
import { saveTodaySettings } from '../../lib/today/store'
import type { CommandsModule } from '../../modules/openslate-commands'
import type { DeviceMode } from '../../lib/device-mode'
import type { TodayDeviceSettings } from '../../lib/today/settings'
import { renderApp, type App, type RenderAppOptions } from '../harness/app'
import { seedHousehold, type SeedFn } from '../harness/seed'
import { DEVICES, type DeviceSpec, type World } from '../harness/world'

// Every time the calendar and the More screen are drawn.
const drawn = vi.hoisted(() => ({ calendar: 0, more: 0 }))
vi.mock('../../hooks/useCalendarDayLink', async (original) => {
  const m = await original<typeof import('../../hooks/useCalendarDayLink')>()
  return {
    ...m,
    useCalendarDayLink: (...args: Parameters<typeof m.useCalendarDayLink>) => {
      drawn.calendar += 1
      return m.useCalendarDayLink(...args)
    },
  }
})
vi.mock('../../lib/settings/menu', async (original) => {
  const m = await original<typeof import('../../lib/settings/menu')>()
  return {
    ...m,
    get SETTINGS_CATEGORIES() {
      drawn.more += 1
      return m.SETTINGS_CATEGORIES
    },
  }
})
// Parts of Today that a test breaks.
const broken = vi.hoisted(() => ({ header: false, page: false, read: false }))
vi.mock('../../lib/today/text-width', async (original) => {
  const m = await original<typeof import('../../lib/today/text-width')>()
  return {
    ...m,
    firstThatFits: (...args: Parameters<typeof m.firstThatFits>) => {
      if (broken.header) throw new TypeError('a date that cannot be shown')
      return m.firstThatFits(...args)
    },
  }
})
vi.mock('../../components/today/TodayTiles', async (original) => {
  const m = await original<typeof import('../../components/today/TodayTiles')>()
  return {
    ...m,
    useShownTiles: (...args: Parameters<typeof m.useShownTiles>) => {
      if (broken.page) throw new TypeError('a page that cannot be shown')
      return m.useShownTiles(...args)
    },
  }
})
vi.mock('../../lib/today/settings', async (original) => {
  const m = await original<typeof import('../../lib/today/settings')>()
  return {
    ...m,
    parseTodaySettings: (...args: Parameters<typeof m.parseTodaySettings>) => {
      if (broken.read) throw new Error('settings that cannot be read')
      return m.parseTodaySettings(...args)
    },
  }
})
beforeEach(() => {
  Object.assign(drawn, { calendar: 0, more: 0 })
  Object.assign(broken, { header: false, page: false, read: false })
})

const OLD_FIVE = ['Calendar tab', 'Tasks tab', 'Lists tab', 'Meals tab', 'More options tab']
const NEW_FIVE = ['Today tab', 'Calendar tab', 'Tasks tab', 'Lists tab', 'Meals tab']
const NOTICE = 'New: Today. More is now the button at the top.'
const tabs = () => Array.from(document.querySelectorAll('[role=tablist] [aria-label]')).map((e) => e.getAttribute('aria-label'))
const at = (app: App) => app.route().pathname
const page = () => document.body.textContent!

const phone =
  (mode?: DeviceMode, chosen?: TodayDeviceSettings): SeedFn =>
  async (ctx) => {
    await seedHousehold(ctx)
    const { id } = (await ctx.repos.households.get())!
    if (mode) await saveDeviceMode(ctx.driver, mode)
    if (chosen) await saveTodaySettings(ctx.driver, chosen)
    await ctx.repos.lists.create({ id: 'shop', household_id: id, name: 'Groceries', list_type: 'shopping' })
    await ctx.repos.events.create({ id: 'ev-1', household_id: id, title: 'Dentist', start_time: '2026-12-01T15:00:00', end_time: '2026-12-01T16:00:00', memberIds: [] })
  }
const open = (seed: SeedFn = phone('personal', { show: true }), options: RenderAppOptions = {}) => renderApp({ seed, start: 'default', device: 'iphone', ...options })
const checked = (app: App, label: string) => app.screen.queryByLabel(label)?.getAttribute('aria-checked')

describe('journey 11: a personal iPhone', () => {
  it('turns Today on in Settings: More gives its tab to Today at once, and the app still opens on the calendar', async () => {
    const app = await open(phone())
    expect([at(app), tabs()]).toEqual(['/calendar', OLD_FIVE])
    const synced = app.db.all('SELECT * FROM change_log')
    await app.press('More options tab')
    expect(app.screen.queryByLabel('Back to Today')).toBeNull()
    await app.press('Display')
    await app.press('Today screen')
    expect(checked(app, 'Show Today')).toBe('false')
    await app.press('Show Today')
    expect([checked(app, 'Show Today'), checked(app, 'Open the app on Today'), checked(app, 'Go back to Today')]).toEqual(['true', 'false', 'false'])
    // Back through the same screens: More is still there, now without a tab, and leads to Today.
    await app.press('Back')
    await app.press('Back')
    expect([at(app), tabs()]).toEqual(['/more', NEW_FIVE])
    await app.press('Back to Today')
    expect(at(app)).toBe('/today')
    expect(app.screen.has('Dentist')).toBe(true)
    expect(app.screen.queryByText(NOTICE)).toBeNull()

    await app.relaunch()
    expect([at(app), tabs()]).toEqual(['/calendar', NEW_FIVE])
    expect(app.db.all('SELECT * FROM change_log')).toEqual(synced)
  })

  it('every row of More opens its screen from Today, and Back leads the same way back', async () => {
    const app = await open()
    await app.press('Today tab')
    await app.press('More')
    expect(at(app)).toBe('/more')
    expect(app.screen.getByLabel('Switch profile')).toBeTruthy()
    const opened: string[] = []
    for (const category of SETTINGS_CATEGORIES) {
      await app.press(category.title)
      for (const { label, route } of category.items) {
        // Rows with a condition, such as Labs, are in components/settings/settings-menu.test.tsx.
        const row = app.screen.queryByLabel(label)
        if (!row) continue
        await app.press(row)
        expect(at(app)).toBe(route)
        opened.push(route)
        await app.press('Back')
      }
      await app.press('Back')
      expect(at(app)).toBe('/more')
    }
    const always = SETTINGS_CATEGORIES.flatMap((c) => c.items).filter((i) => !i.krogerLabs && !i.aiLabs && !i.householdSync && !i.siri)
    expect(opened).toEqual(expect.arrayContaining(always.map((i) => i.route)))
    await app.press('Back to Today')
    expect(at(app)).toBe('/today')
  })

  it('opens on Today when that is chosen, and goes back to Today only when that is chosen', async () => {
    const app = await open()
    await app.navigate('/settings/today')
    await app.press('Open the app on Today')
    await app.press('Go back to Today')
    await app.relaunch()
    expect([at(app), tabs(), drawn.calendar > 0]).toEqual(['/today', NEW_FIVE, true])
    expect(JSON.parse(app.db.get<{ value: string }>("SELECT value FROM kv WHERE key = 'today.device'")!.value)).toEqual({ show: true, start: true, goBack: true })
  })
})

describe('an iPhone without Today pays nothing', () => {
  it('one statement at each change of a setting, and no screen is drawn again', async () => {
    const app = await open(phone('personal'), {
      natives: (w: World) => {
        let sql: World['sql'] = null
        Object.defineProperty(w, 'sql', { configurable: true, get: () => sql, set: (c: World['sql']) => void ((sql = c), c?.start()) })
      },
    })
    await app.press('More options tab')
    const { KV_KEYS, kvSet } = await import('../../lib/db/kv')
    const { getDb } = await import('../../lib/db/client')
    app.natives.sql!.stop()
    app.natives.sql!.start()
    Object.assign(drawn, { calendar: 0, more: 0 })
    await act(async () => kvSet(await getDb(), KV_KEYS.backupIncludePhotos, '1'))
    await app.waitForIdle()
    // The household's own settings are the other one: they were two statements before Today was here for iPhones.
    const together = app.natives.sql!.stop().filter((s) => s.sql.startsWith('SELECT key, value FROM kv WHERE key IN'))
    expect(together).toHaveLength(2)
    expect(drawn).toEqual({ calendar: 0, more: 0 })
    expect(app.db.all("SELECT key FROM kv WHERE key LIKE 'today.%'")).toEqual([])
  })

  it('a link to Today opens the calendar', async () => {
    const app = await open(phone('personal'))
    await app.relaunch('/today')
    expect([at(app), tabs()]).toEqual(['/calendar', OLD_FIVE])
  })
})

describe('a shared iPhone', () => {
  it('opens on Today, without a frame of the calendar, and says once where More went', async () => {
    const app = await open(phone('shared'))
    expect([at(app), tabs(), drawn.calendar]).toEqual(['/today', NEW_FIVE, 0])
    expect(app.screen.has(NOTICE)).toBe(true)
    expect(app.natives.announcements.filter((said) => said === NOTICE)).toHaveLength(1)
    await app.press('Keep Today')
    await app.relaunch()
    expect([at(app), app.screen.has(NOTICE)]).toEqual(['/today', false])
  })

  it('"Open on Calendar": the calendar from then on, and Today keeps its tab', async () => {
    const app = await open(phone('shared'))
    await app.press('Open on Calendar')
    expect([at(app), tabs()]).toEqual(['/calendar', NEW_FIVE])
    await app.relaunch()
    expect(at(app)).toBe('/calendar')
    await app.press('Today tab')
    expect([app.screen.has(NOTICE), app.screen.queryByLabel('More') !== null]).toEqual([false, true])
  })

  it('that turned Today off keeps its More tab and has no notice', async () => {
    const app = await open(phone('shared', { show: false }))
    expect([at(app), tabs(), app.screen.has(NOTICE)]).toEqual(['/calendar', OLD_FIVE, false])
  })

  it('a personal iPhone that becomes a shared display gets Today and the button at once', async () => {
    const app = await open(phone('personal'))
    await app.navigate('/settings/shared-display')
    await app.press(/^On the wall/)
    await app.press('Back')
    expect([at(app), tabs()]).toEqual(['/calendar', NEW_FIVE])
    await app.relaunch()
    expect(at(app)).toBe('/today')
  })
})

describe('ways to More and back without its tab', () => {
  it('a link opens it, also at the start, and Back to Today works', async () => {
    const app = await open()
    await app.openLink('/more')
    expect([at(app), tabs()]).toEqual(['/more', NEW_FIVE])
    await app.press('Back to Today')
    expect(at(app)).toBe('/today')
    await app.relaunch('/more')
    expect([at(app), tabs()]).toEqual(['/more', NEW_FIVE])
    await app.press('Back to Today')
    expect(at(app)).toBe('/today')
  })

  it('a tapped notification opens its event over Today', async () => {
    const app = await open(phone('shared'))
    app.natives.notifications.lastResponse = { actionIdentifier: 'default', notification: { date: 1, request: { identifier: 'n1', content: { data: { eventId: 'ev-1' } } } } }
    await app.relaunch()
    expect(app.route()).toMatchObject({ pathname: '/event/ev-1', stack: ['(tabs)', 'event/[id]'] })
    await app.press('Back')
    expect([at(app), app.screen.queryByLabel('More') !== null]).toEqual(['/today', true])
  })

  it('what was said to Siri waits on Today, above the page with its button', async () => {
    const queue = fakeQueue()
    const id = '00000000-0000-4000-8000-000000000001'
    queue.put(id, JSON.stringify({ version: 1, id, command: { kind: 'grocery.add', items: 'milk' }, createdAt: '2026-11-22T14:00:00Z', timeZone: 'America/New_York', source: 'siri', locked: true, voiceOnly: null }))
    const app = await open(phone('shared'))
    const { startCommandRuntime } = await import('../../components/commands/commandRuntime')
    const stop = startCommandRuntime(queue as unknown as CommandsModule)
    await app.waitForIdle()
    expect(app.screen.has('Add milk?')).toBe(true)
    await app.press('More')
    await app.press('Back to Today')
    await app.press('Add')
    expect(app.db.all<{ text: string }>('SELECT text FROM list_items').map((r) => r.text)).toEqual(['Milk'])
    stop()
  })
})

describe('switching', () => {
  it('off, from Today: the calendar is in front and More has its tab again; on again, nothing loops', async () => {
    const app = await open()
    await app.press('Today tab')
    await app.navigate('/settings/today')
    await app.press('Show Today')
    await app.press('Back')
    expect([at(app), tabs()]).toEqual(['/calendar', OLD_FIVE])
    await app.press('More options tab')
    expect(app.screen.queryByLabel('Back to Today')).toBeNull()
    for (let i = 0; i < 4; i++) {
      await app.navigate('/settings/today')
      await app.press('Show Today')
      await app.press('Back')
      expect([at(app), tabs()]).toEqual(['/more', i % 2 === 0 ? NEW_FIVE : OLD_FIVE])
      expect(app.screen.queryByLabel('Back to Today') !== null).toBe(i % 2 === 0)
    }
  })

  it('off and on, on the screens under More: they stay open, and the tabs behind them are not built again', async () => {
    const app = await open()
    const calendar = document.querySelector('[role=tablist]')!.parentElement!.querySelector('[aria-label]')!
    await app.press('Today tab')
    await app.press('More')
    await app.press('Display')
    await app.press('Today screen')
    for (let i = 0; i < 2; i++) {
      await app.press('Show Today')
      expect(app.route()).toMatchObject({ pathname: '/settings/today', stack: ['(tabs)', 'settings/menu/[category]', 'settings/today'] })
    }
    expect(calendar.isConnected).toBe(true)
    await app.press('Back')
    await app.press('Back')
    expect([at(app), tabs()]).toEqual(['/more', NEW_FIVE])
  })

  it('what was typed on More, which has the profile beside the menu on a large iPhone on its side, is still there after Today was turned on and off', async () => {
    const app = await open(phone('personal'), { device: { ...DEVICES.iphone, width: 932, height: 430, insets: { top: 0, bottom: 21, left: 59, right: 59 } } })
    const name = () => (app.screen.getByLabel('Your name') as HTMLInputElement).value
    await app.press('More options tab')
    await app.type('Your name', 'Mommy')
    for (const five of [NEW_FIVE, OLD_FIVE]) {
      await app.navigate('/settings/today')
      await app.press('Show Today')
      await app.press('Back')
      expect([at(app), tabs(), name()]).toEqual(['/more', five, 'Mommy'])
    }
  })

  it('a choice that could not be written is taken back, and said', async () => {
    const app = await open()
    app.allowConsoleError(/disk full/)
    await app.navigate('/settings/today')
    const { getDb } = await import('../../lib/db/client')
    const db = await getDb()
    const tx = vi.spyOn(db, 'tx').mockRejectedValueOnce(new Error('disk full'))
    await app.press('Show Today')
    expect(tx).toHaveBeenCalledTimes(1)
    expect(app.natives.alerts.at(-1)).toMatchObject({ title: 'Could not save' })
    await app.answerAlert('OK')
    expect(checked(app, 'Show Today')).toBe('true')
    await app.press('Back')
    expect(tabs()).toEqual(NEW_FIVE)
  })
})

describe('a part of Today that failed, and then a change of any setting', () => {
  /** Today is in front with a part that cannot be drawn, a setting changes, and somebody leaves Today and comes back. */
  async function failedAndBack(): Promise<App> {
    broken.header = true
    const app = await open(phone('shared'))
    app.allowConsoleError(/could not be shown|cannot be shown|The above error/)
    const { KV_KEYS, kvSet } = await import('../../lib/db/kv')
    const { getDb } = await import('../../lib/db/client')
    await act(async () => kvSet(await getDb(), KV_KEYS.backupIncludePhotos, '1'))
    await app.waitForIdle()
    await app.press('Calendar tab')
    await app.press('Today tab')
    return app
  }

  it('Today keeps its tab and its button, and can be switched off and on', async () => {
    const app = await failedAndBack()
    expect([at(app), tabs(), app.screen.queryByLabel('More') !== null]).toEqual(['/today', NEW_FIVE, true])
    await app.navigate('/settings/today')
    expect(checked(app, 'Show Today')).toBe('true')
    await app.press('Show Today')
    expect(checked(app, 'Show Today')).toBe('false')
    await app.press('Show Today')
    expect(checked(app, 'Show Today')).toBe('true')
    await app.press('Show Today')
    await app.press('Back')
    expect([at(app), tabs()]).toEqual(['/calendar', OLD_FIVE])
  })

  it('a tap on the switch takes effect also when that is what is stored already', async () => {
    const app = await open(phone('personal', { show: true }))
    await app.navigate('/settings/today')
    // What the app knew about this device is gone, whatever took it away.
    await act(async () => {
      for (const client of app.natives.queryClients) client.getQueryCache().find({ queryKey: ['today-device'] })!.reset()
    })
    await app.waitForIdle()
    expect(checked(app, 'Show Today')).toBe('false')
    await app.press('Show Today')
    expect(checked(app, 'Show Today')).toBe('true')
    await app.press('Back')
    expect(tabs()).toEqual(NEW_FIVE)
  })
})

describe('More can be reached whatever fails', () => {
  it.each([
    ['the date', 'header', 'The date could not be shown.'],
    ['the whole page', 'page', 'Today could not be shown.'],
  ] as const)('%s cannot be drawn: the button is still there', async (_, part, said) => {
    broken[part] = true
    const app = await open(phone('shared'))
    app.allowConsoleError(/could not be shown|cannot be shown|The above error/)
    expect(at(app)).toBe('/today')
    expect(page()).toContain(said)
    await app.press('More')
    expect(at(app)).toBe('/more')
  })

  it('settings that cannot be read at the start: the five tabs of before, and the calendar', async () => {
    broken.read = true
    const app = await open(phone('shared'))
    app.allowConsoleError(/settings that cannot be read/)
    expect([at(app), tabs()]).toEqual(['/calendar', OLD_FIVE])
    await app.openLink('/today')
    expect(at(app)).toBe('/calendar')
  })
})

describe('a Siri card and the notice', () => {
  /** The labels inside the page that scrolls, in their order. */
  const inPage = (app: App) => Array.from(app.screen.getByTestId('today-page').querySelectorAll('[aria-label]')).map((el) => el.getAttribute('aria-label')!)
  const said = '00000000-0000-4000-8000-000000000001'
  async function withBoth(device: RenderAppOptions['device']) {
    const queue = fakeQueue()
    queue.put(said, JSON.stringify({ version: 1, id: said, command: { kind: 'grocery.add', items: 'milk' }, createdAt: '2026-11-22T14:00:00Z', timeZone: 'America/New_York', source: 'siri', locked: true, voiceOnly: null }))
    const app = await open(phone('shared'), { device })
    app.allowConsoleError(/could not be shown|cannot be shown|The above error/)
    const { startCommandRuntime } = await import('../../components/commands/commandRuntime')
    const stop = startCommandRuntime(queue as unknown as CommandsModule)
    await app.waitForIdle()
    expect([app.screen.has('Add milk?'), app.screen.queryByTestId('today-notice') !== null]).toEqual([true, true])
    return { app, stop }
  }

  it.each([
    ['the page', false],
    ['a page that cannot be drawn', true],
  ])('on an iPhone they scroll with %s, so that they cannot push the button to More off the screen', async (_, fails) => {
    broken.page = fails
    const { app, stop } = await withBoth('iphone')
    const labels = inPage(app)
    const order = ['Discard', 'Keep Today', 'More'].map((label) => labels.indexOf(label))
    expect(order).toEqual([...order].sort((a, b) => a - b))
    expect(order).not.toContain(-1)
    await app.press('Keep Today')
    await app.press('Discard')
    expect(inPage(app)).toContain('More')
    // Said once, also when a part of the page was drawn again.
    expect(app.natives.announcements.filter((text) => text === NOTICE)).toHaveLength(1)
    stop()
  })

  it('on an iPad they stay above the page', async () => {
    const { app, stop } = await withBoth('ipad')
    for (const label of ['Discard', 'Keep Today']) expect(inPage(app)).not.toContain(label)
    stop()
  })
})

describe('an Android device', () => {
  it.each(['shared', 'personal'] as const)('mode %s, whatever is stored: five tabs with More, the calendar, and no notice', async (mode) => {
    const { Platform } = (await import('react-native')) as unknown as { Platform: { OS: string } }
    Platform.OS = 'android'
    try {
      const app = await open(phone(mode, { show: true, start: true }))
      expect([at(app), tabs(), app.screen.has(NOTICE)]).toEqual(['/calendar', OLD_FIVE, false])
      await app.press('More options tab')
      expect(app.screen.queryByLabel('Back to Today')).toBeNull()
      await app.press('Display')
      expect(app.screen.queryByLabel('Today screen')).toBeNull()
      await app.openLink('/today')
      expect(at(app)).toBe('/calendar')
      await app.navigate('/settings/today')
      expect([app.screen.has('The Today screen is not available on this device yet.'), app.screen.queryByLabel('Show Today')]).toEqual([true, null])
    } finally {
      Platform.OS = 'ios'
    }
  })
})

describe('sizes', () => {
  const upright = (width: number, height: number): DeviceSpec => ({ ...DEVICES.iphone, width, height })
  const onItsSide = (width: number, height: number): DeviceSpec => ({ ...DEVICES.iphone, width, height, insets: { top: 0, bottom: 21, left: 59, right: 59 } })
  it.each([
    ['375 x 667', upright(375, 667)],
    ['393 x 852', upright(393, 852)],
    ['430 x 932', upright(430, 932)],
    ['667 x 375', onItsSide(667, 375)],
    ['852 x 393', onItsSide(852, 393)],
    ['932 x 430', onItsSide(932, 430)],
  ])('%s: five tabs, and the button says More after the date and before the events', async (_, device) => {
    const app = await open(phone('shared', { start: true }), { device })
    expect([at(app), tabs()]).toEqual(['/today', NEW_FIVE])
    const labels = app.screen.getAllByLabel(/./).map((el) => el.getAttribute('aria-label')!)
    const place = (label: RegExp) => labels.findIndex((l) => label.test(l))
    expect(place(/^Tuesday, December 1, /)).toBeLessThan(place(/^More$/))
    expect(place(/^More$/)).toBeLessThan(place(/Dentist/))
    await app.press('More')
    await app.press('Back to Today')
    expect(at(app)).toBe('/today')
  })

  it('an iPad in a narrow Split View keeps its More tab and has no button', async () => {
    const app = await open(phone('personal'), { device: { ...DEVICES.ipad, width: 320, height: 810 } })
    expect(tabs()).toEqual(['Today tab', ...OLD_FIVE])
    await app.press('Today tab')
    expect(app.screen.queryByLabel('More')).toBeNull()
    await app.press('More options tab')
    expect(app.screen.queryByLabel('Back to Today')).toBeNull()
  })
})
