// @vitest-environment jsdom
/**
 * Sleep mode wired into the real idle machine, presentation gate and timers (#174), on a fake clock: how many
 * times expo-keep-awake is switched on and off through bedtime, a tap, the idle time and wake time, and how the
 * dark screen hands over to a sheet. Only the leaves are stubbed (settings, the two overlays, expo modules).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createElement, type ReactElement } from 'react'
import { SCREENSAVER_DEFAULTS } from '../../lib/screensaver/settings'
import { SLEEP_DEFAULTS, type SleepSettings } from '../../lib/screensaver/sleep-window'
import { byTestId, mount } from '../testing/mount'

const state = vi.hoisted(() => ({
  active: true,
  sleep: null as unknown,
  screensaver: null as unknown,
  keepScreenOn: false,
  keepAwake: { activate: 0, deactivate: 0 },
}))

vi.mock('react-native', async () => ({
  ...(await import('../testing/rn-dom-mock')).reactNativeMock,
  Keyboard: { addListener: () => ({ remove: () => {} }) },
  Dimensions: { get: () => ({ height: 1000, width: 800 }) },
}))
vi.mock('expo-keep-awake', () => ({
  activateKeepAwakeAsync: async () => {
    state.keepAwake.activate++
  },
  deactivateKeepAwake: async () => {
    state.keepAwake.deactivate++
  },
}))
vi.mock('expo-router', () => ({ useSegments: () => [] }))
vi.mock('../../contexts/HouseholdContext', () => ({ useHousehold: () => ({ household: { timezone: 'UTC' } }) }))
vi.mock('../../hooks/useTimeFormat', () => ({ useTimeFormat: () => ({ preference: '24h' }) }))
vi.mock('../../hooks/useAppActive', () => ({ useAppActive: () => state.active }))
vi.mock('../../hooks/useScreensaverSettings', () => ({ useScreensaverSettings: () => ({ settings: state.screensaver, loading: false }) }))
vi.mock('../../hooks/useReturnHome', () => ({ useReturnHome: () => () => {} }))
vi.mock('../../hooks/useTodaySettings', () => ({ useTodaySettings: () => ({ band: 'off' }) }))
vi.mock('../../hooks/useKeepScreenOn', () => ({ useKeepScreenOn: () => ({ on: state.keepScreenOn, setOn: async () => {} }) }))
vi.mock('../../hooks/useSleepSettings', () => ({ useSleepSettings: () => ({ settings: state.sleep, loading: false, update: async () => state.sleep }) }))
vi.mock('./Screensaver', () => ({
  Screensaver: (p: { visible: boolean }) => createElement('div', { 'data-testid': 'saver', 'data-visible': String(p.visible) }),
}))
vi.mock('./SleepOverlay', () => ({
  SleepOverlay: (p: { visible: boolean; onWake: () => void }) =>
    createElement('div', { 'data-testid': 'sleep', 'data-visible': String(p.visible), onClick: p.onWake }),
}))

const { ScreensaverProvider } = await import('./ScreensaverProvider')
const { usePresented } = await import('../../hooks/usePresented')
const { presentation } = await import('../../lib/screensaver/presented')
const { sleepControl } = await import('../../lib/screensaver/sleep-control')

/** A stand-in for a sheet or Modal: registers with the gate while open. */
function Sheet({ open }: { open: boolean }) {
  const shown = usePresented(open)
  return shown ? createElement('div', { 'data-testid': 'sheet' }) : null
}

const BEDTIME = Date.parse('2026-03-10T22:00:00Z')
const WAKE_TIME = Date.parse('2026-03-11T06:00:00Z')

function setup(over: { sleep?: Partial<SleepSettings>; idleMinutes?: number } = {}) {
  state.sleep = { ...SLEEP_DEFAULTS, days: [...SLEEP_DEFAULTS.days], enabled: true, bedtime: '22:00', wakeTime: '06:00', ...over.sleep }
  state.screensaver = { ...SCREENSAVER_DEFAULTS, enabled: true, idleMinutes: over.idleMinutes ?? 2 }
}

let m: ReturnType<typeof mount>
const tree = (sheetOpen = false): ReactElement => createElement(ScreensaverProvider, null, createElement(Sheet, { open: sheetOpen }))
const visible = (id: string) => byTestId(m.host, id)!.getAttribute('data-visible') === 'true'
const sheetUp = () => byTestId(m.host, 'sheet') !== null

/** Move the fake clock on in act-sized steps, so effects that set the next timer run between steps. */
function elapse(ms: number, step = 1000) {
  for (let left = ms; left > 0; left -= step) m.act(() => void vi.advanceTimersByTime(Math.min(step, left)))
}
/** Run up to `ms` and stop at the exact instant `at`. */
const elapseTo = (at: number, step?: number) => elapse(at - Date.now(), step)

beforeEach(() => {
  vi.useFakeTimers({ now: BEDTIME - 30_000 })
  state.active = true
  state.keepAwake = { activate: 0, deactivate: 0 }
  state.keepScreenOn = false
  setup()
})
afterEach(() => {
  m?.unmount()
  // The gate is a module singleton: let a dismissal the test left half done finish, so the next test starts clean.
  presentation.overlayHidden()
  vi.advanceTimersByTime(2000)
  vi.useRealTimers()
  document.body.innerHTML = ''
})

