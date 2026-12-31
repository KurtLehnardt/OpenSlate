/** When the file is written while the app has a screen (docs/specs/widgets.md, section 4.1). */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { LONGEST_PAUSE_MS, MIN_WAIT_MS, PARTIAL_TRIES, PAUSE_MS, RETRY_MS, RETURN_MS, SNAPSHOT_TABLES, startWidgetTriggers } from './triggers'
import type { RunOptions, RunResult } from './writer'

const HOUR = 3_600_000

/** A place where listeners wait. */
function signal<T extends unknown[]>() {
  const listeners = new Set<(...args: T) => void>()
  return {
    listeners,
    subscribe: (fn: (...args: T) => void) => (listeners.add(fn), () => void listeners.delete(fn)),
    send: (...args: T) => [...listeners].forEach((fn) => fn(...args)),
  }
}

let state: string
let held: boolean
let reading: boolean
let settings: boolean
let answer: () => Promise<RunResult>
let runs: { at: number; options: RunOptions | undefined }[]
let offScreen: (work: () => Promise<unknown>) => Promise<unknown>
let drop: ReturnType<typeof vi.fn<() => void>>
let forget: ReturnType<typeof vi.fn<() => void>>
const table = signal<[string]>()
const calendar = signal()
const app = signal<[string]>()
const lock = signal()
let stop: () => void

const start = () => {
  stop = startWidgetTriggers({
    writer: { run: (options) => (runs.push({ at: Date.now(), options }), answer()), drop, erase: async () => undefined },
    tables: table.subscribe,
    settingsChanged: async () => settings,
    calendars: { changed: calendar.subscribe, reading: () => reading, forget },
    app: { state: () => state, subscribe: app.subscribe },
    lock: { held: () => held, subscribe: lock.subscribe },
    offScreen: (work) => offScreen(work),
  })
}
const pass = (ms: number) => vi.advanceTimersByTimeAsync(ms)
const go = async (next: string) => {
  state = next
  app.send(next)
  await pass(0)
}
/** Started, and the first run is over. */
const settled = async () => {
  start()
  await pass(RETURN_MS)
  expect(runs).toHaveLength(1)
  runs = []
}
const written = (next = Date.now() + HOUR): Promise<RunResult> => Promise.resolve({ status: 'written', next, partial: false })

beforeEach(() => {
  vi.useFakeTimers({ now: Date.parse('2027-05-13T19:40:00Z') })
  state = 'active'
  held = reading = settings = false
  answer = () => written()
  runs = []
  offScreen = (work) => work()
  drop = vi.fn<() => void>()
  forget = vi.fn<() => void>()
})
afterEach(() => {
  stop()
  expect(vi.getTimerCount()).toBe(0)
  for (const s of [table, calendar, app, lock]) expect(s.listeners.size).toBe(0)
  vi.useRealTimers()
})

describe('at the start and at the return to the screen', () => {
  it('nothing is built in the first seconds, whatever changes', async () => {
    start()
    for (let ms = 0; ms < RETURN_MS - 100; ms += 100) {
      table.send('events')
      await pass(100)
    }
    expect(runs).toEqual([])
    await pass(PAUSE_MS)
    expect(runs).toHaveLength(1)
  })

  it('the same after a return, where what was suspended in the middle is dropped', async () => {
    await settled()
    await go('background')
    runs = []
    drop.mockClear()
    await pass(HOUR)
    await go('active')
    expect(drop).toHaveBeenCalledOnce()
    await pass(RETURN_MS - 1)
    expect(runs).toEqual([])
    await pass(1)
    expect(runs).toMatchObject([{ options: undefined }])
  })

  it('it waits until the screens have read the calendars', async () => {
    reading = true
    start()
    await pass(RETURN_MS + 5 * PAUSE_MS)
    expect(runs).toEqual([])
    reading = false
    await pass(PAUSE_MS)
    expect(runs).toHaveLength(1)
  })

  it('Control Center is no return', async () => {
    await settled()
    await go('inactive')
    await go('active')
    await pass(RETURN_MS)
    expect(runs).toEqual([])
  })
})

