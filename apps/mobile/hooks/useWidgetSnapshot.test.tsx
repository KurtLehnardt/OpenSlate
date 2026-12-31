/**
 * The hook with the real writer, the real database code and the real db bus. The first part counts what the hook costs in a
 * build without widgets, which is every build that is installed today: nothing. The same counters move with widgets, so
 * they do count.
 *
 * node:sqlite does not load in vitest's jsdom environment, and an environment from a file cannot be named here. So this
 * file runs in the one for Node and makes the DOM itself, before react-dom is loaded.
 */
import { createElement } from 'react'
import { QueryClient } from '@tanstack/react-query'
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mount } from '../components/testing/mount'
import { openNodeDriver } from '../lib/db/testing/node-driver'
import type { Driver } from '../lib/db/driver'
import { providerEventsKey } from '../lib/external-calendar/refresh'
import { fakeFile, type FakeFile } from '../lib/widgets/testing/fake-file'

const dom = await vi.hoisted(async () => {
  const { builtinEnvironments } = await import('vitest/runtime')
  return builtinEnvironments.jsdom.setup(globalThis, {})
})
afterAll(() => dom.teardown(globalThis))

const app = vi.hoisted(() => ({
  state: 'active',
  listeners: new Set<(state: string) => void>(),
  native: null as unknown,
  asked: 0,
  opened: 0,
  db: null as unknown,
  repos: null as unknown,
  calendarReads: 0,
  client: null as unknown,
}))

// Its provider would need the React of its own package here (integration/vitest.config.ts, `dedupe`). The client is real.
vi.mock('@tanstack/react-query', async (original) => ({ ...(await original<object>()), useQueryClient: () => app.client }))

vi.mock('react-native', () => ({
  AppState: {
    get currentState() {
      return app.state
    },
    addEventListener: (_: string, fn: (s: string) => void) => (app.listeners.add(fn), { remove: () => void app.listeners.delete(fn) }),
  },
}))
// The app gets it with require(), which vi.mock does not reach.
vi.mock('../modules/openslate-widgets', async (original) => ({ ...(await original<object>()), widgetFileModule: () => (app.asked++, app.native) }))
vi.mock('expo-calendar', () => ({
  getCalendarPermissionsAsync: async () => (app.calendarReads++, { status: 'granted', granted: true, canAskAgain: true }),
  getCalendarsAsync: async () => (app.calendarReads++, []),
  getEventsAsync: async () => (app.calendarReads++, []),
}))
vi.mock('expo-secure-store', () => ({ deleteItemAsync: async () => undefined, getItemAsync: async () => null, setItemAsync: async () => undefined }))
vi.mock('../lib/db/client', () => ({
  getDb: async () => (app.opened++, app.db),
  getRepos: async () => (app.opened++, app.repos),
}))

let db: ReturnType<typeof openNodeDriver>
let statements: number
let bus: typeof import('../lib/db/bus')
let busy: typeof import('../lib/backup/busy')
let hook: typeof import('./useWidgetSnapshot')
let client: QueryClient
let renders: number
let timers: ReturnType<typeof vi.spyOn>
let subscribed: ReturnType<typeof vi.spyOn>
let locked: ReturnType<typeof vi.spyOn>

/** The driver of the app, which counts what is asked of it. */
const counting = (d: Driver): Driver => {
  const count = <A extends unknown[], R>(fn: (...args: A) => R) => (...args: A): R => (statements++, fn(...args))
  return { ...d, all: count(d.all.bind(d)) as Driver['all'], get: count(d.get.bind(d)) as Driver['get'], run: count(d.run.bind(d)), exec: count(d.exec.bind(d)), tx: (fn) => d.tx((t) => fn(t)) }
}

function Probe() {
  hook.useWidgetSnapshot()
  renders++
  return null
}
const show = () => mount(createElement(Probe))
const pass = (ms: number) => vi.advanceTimersByTimeAsync(ms)
const go = async (state: string) => {
  app.state = state
  for (const fn of [...app.listeners]) fn(state)
  await pass(0)
}
const costs = () => ({
  statements,
  opened: app.opened,
  calendarReads: app.calendarReads,
  timers: timers.mock.calls.length,
  appListeners: app.listeners.size,
  queryListeners: client.getQueryCache().hasListeners(),
})
const NOTHING = { statements: 0, opened: 0, calendarReads: 0, timers: 0, appListeners: 0, queryListeners: false }