describe('keep-awake through a night', () => {
  it('is held by day, released at bedtime, held through a tap, released again when idle, held again at wake time', () => {
    m = mount(tree())
    elapse(2000)
    // Before bedtime: the screensaver is on, so the screen is held awake.
    expect(state.keepAwake).toEqual({ activate: 1, deactivate: 0 })
    expect(visible('sleep')).toBe(false)

    // Bedtime: dark screen up, keep-awake released so iOS Auto-Lock can turn the screen off.
    elapseTo(BEDTIME)
    expect(visible('sleep')).toBe(true)
    expect(state.keepAwake).toEqual({ activate: 1, deactivate: 1 })

    // A tap wakes it: held again, overlay gone.
    m.act(() => byTestId(m.host, 'sleep')!.click())
    expect(visible('sleep')).toBe(false)
    expect(state.keepAwake).toEqual({ activate: 2, deactivate: 1 })

    // Still awake just before the idle time (2 minutes since the tap)...
    elapse(119_000)
    expect(visible('sleep')).toBe(false)
    expect(state.keepAwake).toEqual({ activate: 2, deactivate: 1 })
    // ...and dark again once it has been idle that long.
    elapse(3000)
    elapse(2000)
    expect(visible('sleep')).toBe(true)
    expect(visible('saver')).toBe(false)
    expect(state.keepAwake).toEqual({ activate: 2, deactivate: 2 })

    // Wake time: back to normal.
    elapseTo(WAKE_TIME, 60_000)
    expect(visible('sleep')).toBe(false)
    expect(state.keepAwake).toEqual({ activate: 3, deactivate: 2 })
  })

  it('a touch while awake keeps it awake: the idle time counts from the last touch', () => {
    m = mount(tree())
    elapseTo(BEDTIME)
    m.act(() => byTestId(m.host, 'sleep')!.click())
    elapse(90_000)
    // The root view's touch listener (any touch on the app).
    const root = m.host.firstElementChild as HTMLElement
    m.act(() => void root.dispatchEvent(new Event('touchstart', { bubbles: true })))
    elapse(100_000)
    expect(visible('sleep')).toBe(false)
  })

  it('does nothing at all when sleep mode is off', () => {
    setup({ sleep: { enabled: false } })
    m = mount(tree())
    elapseTo(BEDTIME + 60_000)
    expect(visible('sleep')).toBe(false)
    expect(state.keepAwake.deactivate).toBe(0)
  })

  it('releases keep-awake from the schedule even while the app is inactive (Control Center), and shows the overlay once active', () => {
    m = mount(tree())
    elapse(2000)
    expect(state.keepAwake).toEqual({ activate: 1, deactivate: 0 })
    state.active = false
    m.rerender(tree())
    elapseTo(BEDTIME)
    expect(visible('sleep')).toBe(false)
    expect(state.keepAwake).toEqual({ activate: 1, deactivate: 1 })
    state.active = true
    m.rerender(tree())
    elapse(1000)
    expect(visible('sleep')).toBe(true)
    expect(state.keepAwake).toEqual({ activate: 1, deactivate: 1 })
  })

  it('re-decides when the app returns after the clock jumped past wake time while it slept', () => {
    m = mount(tree())
    elapseTo(BEDTIME)
    expect(visible('sleep')).toBe(true)
    state.active = false
    m.rerender(tree())
    // The suspended app's timers did not run; the clock is now after wake time.
    vi.setSystemTime(WAKE_TIME + 120_000)
    state.active = true
    m.rerender(tree())
    elapse(2000)
    expect(visible('sleep')).toBe(false)
  })
})

describe('a notification tap at night', () => {
  it('starts a temporary wake like a tap, so the screen does not go dark again after the hand-off', () => {
    m = mount(tree())
    elapseTo(BEDTIME)
    expect(visible('sleep')).toBe(true)
    expect(state.keepAwake).toEqual({ activate: 1, deactivate: 1 })
    // What app/_layout.tsx does for a tap: wake, then ask to present the target.
    const ran = vi.fn()
    m.act(() => {
      sleepControl.wake()
      presentation.requestPresent(ran)
    })
    elapse(1500)
    expect(ran).toHaveBeenCalledOnce()
    expect(visible('sleep')).toBe(false)
    expect(state.keepAwake).toEqual({ activate: 2, deactivate: 1 })
    // Past the 3 s the overlay would have waited, and well inside the idle time: still awake.
    elapse(10_000)
    expect(visible('sleep')).toBe(false)
    elapse(100_000)
    expect(visible('sleep')).toBe(false)
    // Idle for the screensaver's idle time (2 minutes): dark again.
    elapse(30_000)
    expect(visible('sleep')).toBe(true)
  })
})