describe('after a change', () => {
  it('one run, a second after the last one', async () => {
    await settled()
    for (const name of ['events', 'event_members', 'tasks', '*']) {
      table.send(name)
      await pass(PAUSE_MS - 1)
    }
    expect(runs).toEqual([])
    await pass(1)
    expect(runs).toHaveLength(1)
  })

  it.each([...SNAPSHOT_TABLES, '*'])('of %s', async (name) => {
    await settled()
    table.send(name)
    await pass(PAUSE_MS)
    expect(runs).toHaveLength(1)
  })

  it.each(['lists', 'list_items', 'recipes', 'media', 'ics_status', 'change_log'])('not of %s', async (name) => {
    await settled()
    table.send(name)
    await pass(PAUSE_MS)
    expect(runs).toEqual([])
  })

  it('of a setting only when the file depends on it', async () => {
    await settled()
    table.send('kv')
    await pass(PAUSE_MS)
    expect(runs).toEqual([])
    settings = true
    table.send('kv')
    await pass(PAUSE_MS)
    expect(runs).toHaveLength(1)
  })

  it('changes without a pause still give a run, and not one for each', async () => {
    await settled()
    for (let ms = 0; ms < 60_000; ms += 900) {
      table.send('tasks')
      await pass(900)
    }
    expect(runs.length).toBeGreaterThanOrEqual(3)
    expect(runs.length).toBeLessThanOrEqual(60_000 / LONGEST_PAUSE_MS)
  })

  it('and while the screens read a calendar, the longest pause does not make it ask without end', async () => {
    await settled()
    reading = true
    table.send('tasks')
    await pass(LONGEST_PAUSE_MS)
    const timers = vi.spyOn(globalThis, 'setTimeout')
    table.send('tasks')
    await pass(PAUSE_MS * 5)
    expect(timers.mock.calls.length).toBeLessThanOrEqual(7)
    expect(runs).toEqual([])
    timers.mockRestore()
  })

  it('that the poll of the external calendars has found', async () => {
    await settled()
    calendar.send()
    await pass(PAUSE_MS)
    expect(runs).toHaveLength(1)
  })
})

describe('what is remembered of the calendars', () => {
  it.each(['tasks', 'task_completions', 'events', 'members', 'households', 'meal_series', 'kv'])('stays after a change of %s', async (name) => {
    settings = true
    await settled()
    table.send(name)
    await pass(PAUSE_MS)
    expect(runs).toHaveLength(1)
    expect(forget).not.toHaveBeenCalled()
  })

  it.each([
    ['a calendar has changed', () => calendar.send()],
    ['a subscription has changed', () => table.send('ics_subscriptions')],
    ['all data was replaced', () => table.send('*')],
    ['a restore, an erase or a join begins', () => ((held = true), lock.send())],
    ['the app leaves the screen', () => ((state = 'background'), app.send(state))],
    ['the hook ends', () => stop()],
  ])('goes at once when %s', async (_, change) => {
    await settled()
    change()
    expect(forget).toHaveBeenCalled()
  })
})

