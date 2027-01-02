/** The app and the server for Alexa in step: nothing lost, nothing twice, and nothing sent that no parent connected. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { AlexaCommand, AlexaSnapshot } from '@skylite/shared'
import type { AlexaClient, AlexaProblem } from './client'
import type { HouseholdSnapshot } from './snapshot'
import { ASK_MS, createAlexaSync, LONGEST_WAIT_MS, PAUSE_MS, RETURN_MS, type AlexaSync } from './sync'
import type { AlexaConnection } from './token'

const MINE: AlexaConnection = { token: 'token-1', household: 'h1' }
const snapshotOf = (open: string[], day = '2026-12-31'): HouseholdSnapshot => ({
  household: 'h1',
  day,
  snapshot: { version: 1, timeZone: 'UTC', groceries: { list: 'Groceries', open }, dinners: [], people: [], chores: [] },
})
const add = (n: number): AlexaCommand => ({ id: `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`, at: '2026-12-31T20:00:00.000Z', command: { kind: 'grocery.add', items: `thing ${n}` } })

let keychain: AlexaConnection | null
let server: { tokens: string[]; snapshot: AlexaSnapshot | null; waiting: AlexaCommand[]; problem: AlexaProblem | null; asked: { done: string[]; copy: boolean }[]; unlinked: string[] }
let here: { open: string[]; ran: string[]; household: string; day: string; busy: boolean; keeps: boolean; breaks: boolean; builds: number; failed: string[] }
let sync: AlexaSync

const client: AlexaClient = {
  async link(code) {
    if (server.problem) return { ok: false, problem: server.problem }
    if (code !== '123456') return { ok: false, problem: 'refused' }
    server.tokens = ['token-2']
    server.snapshot = null
    return { ok: true, value: { token: 'token-2' } }
  },
  async sync(token, { done, snapshot }) {
    if (server.problem) return { ok: false, problem: server.problem }
    server.asked.push({ done, copy: snapshot !== undefined })
    if (!server.tokens.includes(token)) return { ok: false, problem: 'refused' }
    if (snapshot) server.snapshot = snapshot
    server.waiting = server.waiting.filter((c) => !done.includes(c.id))
    return { ok: true, value: { commands: server.waiting, needsSnapshot: server.snapshot === null } }
  },
  async unlink(token) {
    if (server.problem) return { ok: false, problem: server.problem }
    server.unlinked.push(token)
    server.tokens = server.tokens.filter((t) => t !== token)
    return { ok: true, value: {} }
  },
}

beforeEach(() => {
  vi.useFakeTimers()
  keychain = MINE
  server = { tokens: ['token-1'], snapshot: null, waiting: [], problem: null, asked: [], unlinked: [] }
  here = { open: ['Milk'], ran: [], household: 'h1', day: '2026-12-31', busy: false, keeps: false, breaks: false, builds: 0, failed: [] }
  sync = createAlexaSync({
    client,
    connection: {
      read: async () => keychain,
      save: async (c) => void (keychain = c),
      remove: async () => void (keychain = null),
    },
    async build() {
      if (here.breaks) throw new Error('disk full')
      here.builds++
      return { ...snapshotOf([...here.open], here.day), household: here.household }
    },
    dayNow: () => here.day,
    async run(command) {
      if (here.keeps) return false
      here.ran.push(command.id)
      here.open.push(command.command.kind)
      return true
    },
    busy: () => here.busy,
    now: Date.now,
    failed: (step) => here.failed.push(step),
  })
})
afterEach(() => {
  sync.stop()
  vi.useRealTimers()
})
const pass = (ms: number) => vi.advanceTimersByTimeAsync(ms)

describe('in step', () => {
  it('sends the copy once, and again only when it has changed', async () => {
    sync.start()
    await pass(RETURN_MS)
    expect(server.asked).toEqual([{ done: [], copy: true }])
    await pass(3 * ASK_MS)
    expect(server.asked.slice(1)).toEqual(Array(3).fill({ done: [], copy: false }))
    expect(here.builds).toBe(1)
    here.open.push('Eggs')
    sync.changed()
    await pass(PAUSE_MS)
    expect(server.snapshot?.groceries?.open).toEqual(['Milk', 'Eggs'])
    expect(server.asked.filter((a) => a.copy)).toHaveLength(2)
  })

  it('does what was said, and reports it with the new copy at once', async () => {
    server.waiting = [add(1), add(2)]
    sync.start()
    await pass(RETURN_MS)
    expect(here.ran).toEqual([add(1).id, add(2).id])
    expect(server.waiting).toEqual([])
    expect(server.asked).toEqual([{ done: [], copy: true }, { done: [add(1).id, add(2).id], copy: true }])
    expect(server.snapshot?.groceries?.open).toHaveLength(3)
  })

  it('does not do a command again whose report got lost, and reports it later', async () => {
    server.waiting = [add(1)]
    const real = client.sync
    let calls = 0
    client.sync = async (...args) => (++calls === 2 ? { ok: false, problem: 'offline' } : real(...args))
    try {
      sync.start()
      await pass(RETURN_MS + 2 * ASK_MS)
    } finally {
      client.sync = real
    }
    expect(here.ran).toEqual([add(1).id])
    expect(server.waiting).toEqual([])
  })

  it('what could not be done now comes again', async () => {
    server.waiting = [add(1)]
    here.keeps = true
    sync.start()
    await pass(RETURN_MS)
    expect(server.waiting).toHaveLength(1)
    here.keeps = false
    await pass(ASK_MS)
    expect([here.ran, server.waiting]).toEqual([[add(1).id], []])
  })

  it('makes a new copy on a new day', async () => {
    sync.start()
    await pass(RETURN_MS + ASK_MS)
    here.day = '2027-01-01'
    await pass(ASK_MS)
    expect(here.builds).toBe(2)
  })

  it('sends the copy again when the server has lost it', async () => {
    sync.start()
    await pass(RETURN_MS)
    server.snapshot = null
    await pass(ASK_MS)
    expect(server.snapshot).not.toBeNull()
  })
})

describe('when not to ask', () => {
  it('off the screen, and in the first seconds on it', async () => {
    await pass(ASK_MS)
    sync.start()
    await pass(RETURN_MS - 1)
    expect(server.asked).toEqual([])
    await pass(1)
    sync.stop()
    sync.changed()
    await pass(10 * ASK_MS)
    expect(server.asked).toHaveLength(1)
    sync.start()
    await pass(RETURN_MS)
    expect(server.asked).toHaveLength(2)
  })

  it('while a restore runs', async () => {
    here.busy = true
    sync.start()
    await pass(RETURN_MS + ASK_MS)
    expect([server.asked, here.builds]).toEqual([[], 0])
    here.busy = false
    await pass(ASK_MS)
    expect(server.asked).toHaveLength(1)
  })

  it('never without a connection, and nothing is built either', async () => {
    keychain = null
    sync.start()
    sync.changed()
    await pass(10 * ASK_MS)
    expect([server.asked, here.builds, sync.state.get().connected]).toEqual([[], 0, false])
  })

  it('less often while the server does not answer', async () => {
    server.problem = 'offline'
    const tries = vi.spyOn(client, 'sync')
    sync.start()
    await pass(RETURN_MS + 60 * 60_000)
    expect(tries.mock.calls.length).toBeLessThan(20)
    expect(sync.state.get()).toMatchObject({ connected: true, problem: 'offline' })
    server.problem = null
    await pass(LONGEST_WAIT_MS)
    expect(sync.state.get()).toMatchObject({ connected: true, problem: null })
    tries.mockRestore()
  })
})

describe('connecting and turning off', () => {
  it('a right code connects, and the copy follows', async () => {
    keychain = null
    sync.start()
    await pass(RETURN_MS)
    expect(await sync.connect('000000')).toBe('refused')
    expect(keychain).toBeNull()
    expect(await sync.connect('123456')).toBeNull()
    expect(keychain).toEqual({ token: 'token-2', household: 'h1' })
    await pass(0)
    expect(server.snapshot).not.toBeNull()
  })

  it('turning off deletes on the server first, and stays on when that fails', async () => {
    sync.start()
    await pass(RETURN_MS)
    server.problem = 'offline'
    expect(await sync.disconnect()).toBe(false)
    expect(keychain).toEqual(MINE)
    server.problem = null
    expect(await sync.disconnect()).toBe(true)
    expect([keychain, server.unlinked, sync.state.get().connected]).toEqual([null, ['token-1'], false])
    server.asked = []
    await pass(10 * ASK_MS)
    expect(server.asked).toEqual([])
  })

  it('another device took over: this one forgets its token and says so', async () => {
    server.tokens = ['token-9']
    sync.start()
    await pass(RETURN_MS)
    expect(sync.state.get()).toMatchObject({ connected: false, problem: 'refused' })
    expect(keychain).toBeNull()
  })

  it('after an erase the server is told to delete the copy', async () => {
    sync.start()
    await pass(RETURN_MS)
    keychain = null
    await sync.reload()
    expect([server.unlinked, sync.state.get().connected]).toEqual([['token-1'], false])
  })

  it('nothing of another household goes out', async () => {
    sync.start()
    await pass(RETURN_MS)
    here.household = 'h2'
    here.open = ['Theirs']
    await sync.reload()
    await pass(ASK_MS)
    expect(server.unlinked).toEqual(['token-1'])
    expect(JSON.stringify(server.snapshot)).not.toContain('Theirs')
    expect([keychain, sync.state.get().connected]).toEqual([null, false])
  })
})

it('an error of the database or the Keychain is noted, and it goes on', async () => {
  here.breaks = true
  sync.start()
  await pass(RETURN_MS)
  expect([here.failed, sync.state.get().problem, server.asked]).toEqual([['sync'], 'failed', []])
  here.breaks = false
  await pass(ASK_MS)
  expect(sync.state.get().problem).toBeNull()
})
