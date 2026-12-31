/**
 * What the app opens on (docs/specs/today-screen.md 5.2, 5.3 and 13: journeys 1 and 10, and the part of 11 about
 * unchanged iPhones). Every app here starts as the device itself would: `start: 'default'`.
 */
import { act } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { saveDeviceMode } from '../../lib/device-mode-store'
import { exportJson } from '../../lib/db/backup'
import { saveTodaySettings } from '../../lib/today/store'
import type { DeviceMode } from '../../lib/device-mode'
import type { TodayDeviceSettings } from '../../lib/today/settings'
import { renderApp, type App, type RenderAppOptions } from '../harness/app'
import { seedHousehold, type SeedFn } from '../harness/seed'
import { DEVICES } from '../harness/world'

// Every frame of the rail: the tab in front, and the first tab of all. And every time the calendar is drawn.
const seen = vi.hoisted(() => ({ rail: [] as string[], calendar: 0 }))
vi.mock('../../components/layout/RailTabBar', async (original) => {
  const m = await original<typeof import('../../components/layout/RailTabBar')>()
  return {
    ...m,
    RailTabBar: (props: Parameters<typeof m.RailTabBar>[0]) => {
      seen.rail.push(`${props.state.routeNames[props.state.index]} of ${props.state.routeNames[0]}`)
      return m.RailTabBar(props)
    },
  }
})
vi.mock('../../hooks/useCalendarDayLink', async (original) => {
  const m = await original<typeof import('../../hooks/useCalendarDayLink')>()
  return {
    ...m,
    useCalendarDayLink: (...args: Parameters<typeof m.useCalendarDayLink>) => {
      seen.calendar += 1
      return m.useCalendarDayLink(...args)
    },
  }
})
// Makes that many reads of the Today settings fail.
const disk = vi.hoisted(() => ({ failures: 0 }))
vi.mock('../../lib/device-mode-store', async (original) => {
  const m = await original<typeof import('../../lib/device-mode-store')>()
  return {
    ...m,
    effectiveDeviceMode: async (...args: Parameters<typeof m.effectiveDeviceMode>) => {
      if (disk.failures > 0) {
        disk.failures -= 1
        throw new Error('disk')
      }
      return m.effectiveDeviceMode(...args)
    },
  }
})
const forget = () => void Object.assign(seen, { rail: [], calendar: 0 })
beforeEach(() => {
  forget()
  disk.failures = 0
})

const NOTICE = 'New: Today. The calendar is the next tab.'
const FIVE = ['Calendar tab', 'Tasks tab', 'Lists tab', 'Meals tab', 'More options tab']
const tabs = () => Array.from(document.querySelectorAll('[role=tablist] [aria-label]')).map((e) => e.getAttribute('aria-label'))
const notice = (app: App) => app.screen.queryByText(NOTICE) !== null
const kv = (app: App, key: string) => app.db.get<{ value: string }>('SELECT value FROM kv WHERE key = ?', key)?.value

/** An install from before this version, as the device mode and the choices leave it. No mode: it was never asked. */
const existing =
  (mode?: DeviceMode, chosen?: TodayDeviceSettings): SeedFn =>
  async (ctx) => {
    await seedHousehold(ctx)
    if (mode) await saveDeviceMode(ctx.driver, mode)
    if (chosen) await saveTodaySettings(ctx.driver, chosen)
  }
const open = (seed: SeedFn | 'fresh', options: RenderAppOptions = {}) => renderApp({ seed, start: 'default', ...options })