describe('while the app stays open (the iPad on the wall)', () => {
  it('when the clock changes what is on, again and again', async () => {
    await settled()
    await pass(HOUR - 1)
    expect(runs).toEqual([])
    await pass(1 + PAUSE_MS)
    expect(runs).toHaveLength(1)
    await pass(HOUR + PAUSE_MS)
    expect(runs).toHaveLength(2)
  })

  it('never more often than once a minute', async () => {
    answer = () => written(Date.now() + 5)
    await settled()
    await pass(MIN_WAIT_MS - 1)
    expect(runs).toEqual([])
    await pass(1 + PAUSE_MS)
    expect(runs).toHaveLength(1)
  })

  it('after a failure it tries again some minutes later', async () => {
    answer = async () => ({ status: 'failed' })
    await settled()
    answer = () => written()
    await pass(RETRY_MS + PAUSE_MS)
    expect(runs).toHaveLength(1)
  })

  describe('a calendar that could not be read', () => {
    const missing = (): Promise<RunResult> => Promise.resolve({ status: 'written', next: Date.now() + 5 * HOUR, partial: true })

    it('is read again some minutes later, and then no more', async () => {
      answer = missing
      await settled()
      answer = () => written(Date.now() + 5 * HOUR)
      await pass(RETRY_MS + PAUSE_MS)
      expect(runs).toHaveLength(1)
      await pass(HOUR)
      expect(runs).toHaveLength(1)
    })

    it('is given up on after some tries, until the next return', async () => {
      answer = missing
      await settled()
      await pass(4 * HOUR)
      expect(runs).toHaveLength(PARTIAL_TRIES)
      await go('background')
      expect(runs.at(-1)!.options).toMatchObject({ nothingNew: true })
      await go('active')
      runs = []
      await pass(4 * HOUR)
      expect(runs).toHaveLength(1 + PARTIAL_TRIES)
    })

    it('is read again when the app is left before that', async () => {
      answer = missing
      await settled()
      await go('background')
      expect(runs.at(-1)!.options).toMatchObject({ leaving: true, nothingNew: false })
    })

    it('does not hide a setting that changes meanwhile', async () => {
      answer = missing
      await settled()
      settings = true
      table.send('kv')
      await pass(PAUSE_MS)
      expect(runs).toHaveLength(1)
    })
  })

  it('without a household there is no timer', async () => {
    answer = async () => ({ status: 'none' })
    await settled()
    expect(vi.getTimerCount()).toBe(0)
  })
})

describe('when the app leaves the screen', () => {
  it('one run with the time that iOS gives, and no timer stays behind', async () => {
    await settled()
    const asked = vi.fn((work: () => Promise<unknown>) => work())
    offScreen = asked
    await go('background')
    expect(asked).toHaveBeenCalledOnce()
    expect(runs).toMatchObject([{ options: { offScreen: true, leaving: true, nothingNew: true } }])
    expect(vi.getTimerCount()).toBe(0)
  })

  it('it knows of a change that still waited, and of a run that had not ended', async () => {
    await settled()
    table.send('events')
    await go('background')
    expect(runs.at(-1)!.options).toMatchObject({ nothingNew: false })
    await go('active')
    let end = (_: RunResult) => {}
    answer = () => new Promise((resolve) => (end = resolve))
    await pass(RETURN_MS)
    const first = end
    await go('background')
    expect(runs.at(-1)!.options).toMatchObject({ nothingNew: false })
    first({ status: 'stale' })
    end({ status: 'written', next: Date.now() + HOUR, partial: false })
    await pass(0)
    expect(vi.getTimerCount()).toBe(0)
  })

  it('a change off the screen waits for the return, without a timer', async () => {
    await settled()
    await go('background')
    runs = []
    for (const name of ['events', 'kv']) table.send(name)
    calendar.send()
    await pass(HOUR)
    expect(runs).toEqual([])
    expect(vi.getTimerCount()).toBe(0)
  })

  it('without time from iOS nothing is lost', async () => {
    await settled()
    offScreen = async () => { throw new Error('No time in the background') }
    await go('background')
    expect(runs).toEqual([])
    await go('active')
    await pass(RETURN_MS)
    expect(runs).toHaveLength(1)
  })

  it('a start without a screen builds nothing until there is one', async () => {
    state = 'background'
    start()
    await pass(HOUR)
    expect([runs, drop.mock.calls]).toEqual([[], []])
    await go('active')
    await pass(RETURN_MS)
    expect(runs).toHaveLength(1)
  })
})

describe('a backup, a restore, an erase or a join', () => {
  it('its end brings the run that could not be made, and only then', async () => {
    await settled()
    held = true
    answer = async () => ({ status: 'busy' })
    lock.send()
    table.send('events')
    await pass(HOUR / 2)
    expect(runs).toHaveLength(1)
    held = false
    answer = () => written()
    lock.send()
    await pass(PAUSE_MS)
    expect(runs).toHaveLength(2)
    // A job with nothing to catch up on brings none.
    lock.send()
    await pass(PAUSE_MS)
    expect(runs).toHaveLength(2)
  })
})
