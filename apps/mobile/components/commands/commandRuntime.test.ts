/** The commands without any screen: what a start in the background does, and when the queue is emptied. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fakeQueue } from '../../lib/commands/testing/native-queue'
import { runMigrations } from '../../lib/db/migrations'
import { openNodeDriver } from '../../lib/db/testing/node-driver'
import type { CommandRequest, CommandsModule } from '../../modules/openslate-commands'

const app = vi.hoisted(() => ({ state: 'background', listeners: new Set<(s: string) => void>(), getDb: vi.fn() }))
vi.mock('react-native', () => ({
  AppState: {
    get currentState() {
      return app.state
    },
    addEventListener: (_: string, fn: (s: string) => void) => (app.listeners.add(fn), { remove: () => void app.listeners.delete(fn) }),
  },
}))
vi.mock('expo', () => ({ requireOptionalNativeModule: () => null }))
vi.mock('expo-secure-store', () => ({ deleteItemAsync: async () => undefined, getItemAsync: async () => null, setItemAsync: async () => undefined }))
vi.mock('../../lib/db/client', () => ({ getDb: app.getDb }))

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

describe('before the data is replaced', () => {
  it('counts and deletes them, and stops the caller when something is left', () => {
    q.put(id(1), add(1, 'milk'))
    runtime.startCommandRuntime(module)
    expect(runtime.waitingCommands.count()).toBe(1)
    q.clear = () => false
    expect(() => runtime.waitingCommands.clear()).toThrow('Nothing was changed.')
  })

  it('a build without the native module has none', async () => {
    runtime.startCommandRuntime(null)
    expect(runtime.waitingCommands.count()).toBe(0)
    expect(() => runtime.waitingCommands.clear()).not.toThrow()
    expect(await runtime.heldCommands.add(id(1))).toEqual({ done: false, sentence: "That didn't work. Nothing was changed." })
    expect(app.listeners.size).toBe(0)
  })
})
