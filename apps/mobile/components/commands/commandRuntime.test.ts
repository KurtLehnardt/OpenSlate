/** The commands without any screen: what a start in the background does, and when the queue is emptied. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fakeQueue } from '../../lib/commands/testing/native-queue'
import { runMigrations } from '../../lib/db/migrations'
import { openNodeDriver } from '../../lib/db/testing/node-driver'
import type { CommandRequest, CommandsModule } from '../../modules/openslate-commands'

const app = vi.hoisted(() => ({ state: 'background', listeners: new Set<(s: string) => void>(), getDb: vi.fn() }))
vi.mock('react-native', () => ({
  Platform: { OS: 'ios', isPad: true },
  AppState: {
    get currentState() {
      return app.state
    },
    addEventListener: (_: string, fn: (s: string) => void) => (app.listeners.add(fn), { remove: () => void app.listeners.delete(fn) }),
  },
}))
vi.mock('expo-calendar', () => ({ getCalendarPermissionsAsync: async () => ({ status: 'denied', granted: false, canAskAgain: false }) }))
vi.mock('expo', () => ({ requireOptionalNativeModule: () => null }))
vi.mock('expo-secure-store', () => ({ deleteItemAsync: async () => undefined, getItemAsync: async () => null, setItemAsync: async () => undefined }))
vi.mock('../../lib/db/client', () => ({ getDb: app.getDb }))
vi.mock('../../lib/notifications/run', () => ({ rescheduleNotifications: async () => undefined }))

let runtime: typeof import('./commandRuntime')
let commands: typeof import('../../modules/openslate-commands')
let busy: typeof import('../../lib/backup/busy')

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const add = (n: number, items: string, createdAt = new Date().toISOString()) =>
  JSON.stringify({ version: 1, id: id(n), command: { kind: 'grocery.add', items }, createdAt, timeZone: 'America/New_York', source: 'siri', locked: true, voiceOnly: null })

let db: ReturnType<typeof openNodeDriver>
let q: ReturnType<typeof fakeQueue>
let send: (request: CommandRequest) => void
let module: CommandsModule

const settled = async () => {
  for (let i = 0; i < 20; i++) await new Promise((r) => setTimeout(r, 1))
}
const state = async (next: string) => {
  app.state = next
  for (const fn of [...app.listeners]) fn(next)
  await settled()
}
const items = async () => (await db.all<{ text: string }>('SELECT text FROM list_items ORDER BY sort_order')).map((r) => r.text)

beforeEach(async () => {
  // Each test is a new start of the app.
  vi.resetModules()
  app.listeners.clear()
  runtime = await import('./commandRuntime')
  commands = await import('../../modules/openslate-commands')
  busy = await import('../../lib/backup/busy')
  app.state = 'background'
  db = openNodeDriver()
  await runMigrations(db)
  await db.exec("INSERT INTO households (id, name) VALUES ('h1', 'Home')")
  app.getDb.mockReset().mockImplementation(async () => db)
  q = fakeQueue()
  module = Object.assign(q, {
    addListener: (_: string, fn: (r: CommandRequest) => void) => ((send = fn), { remove: () => undefined }),
    answer: () => true,
    fail: () => true,
  }) as unknown as CommandsModule
})
afterEach(() => db.close())

describe('a start in the background', () => {
  it('opens nothing by itself, and an intent is done with the one connection of the app, with what waited', async () => {
    q.put(id(1), add(1, 'eggs'))
    commands.startCommands(module)
    runtime.startCommandRuntime(module)
    await settled()
    expect(app.getDb).not.toHaveBeenCalled()
    send({ id: q.intent(id(2), add(2, 'milk')), kind: 'command', payload: add(2, 'milk') })
    await settled()
    expect(q.said[0].sentence).toBe('Added milk to Groceries.')
    expect(await items()).toEqual(['Milk', 'Eggs'])
    expect(q.files).toEqual([])
    // The screen that comes later finds nothing left to do.
    await state('active')
    expect(await items()).toEqual(['Milk', 'Eggs'])
  })
})

describe('the queue is emptied', () => {
  it('at a start with a screen and at each return, not after Control Center', async () => {
    q.put(id(1), add(1, 'milk'))
    app.state = 'active'
    runtime.startCommandRuntime(module)
    await settled()
    expect(await items()).toEqual(['Milk'])
    q.put(id(2), add(2, 'eggs'))
    await state('inactive')
    await state('active')
    expect(await items()).toEqual(['Milk'])
    await state('background')
    await state('active')
    expect(await items()).toEqual(['Milk', 'Eggs'])
  })

  it('when a backup has ended on the screen', async () => {
    app.state = 'active'
    runtime.startCommandRuntime(module)
    busy.tryStartBackupJob('backup')
    q.put(id(1), add(1, 'milk'))
    await state('background')
    await state('active')
    expect(await items()).toEqual([])
    busy.endBackupJob('backup')
    await settled()
    expect(await items()).toEqual(['Milk'])
  })
})

describe('a command that was kept while the app stays on the screen (the iPad on the wall)', () => {
  const minutes = async (n: number) => {
    await vi.advanceTimersByTimeAsync(n * 60_000)
  }
  beforeEach(() => void vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] }))
  afterEach(() => void vi.useRealTimers())
  const start = async () => {
    app.state = 'active'
    q.put(id(1), add(1, 'milk'))
    app.getDb.mockRejectedValue(new Error('unable to open database file'))
    runtime.startCommandRuntime(module)
    await minutes(1)
    expect(app.getDb).toHaveBeenCalledTimes(1)
  }

  it('is tried once more some minutes later', async () => {
    await start()
    app.getDb.mockImplementation(async () => db)
    await minutes(5)
    expect(await items()).toEqual(['Milk'])
    expect(vi.getTimerCount()).toBe(0)
  })

  it('and not again and again', async () => {
    await start()
    await minutes(60)
    expect(app.getDb).toHaveBeenCalledTimes(2)
    expect(vi.getTimerCount()).toBe(0)
    expect(q.waiting()).toEqual([id(1)])
  })

  it('there is no timer when nothing waits, and none in the background', async () => {
    await start()
    expect(vi.getTimerCount()).toBe(1)
    app.state = 'background'
    for (const fn of [...app.listeners]) fn('background')
    expect(vi.getTimerCount()).toBe(0)
    q.clear([id(1)])
    app.state = 'active'
    for (const fn of [...app.listeners]) fn('active')
    await minutes(1)
    expect(vi.getTimerCount()).toBe(0)
  })
})

describe('what a person has to see', () => {
  it('changes only when something changed, and Discard takes it away', async () => {
    q.put(id(1), add(1, 'milk', '2026-01-01T10:00:00Z'))
    app.state = 'active'
    runtime.startCommandRuntime(module)
    const changed = vi.fn()
    runtime.heldCommands.subscribe(changed)
    await settled()
    expect(runtime.heldCommands.get()).toMatchObject([{ id: id(1), question: 'Add milk?', canAdd: true }])
    const before = runtime.heldCommands.get()
    await state('background')
    await state('active')
    expect(runtime.heldCommands.get()).toBe(before)
    expect(changed).toHaveBeenCalledTimes(1)
    runtime.heldCommands.discard(id(1))
    expect(runtime.heldCommands.get()).toEqual([])
    expect(q.files).toEqual([])
  })
})

describe('an event on the card', () => {
  const event = (n: number, createdAt: string) =>
    JSON.stringify({ version: 1, id: id(n), command: { kind: 'event.add', title: 'Call', start: '2030-01-05T20:00:00Z' }, createdAt, timeZone: 'America/New_York', source: 'siri', locked: true, voiceOnly: null })

  it('has the time of the household and the time format of the device, and Add adds it', async () => {
    await db.exec("UPDATE households SET timezone = 'America/Denver'")
    await db.exec("INSERT INTO kv (key, value) VALUES ('time_format', '24h') ON CONFLICT (key) DO UPDATE SET value = excluded.value")
    q.put(id(1), event(1, new Date().toISOString()))
    app.state = 'active'
    runtime.startCommandRuntime(module)
    await settled()
    expect(runtime.heldCommands.get()).toMatchObject([{ id: id(1), question: 'Add Call, Saturday, January 5, 2030, at 13:00?' }])
    const first = await runtime.heldCommands.add(id(1))
    // The device is in New York, so the time zone is said first.
    expect(first).toMatchObject({ done: false, sentence: expect.stringContaining('Mountain Time') })
    expect(await runtime.heldCommands.add(id(1), first.next)).toMatchObject({ done: true })
    await settled()
    expect(await db.all('SELECT start_time FROM events')).toEqual([{ start_time: '2030-01-05T13:00:00' }])
    expect(runtime.heldCommands.get()).toEqual([])
  })
})

describe('what Swift tells and asks about an event', () => {
  const EVENT = { title: 'Dentist', start: '2030-01-05T15:07:00', end: '2030-01-05T16:07:00', allDay: false }
  const request = (kind: string, payload = '') => send({ id: `r-${kind}`, kind, payload })
  const answered: string[] = []
  beforeEach(() => {
    answered.length = 0
    Object.assign(module, { answer: (request: string) => (answered.push(request), true), fail: (request: string) => (answered.push(`${request} failed`), true) })
    app.state = 'active'
    commands.startCommands(module)
    runtime.startCommandRuntime(module)
  })

  it('the card shows a command again when Siri has stopped asking about it', async () => {
    await settled()
    q.put(id(1), add(1, 'milk'), 'ask')
    expect(runtime.heldCommands.get()).toEqual([])
    request('queue.changed')
    await settled()
    expect(runtime.heldCommands.get()).toMatchObject([{ id: id(1) }])
    expect(answered).toEqual(['r-queue.changed'])
  })

  it('the form gets the event, and what is no event is left', async () => {
    const { eventToChange } = await import('./eventToChange')
    request('event.form', '{"id":"x"}')
    await settled()
    expect(eventToChange.get()).toBeNull()
    request('event.form', JSON.stringify({ id: id(1), event: JSON.stringify(EVENT) }))
    await settled()
    expect(eventToChange.get()).toEqual({ id: id(1), event: EVENT })
    expect(answered).toEqual(['r-event.form', 'r-event.form'])
  })

  const DENTIST = JSON.stringify({ version: 1, id: id(1), command: { kind: 'event.add', title: 'Dentist', start: EVENT.start }, createdAt: new Date().toISOString(), timeZone: 'America/New_York', source: 'siri', locked: true, voiceOnly: null })

  it('an app that ends while the form saves leaves a card that says to look first', async () => {
    await db.exec("UPDATE households SET timezone = 'America/New_York'")
    q.put(id(1), DENTIST, 'ask')
    await runtime.heldCommands.formSaves(id(1))
    const first = await runtime.heldCommands.add(id(1))
    expect(first).toMatchObject({ done: false, sentence: expect.stringContaining('may already be in your calendar') })
    expect(await db.all('SELECT id FROM events')).toEqual([])
  })

  it('a saved form ends the command: no card, no file, and the same command adds nothing any more', async () => {
    await db.exec("UPDATE households SET timezone = 'America/New_York'")
    q.put(id(1), DENTIST, 'ask')
    await runtime.heldCommands.formSaves(id(1))
    await runtime.heldCommands.formSaved(id(1))
    expect([q.files, runtime.heldCommands.get()]).toEqual([[], []])
    await expect(runtime.heldCommands.formSaves(id(1))).rejects.toThrow('That was already done.')
    send({ id: q.intent(id(1), DENTIST), kind: 'command', payload: DENTIST })
    await settled()
    expect(q.said.at(-1)!.sentence).toBe('That was already done.')
    expect(await db.all('SELECT id FROM events')).toEqual([])
  })
})

describe('before the data is replaced', () => {
  it('deletes the commands of the question and no others, and says when one is left', () => {
    q.put(id(1), add(1, 'milk'))
    q.put(id(2), add(2, 'eggs'), 'ask')
    q.put(id(3), '{', 'aside')
    runtime.startCommandRuntime(module)
    const asked = runtime.waitingCommands.ids()
    expect(asked).toEqual([id(1), id(2)])
    q.put(id(4), add(4, 'later'))
    expect(runtime.waitingCommands.clear(asked)).toBe(true)
    expect(q.files.map((f) => f.id)).toEqual([id(3), id(4)])
    // After an erase nothing that was said before is left, also not on the card.
    expect(runtime.waitingCommands.clear([], { withAside: true })).toBe(true)
    expect(q.files.map((f) => f.id)).toEqual([id(4)])
    q.clear = () => false
    expect(runtime.waitingCommands.clear([id(4)])).toBe(false)
    q.clear = () => {
      throw new Error('gone')
    }
    expect(runtime.waitingCommands.clear([id(4)])).toBe(false)
  })

  it('a build without the native module has none', async () => {
    runtime.startCommandRuntime(null)
    expect(runtime.waitingCommands.ids()).toEqual([])
    expect(runtime.waitingCommands.clear([])).toBe(true)
    expect(await runtime.heldCommands.add(id(1))).toEqual({ done: false, sentence: "That didn't work. Nothing was changed." })
    expect(app.listeners.size).toBe(0)
  })
})