/** Everything that makes the writer write. */
async function aLongDay(): Promise<void> {
  await pass(10_000)
  for (const table of ['events', 'tasks', 'members', 'households', 'kv', '*']) bus.emit(table)
  const now = Date.now()
  client.setQueryData(providerEventsKey({ start: new Date(now), end: new Date(now + 86_400_000) }, 'ics'), [])
  await pass(10_000)
  busy.tryStartBackupJob('backup')
  busy.endBackupJob('backup')
  await go('background')
  await go('active')
  await pass(26 * 3_600_000)
}

beforeEach(async () => {
  vi.resetModules()
  vi.useFakeTimers({ now: Date.parse('2027-05-13T19:40:00Z'), toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date'] })
  bus = await import('../lib/db/bus')
  busy = await import('../lib/backup/busy')
  hook = await import('./useWidgetSnapshot')
  const { runMigrations } = await import('../lib/db/migrations')
  const { createRepos } = await import('../lib/db/repos')
  // Loaded before the clock is moved: loading a file takes real time.
  await import('../lib/widgets/load')
  db = openNodeDriver()
  await runMigrations(db)
  await db.exec("INSERT INTO households (id, name, timezone) VALUES ('h1', 'Home', 'America/New_York')")
  await db.exec("INSERT INTO members (id, household_id, name, role, color) VALUES ('m1', 'h1', 'Mia', 'admin', '#EC4899')")
  await db.exec("INSERT INTO events (id, household_id, title, start_time, end_time) VALUES ('e1', 'h1', 'Football', '2027-05-13T16:30:00', '2027-05-13T17:30:00')")
  const counted = counting(db)
  Object.assign(app, { state: 'active', native: null, asked: 0, opened: 0, calendarReads: 0, db: counted, repos: createRepos(counted) })
  app.listeners.clear()
  statements = renders = 0
  app.client = client = new QueryClient()
  timers = vi.spyOn(globalThis, 'setTimeout')
  subscribed = vi.spyOn(bus, 'subscribe')
  locked = vi.spyOn(busy, 'subscribeBackupJob')
})
afterEach(() => {
  vi.restoreAllMocks()
  client.clear()
  db.close()
  vi.useRealTimers()
})

describe('a build without widgets', () => {
  it.each([
    ['whose native module says no (no flag, no App Group, before iOS 17)', () => fakeFile(false)],
    ['without the native module (Expo Go, Android)', () => null],
    ['whose native module fails', () => ({ ...fakeFile(), available: () => { throw new Error('x') } })],
  ])('%s: asks once and then does nothing at all', async (_, native) => {
    app.native = native()
    const view = show()
    await aLongDay()
    expect({ ...costs(), timers: 0 }).toEqual(NOTHING)
    // The day itself needs timers: those of the db bus and of the query cache. None is one of ours.
    expect(timers.mock.calls.filter(([, ms]: unknown[]) => Number(ms) >= 1000 && Number(ms) <= 3000)).toEqual([])
    expect([subscribed.mock.calls.length, locked.mock.calls.length, renders]).toEqual([0, 0, 1])
    view.unmount()
    show()
    expect(app.asked).toBe(1)
  })

  it('not even a timer when nothing else happens', async () => {
    app.native = fakeFile(false)
    timers.mockClear()
    show()
    await pass(26 * 3_600_000)
    expect(timers.mock.calls.length).toBe(0)
    expect(vi.getTimerCount()).toBe(0)
  })
})

describe('a build with widgets', () => {
  let file: FakeFile
  beforeEach(() => void (app.native = file = fakeFile()))
  const titles = () => file.snapshot().events.map((e) => e.title)

  it('moves the same counters, and draws nothing again', async () => {
    show()
    await pass(5000)
    const { queryListeners, ...counted } = costs()
    expect(queryListeners).toBe(true)
    for (const [name, n] of Object.entries(counted)) expect(n, name).toBeGreaterThan(0)
    expect(timers.mock.calls.map(([, ms]: unknown[]) => ms)).toContain(3000)
    expect([subscribed.mock.calls.length, locked.mock.calls.length, renders]).toEqual([1, 1, 1])
    expect(titles()).toContain('Football')
  })

  it('writes after a change that the bus tells, and not for one that the widgets do not show', async () => {
    show()
    await pass(5000)
    await db.exec("INSERT INTO events (id, household_id, title, start_time) VALUES ('e2', 'h1', 'Piano', '2027-05-13T18:00:00')")
    bus.emit('lists')
    await pass(2000)
    expect(file.writes).toBe(1)
    bus.emit('events')
    await pass(2000)
    expect(file.writes).toBe(2)
    expect(titles()).toContain('Piano')
  })

  it('a ticked chore reads no calendar again, a changed calendar does', async () => {
    const range = { start: new Date(), end: new Date(Date.now() + 86_400_000) }
    client.setQueryData(providerEventsKey(range, 'device'), [])
    show()
    await pass(5000)
    const [reads, before] = [app.calendarReads, statements]
    expect(reads).toBeGreaterThan(0)
    bus.emit('task_completions')
    await pass(2000)
    expect(statements).toBeGreaterThan(before)
    expect(app.calendarReads).toBe(reads)
    client.setQueryData(providerEventsKey(range, 'device'), [{ title: 'Trip' }])
    await pass(2000)
    expect(app.calendarReads).toBe(2 * reads)
  })

  it('reads the household again for the time format, not for another setting', async () => {
    show()
    await pass(5000)
    const { kvSet, KV_KEYS } = await import('../lib/db/kv')
    const before = statements
    await kvSet(db, KV_KEYS.keepScreenOn, '1')
    await pass(2000)
    expect(statements).toBe(before + 1)
    await kvSet(db, KV_KEYS.timeFormat, '24h')
    await pass(2000)
    expect(file.snapshot().events[0].lead).toBe('16:30')
  })

  it('writes when an event begins and at the midnight of the household, with nobody at the wall', async () => {
    show()
    await pass(5000)
    await pass(50 * 60_000)
    expect(file.snapshot().states[0].card.kind).toBe('now')
    await pass(8 * 3_600_000)
    expect(file.snapshot().states[0].day).toBe('Friday, May 14')
  })

  it('hears of other events that a screen has read, for the days of the file, and of none that are the same', async () => {
    show()
    await pass(5000)
    const { calendarReads } = hook
    const changed = vi.fn()
    const end = calendarReads(client).changed(changed)
    const day = 86_400_000
    const key = (from: number, days: number) => providerEventsKey({ start: new Date(Date.now() + from * day), end: new Date(Date.now() + (from + days) * day) }, 'device')
    const list = [{ title: 'Trip' }]
    // The first read of a range is no change: it belongs to a swipe.
    client.setQueryData(key(-3, 7), list)
    client.setQueryData(key(-3, 7), list)
    expect(changed).toHaveBeenCalledTimes(0)
    client.setQueryData(key(-3, 7), [])
    expect(changed).toHaveBeenCalledTimes(1)
    client.setQueryData(key(-3, 7), list)
    expect(changed).toHaveBeenCalledTimes(2)
    for (const other of [key(-40, 30), key(20, 30)]) for (const data of [list, []]) client.setQueryData(other, data)
    client.setQueryData(['external-events', 'active'], true)
    client.setQueryData(['events', 'h1'], list)
    expect(changed).toHaveBeenCalledTimes(2)
    end()
  })

  it('an unmount ends everything', async () => {
    const view = show()
    await pass(5000)
    view.unmount()
    expect([app.listeners.size, client.getQueryCache().hasListeners(), vi.getTimerCount()]).toEqual([0, false, 0])
  })

  it('a build is one line of numbers in the calendar trace', async () => {
    show()
    await pass(5000)
    const { formatCalendarTrace } = await import('../lib/calendar-trace')
    const lines = formatCalendarTrace().split('\n').filter((line) => line.includes('widgets'))
    expect(lines).toHaveLength(1)
    expect(lines[0]).toMatch(/ widgets ms=\d+ events=1 bytes=\d+$/)
  })
})