describe('a shared iPad (journeys 1 and 10)', () => {
  it.each([
    ['chosen as a shared display', 'shared' as const],
    ['never asked', undefined],
  ])('%s: it starts on Today, and no frame shows the calendar or another order of the tabs', async (_, mode) => {
    const app = await open(existing(mode))
    expect(app.route()).toMatchObject({ pathname: '/today', stack: ['(tabs)'] })
    expect(tabs()).toEqual(['Today tab', ...FIVE])
    expect(new Set(seen.rail)).toEqual(new Set(['today/index of today/index']))
    expect(seen.calendar).toBe(0)
    await app.press('Calendar tab')
    expect(seen.calendar).toBeGreaterThan(0)
  })

  it('"Open on Calendar": the calendar now and after each restart, Today keeps its tab, and the notice is gone', async () => {
    const app = await open(existing('shared'))
    const synced = app.db.all('SELECT * FROM change_log')
    expect(notice(app)).toBe(true)
    // VoiceOver says it, once.
    expect(app.natives.announcements.filter((said) => said === NOTICE)).toHaveLength(1)
    await app.press('Open on Calendar')
    expect(app.route()).toMatchObject({ pathname: '/calendar', stack: ['(tabs)'] })
    expect(JSON.parse(kv(app, 'today.device')!)).toEqual({ start: false, goBack: false })
    expect(app.db.all('SELECT * FROM change_log')).toEqual(synced)
    for (let i = 0; i < 2; i++) {
      forget()
      await app.relaunch()
      expect([app.route().pathname, tabs()]).toEqual(['/calendar', ['Today tab', ...FIVE]])
      expect(new Set(seen.rail)).toEqual(new Set(['calendar/index of today/index']))
      await app.press('Today tab')
      expect(notice(app)).toBe(false)
    }
  })

  it('"Keep Today": the notice goes and does not come back; Today stays the start', async () => {
    const app = await open(existing('shared'))
    await app.press('Keep Today')
    expect([app.route().pathname, notice(app)]).toEqual(['/today', false])
    expect(kv(app, 'today.device')).toBeUndefined()
    await app.relaunch()
    expect([app.route().pathname, notice(app)]).toEqual(['/today', false])
  })

  it('a restart before anybody answered: the notice is still there', async () => {
    const app = await open(existing('shared'))
    await app.relaunch()
    expect([app.route().pathname, notice(app)]).toEqual(['/today', true])
  })

  it('in portrait the same, with the tabs at the bottom', async () => {
    const app = await open(existing('shared'), { device: { ...DEVICES.ipad, width: 810, height: 1080 } })
    expect([app.route().pathname, notice(app), tabs()]).toEqual(['/today', true, ['Today tab', ...FIVE]])
    expect(seen.calendar).toBe(0)
  })

  it('Today turned off: five tabs, the calendar and no notice', async () => {
    const app = await open(existing('shared', { show: false }))
    expect([app.route().pathname, tabs()]).toEqual(['/calendar', FIVE])
    await app.openLink('/today')
    expect(app.route().pathname).toBe('/calendar')
  })

  it('a choice from before this version keeps the tab, and is told about the new start', async () => {
    const app = await open(existing('shared', { show: true }))
    expect([app.route().pathname, notice(app)]).toEqual(['/today', true])
  })

  it('settings that cannot be read at the start: the calendar, and Today has its tab once they can', async () => {
    const app = await open(existing('shared', { show: true }))
    app.allowConsoleError(/\[skylite:today\]/)
    disk.failures = 1
    await app.relaunch()
    expect([app.route().pathname, tabs()]).toEqual(['/calendar', ['Today tab', ...FIVE]])
  })
})

describe('the setting', () => {
  it('"Open the app on Today" follows the device mode until it is chosen, and goes with "Show Today"', async () => {
    const app = await open(existing('personal'))
    const checked = () => app.screen.queryByLabel('Open the app on Today')?.getAttribute('aria-checked')
    await app.navigate('/settings/today')
    expect(checked()).toBe('false')
    await app.press('Open the app on Today')
    expect(checked()).toBe('true')
    await app.press('Show Today')
    expect(checked()).toBeUndefined()
    await app.relaunch()
    expect([app.route().pathname, tabs()]).toEqual(['/calendar', FIVE])
    await app.navigate('/settings/today')
    await app.press('Show Today')
    // The choice was kept while the tab was off.
    expect(checked()).toBe('true')
    await app.relaunch()
    expect([app.route().pathname, notice(app)]).toEqual(['/today', false])
  })

  it('a personal iPad that becomes a shared display opens on Today from then on, and back', async () => {
    const app = await open(existing('personal'))
    expect([app.route().pathname, tabs()]).toEqual(['/calendar', ['Today tab', ...FIVE]])
    await app.navigate('/settings/shared-display')
    await app.press(/^On the wall/)
    expect(app.route().pathname).toBe('/settings/shared-display')
    await app.relaunch()
    expect([app.route().pathname, notice(app)]).toEqual(['/today', true])
    await app.press('Keep Today')
    await app.navigate('/settings/shared-display')
    await app.press(/^With me/)
    await app.relaunch()
    expect(app.route().pathname).toBe('/calendar')
  })
})

describe('an iPhone that never chose (journey 11; the rest is in today-iphone.test.tsx)', () => {
  it.each(['personal', undefined] as const)('mode %s: five tabs, the calendar, no notice, and nothing is stored for Today', async (mode) => {
    const app = await open(existing(mode), { device: 'iphone' })
    expect([app.route().pathname, tabs()]).toEqual(['/calendar', FIVE])
    expect(notice(app)).toBe(false)
    await app.relaunch()
    expect(app.route().pathname).toBe('/calendar')
    expect(app.db.all("SELECT key FROM kv WHERE key LIKE 'today.%'")).toEqual([])
  })
})