describe('hand-off with sheets', () => {
  it('a sheet open at bedtime keeps the dark screen down, keep-awake is still released, and it comes up once the sheet closes', () => {
    m = mount(tree())
    elapse(2000)
    expect(state.keepAwake).toEqual({ activate: 1, deactivate: 0 })
    m.rerender(tree(true))
    elapse(1000)
    expect(sheetUp()).toBe(true)
    // The sheet blocks the idle machine: normal Auto-Lock already applies.
    expect(state.keepAwake).toEqual({ activate: 1, deactivate: 1 })

    elapseTo(BEDTIME)
    // Never presented under the sheet (iOS would refuse it and never retry).
    expect(visible('sleep')).toBe(false)
    expect(sheetUp()).toBe(true)
    expect(state.keepAwake).toEqual({ activate: 1, deactivate: 1 })

    m.rerender(tree(false))
    elapse(500)
    // Still settling: the sheet's own dismissal has to finish first.
    expect(visible('sleep')).toBe(false)
    elapse(1500)
    expect(visible('sleep')).toBe(true)
    expect(state.keepAwake).toEqual({ activate: 1, deactivate: 1 })
  })

  it('a presentation requested while it is dark takes it down WITHOUT a wake, and it returns when that closes', () => {
    m = mount(tree())
    elapseTo(BEDTIME)
    expect(visible('sleep')).toBe(true)
    expect(state.keepAwake).toEqual({ activate: 1, deactivate: 1 })

    m.rerender(tree(true))
    elapse(1500)
    expect(visible('sleep')).toBe(false)
    expect(sheetUp()).toBe(true)
    // No wake: keep-awake was not switched back on.
    expect(state.keepAwake).toEqual({ activate: 1, deactivate: 1 })

    m.rerender(tree(false))
    elapse(2500)
    expect(sheetUp()).toBe(false)
    expect(visible('sleep')).toBe(true)
    expect(state.keepAwake).toEqual({ activate: 1, deactivate: 1 })
  })

  it('a request that never presents anything does not keep it away for good', () => {
    m = mount(tree())
    elapseTo(BEDTIME)
    expect(visible('sleep')).toBe(true)
    const ran = vi.fn()
    m.act(() => presentation.requestPresent(ran))
    elapse(1500)
    expect(ran).toHaveBeenCalledOnce()
    expect(visible('sleep')).toBe(false)
    elapse(4000)
    expect(visible('sleep')).toBe(true)
  })

  it('the screensaver overlay is taken down first when bedtime arrives', () => {
    setup({ idleMinutes: 1 })
    vi.setSystemTime(BEDTIME - 90_000)
    m = mount(tree())
    // A minute without a touch: the screensaver is up, and bedtime is still half a minute away.
    elapse(62_000)
    expect(visible('saver')).toBe(true)
    expect(visible('sleep')).toBe(false)
    elapseTo(BEDTIME)
    elapse(2000)
    expect(visible('saver')).toBe(false)
    expect(visible('sleep')).toBe(true)
  })
})

/** Whether the screen is held now: every switch-on has its switch-off. */
const held = () => state.keepAwake.activate - state.keepAwake.deactivate

describe('"Keep the screen on" (#180) with the sleep schedule and sheets', () => {
  const screensaverOff = () => (state.screensaver = { ...SCREENSAVER_DEFAULTS, enabled: false, idleMinutes: 2 })

  it('holds the screen with the screensaver off, lets go at bedtime, holds it through a tap and again at wake time', () => {
    state.keepScreenOn = true
    screensaverOff()
    m = mount(tree())
    expect(held()).toBe(1)

    elapseTo(BEDTIME)
    expect(visible('sleep')).toBe(true)
    expect(held()).toBe(0)

    m.act(() => byTestId(m.host, 'sleep')!.click())
    expect(held()).toBe(1)
    elapse(3 * 60_000)
    expect(visible('sleep')).toBe(true)
    expect(held()).toBe(0)

    elapseTo(WAKE_TIME, 60_000)
    expect(held()).toBe(1)
    expect(visible('saver')).toBe(false)
  })

  it('keeps the screen held under an open sheet (the screensaver alone lets go there)', () => {
    state.keepScreenOn = true
    m = mount(tree(true))
    expect(sheetUp()).toBe(true)
    expect(held()).toBe(1)
    // And never twice: one owner, one activation.
    elapse(10_000)
    expect(state.keepAwake).toEqual({ activate: 1, deactivate: 0 })
  })

  it('one hold for both reasons, and turning the switch off under a sheet lets go at once', () => {
    state.keepScreenOn = true
    m = mount(tree())
    expect(state.keepAwake).toEqual({ activate: 1, deactivate: 0 })
    m.rerender(tree(true))
    expect(state.keepAwake).toEqual({ activate: 1, deactivate: 0 })
    state.keepScreenOn = false
    m.rerender(tree(true))
    expect(held()).toBe(0)
  })

  it('still runs the screensaver when it is on', () => {
    state.keepScreenOn = true
    state.sleep = { ...SLEEP_DEFAULTS, enabled: false }
    m = mount(tree())
    elapse(2 * 60_000 + 1000)
    expect(visible('saver')).toBe(true)
    expect(held()).toBe(1)
  })
})