describe('the calendar in front', () => {
  it.each([
    ['an iPhone', 'iphone', 'personal'],
    ['a personal iPad', 'ipad', 'personal'],
  ] as const)('%s: settings that it does not show are written, and it is not drawn again', async (_, device, mode) => {
    const app = await open(existing(mode), { device })
    expect(app.route().pathname).toBe('/calendar')
    const { KV_KEYS, kvSet } = await import('../../lib/db/kv')
    const { getDb } = await import('../../lib/db/client')
    forget()
    for (let i = 0; i < 5; i++) {
      await act(async () => kvSet(await getDb(), KV_KEYS.backupIncludePhotos, String(i)))
      await app.waitForIdle()
    }
    expect(seen.calendar).toBe(0)
  })
})

describe('a start with its own target', () => {
  const withEvent: SeedFn = async (ctx) => {
    await existing('shared')(ctx)
    const h = (await ctx.repos.households.get())!
    await ctx.repos.events.create({ id: 'ev-1', household_id: h.id, title: 'Dentist', start_time: '2026-12-01T15:00:00', end_time: '2026-12-01T16:00:00', memberIds: [] })
  }

  it('a deep link opens its screen, not Today', async () => {
    const app = await open(withEvent)
    await app.relaunch('/event/ev-1')
    expect(app.route()).toMatchObject({ pathname: '/event/ev-1', stack: ['event/[id]'] })
    await app.relaunch('/lists')
    expect(app.route()).toMatchObject({ pathname: '/lists', stack: ['(tabs)'] })
    expect(seen.calendar).toBe(0)
  })

  it('a tapped notification opens its event, and Today is behind it', async () => {
    const app = await open(withEvent)
    app.natives.notifications.lastResponse = { actionIdentifier: 'default', notification: { date: 1, request: { identifier: 'n1', content: { data: { eventId: 'ev-1' } } } } }
    await app.relaunch()
    expect(app.route()).toMatchObject({ pathname: '/event/ev-1', stack: ['(tabs)', 'event/[id]'] })
    await app.press('Back')
    expect(app.route().pathname).toBe('/today')
    expect(seen.calendar).toBe(0)
  })

  it('"Change it" said to Siri opens the event form over Today', async () => {
    const app = await open(withEvent)
    const { eventToChange } = await import('../../components/commands/eventToChange')
    await act(async () => eventToChange.set({ id: 'held-1', event: { title: 'Haircut', start: '2026-12-02T10:00:00', end: '2026-12-02T11:00:00', allDay: false } } as never))
    await app.waitForIdle()
    expect(app.screen.dialogs()).toHaveLength(1)
    expect(app.screen.has('New Event')).toBe(true)
    await app.press('Cancel')
    expect(app.route().pathname).toBe('/today')
  })
})

describe('a restore', () => {
  it('on a new iPad: Today, without the notice, although the old one opened on the calendar', async () => {
    let backup = ''
    const old = await open(async (ctx) => {
      await existing('shared', { start: false })(ctx)
      backup = JSON.stringify(await exportJson(ctx.driver, { appVersion: '1.0.0' }))
    })
    expect(old.route().pathname).toBe('/calendar')
    await old.unmount()
    forget()

    const app = await open('fresh', { natives: (w) => void w.pickers.documents.push({ name: 'backup.json', text: backup }) })
    expect(app.route().pathname).toBe('/onboarding')
    await app.press('Restore from a backup')
    await app.answerAlert(/^Restore|^Replace/)
    await app.answerAlert('OK')
    expect([app.route().pathname, notice(app)]).toEqual(['/today', false])
    expect(seen.calendar).toBe(0)
  })

  it("in Settings: it keeps this iPad's own start", async () => {
    let backup = ''
    const app = await open(async (ctx) => {
      await existing('shared')(ctx)
      backup = JSON.stringify(await exportJson(ctx.driver, { appVersion: '1.0.0' }))
    })
    app.natives.pickers.documents.push({ name: 'backup.json', text: backup })
    await app.press('Open on Calendar')
    await app.navigate('/settings/data')
    await app.press('Restore from backup')
    await app.answerAlert(/^Restore|^Replace/)
    await app.answerAlert('OK')
    expect(app.route().pathname).toBe('/calendar')
    await app.press('Today tab')
    expect(notice(app)).toBe(false)
  })
})
