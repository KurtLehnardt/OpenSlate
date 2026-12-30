/** One command from its envelope to its sentence, with the groceries (docs/specs/smart-home.md 4.2, 4.4, 5). */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { subscribe } from '../db/bus'
import { createDriver, type Connection, type Driver } from '../db/driver'
import { runMigrations } from '../db/migrations'
import { createRepos } from '../db/repos'
import { openNodeConnection } from '../db/testing/node-driver'
import { toStoredPatch } from '../meal-plan/settings'
import type { Envelope } from './types'

vi.mock('expo-secure-store', () => ({ deleteItemAsync: async () => undefined, getItemAsync: async () => null, setItemAsync: async () => undefined }))
vi.mock('expo-calendar', () => ({}))

const { KV_KEYS, kvGet, kvSet } = await import('../db/kv')
const { runCommand } = await import('./run')
const { RULES } = await import('./rules')
const { groceryAdd } = await import('./groceries')

const NOW = Date.parse('2026-12-29T15:00:00Z')
const SAVED = 'I saved that. OpenSlate will add it when it opens next.'
const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`

let conn: ReturnType<typeof openNodeConnection>
let db: Driver
/** Every statement in its order, with a line for the claim. */
let steps: string[]
/** Statements that fail, by a part of their text or parameters. */
let failAt: string | null

beforeEach(async () => {
  vi.stubGlobal('__DEV__', true)
  for (const level of ['log', 'warn', 'error'] as const) vi.spyOn(console, level).mockImplementation(() => undefined)
  conn = openNodeConnection()
  steps = []
  failAt = null
  const seen = async <T>(sql: string, params: readonly unknown[], go: () => Promise<T>): Promise<T> => {
    steps.push(sql)
    if (failAt && `${sql} ${params.join(' ')}`.includes(failAt)) throw new Error(`no room for ${params.join(' ')}`)
    return go()
  }
  const wrapped: Connection = {
    ...conn,
    run: (sql, params) => seen(sql, params, () => conn.run(sql, params)),
    get: (sql, params) => seen(sql, params, () => conn.get(sql, params)),
    all: (sql, params) => seen(sql, params, () => conn.all(sql, params)),
    exec: (sql) => seen(sql, [], () => conn.exec(sql)),
  }
  db = createDriver(wrapped, { watchdogMs: false })
  await runMigrations(db)
  await db.exec("INSERT INTO households (id, name) VALUES ('h1', 'Home')")
  await db.run('DELETE FROM change_log')
})
afterEach(() => {
  conn.close()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

const claim = vi.fn<(id: string) => boolean>()
beforeEach(() => void claim.mockReset().mockImplementation(() => (steps.push('claim'), true)))
const deps = () => ({ db: async () => db, claim, isPad: false, now: () => NOW })

let next = 100
const envelope = (command: Envelope['command'], over: Partial<Envelope> = {}): Envelope => ({
  version: 1,
  id: id(next++),
  command,
  createdAt: '2026-12-29T14:59:58Z',
  timeZone: 'America/New_York',
  source: 'siri',
  locked: false,
  voiceOnly: null,
  ...over,
})
const add = (items: string, over: Partial<Envelope> = {}) => runCommand(envelope({ kind: 'grocery.add', items }, over), deps())
const read = () => runCommand(envelope({ kind: 'grocery.read' }), deps())

const repos = () => createRepos(db)
const makeList = (name: string, over: object = {}) => repos().lists.create({ household_id: 'h1', name, ...over })
const texts = async (listId?: string) =>
  (await db.all<{ text: string }>(`SELECT text FROM list_items ${listId ? `WHERE list_id = '${listId}'` : ''} ORDER BY sort_order, id`)).map((r) => r.text)
const names = async () => (await db.all<{ name: string }>('SELECT name FROM lists ORDER BY sort_order')).map((r) => r.name)

describe('grocery.add', () => {
  it.each([
    ['Milk and eggs', ['Milk', 'Eggs'], 'Added 2 things to Groceries: milk and eggs.'],
    ['milk, eggs and bread', ['Milk', 'Eggs', 'Bread'], 'Added 3 things to Groceries: milk, eggs and bread.'],
    ['macaroni and cheese', ['Macaroni and cheese'], 'Added one thing to Groceries: macaroni and cheese.'],
    ['milk and egg free bread', ['Milk', 'Egg free bread'], 'Added 2 things to Groceries: milk and egg free bread.'],
    ['nut, milk and egg free cake', ['Nut, milk and egg free cake'], 'Added one thing to Groceries: nut, milk and egg free cake.'],
  ])('%s', async (said, items, sentence) => {
    await makeList('Groceries')
    expect(await add(said)).toEqual({ outcome: { kind: 'done', sentence }, wrote: true, queue: 'delete' })
    expect(await texts()).toEqual(items)
  })

  it('writes the same as an item that is typed: rows, places and change log', async () => {
    const list = await makeList('Groceries')
    const section = await repos().listSections.create({ list_id: list.id, name: 'Dairy' })
    await repos().listItems.create({ list_id: list.id, text: 'Tea', section_id: section.id })
    const rows = async () => {
      const items = await db.all<{ id: string }>('SELECT * FROM list_items WHERE is_section = 0 ORDER BY sort_order DESC LIMIT 1')
      const log = await db.all('SELECT table_name, row_id, op FROM change_log ORDER BY seq')
      return { item: { ...items[0], id: '', sort_order: 0, created_at: '', updated_at: '' }, log: log.map((l) => ({ ...(l as object), own: (l as { row_id: string }).row_id === items[0].id, row_id: '' })) }
    }
    await db.run('DELETE FROM change_log')
    // What hooks/mutations/useListMutations.ts does with the text of the field.
    await repos().listItems.create({ list_id: list.id, text: 'Milk', section_id: null })
    const typed = await rows()
    await db.run('DELETE FROM change_log')
    await add('milk')
    expect(await rows()).toEqual(typed)
    expect(typed.log).toEqual([{ table_name: 'list_items', op: 'I', own: true, row_id: '' }])
    expect(await db.all('SELECT sort_order FROM list_items WHERE is_section = 0 ORDER BY sort_order')).toEqual([0, 1, 2].map((sort_order) => ({ sort_order })))
  })

  it('an item that is on the list, checked or not, gets a line of its own, as when it is typed', async () => {
    const list = await makeList('Groceries')
    const old = await repos().listItems.create({ list_id: list.id, text: 'Milk', checked: true })
    await repos().listItems.create({ list_id: list.id, text: 'Eggs' })
    await add('milk and eggs')
    expect(await db.all('SELECT text, checked FROM list_items ORDER BY sort_order')).toEqual([
      { text: 'Milk', checked: 1 },
      { text: 'Eggs', checked: 0 },
      { text: 'Milk', checked: 0 },
      { text: 'Eggs', checked: 0 },
    ])
    expect((await repos().listItems.get(old.id))?.checked).toBe(true)
  })

  it('goes to the list of the meal plan, else the default shopping list, else the first one, never to another kind', async () => {
    await makeList('Chores', { list_type: 'todo', is_default: true })
    const first = await makeList('Corner shop')
    expect((await add('tea')).outcome.sentence).toBe('Added tea to Corner shop.')
    const usual = await makeList('Usual', { is_default: true })
    expect((await add('tea')).outcome.sentence).toBe('Added tea to Usual.')
    const chosen = await makeList('Market')
    await repos().households.update({ settings: toStoredPatch({ listId: chosen.id }) })
    expect((await add('jam')).outcome.sentence).toBe('Added jam to Market.')
    expect([await texts(first.id), await texts(usual.id), await texts(chosen.id)]).toEqual([['Tea'], ['Tea'], ['Jam']])
  })

  it('makes Groceries once when there is no shopping list, also for two commands at the same time', async () => {
    await makeList('Chores', { list_type: 'todo' })
    const [a, b] = await Promise.all([add('milk'), add('eggs')])
    expect([a.outcome.sentence, b.outcome.sentence]).toEqual(['Added milk to Groceries.', 'Added eggs to Groceries.'])
    expect(await names()).toEqual(['Chores', 'Groceries'])
    expect(await db.get("SELECT household_id, list_type, is_default, color FROM lists WHERE name = 'Groceries'")).toEqual({
      household_id: 'h1', list_type: 'shopping', is_default: 0, color: null,
    })
    expect(await texts()).toEqual(['Milk', 'Eggs'])
  })

  it('tells the open screens', async () => {
    const list = await makeList('Groceries')
    await new Promise((done) => setTimeout(done, 5))
    const heard: string[] = []
    const stop = subscribe((table) => void heard.push(table))
    await add('milk')
    await new Promise((done) => setTimeout(done, 5))
    stop()
    // Not kv: its readers are the settings, and they have not changed.
    expect(heard).toEqual(['list_items'])
    expect(await texts(list.id)).toEqual(['Milk'])
  })

  it('takes its ids from the source it is given', async () => {
    let n = 0
    await runCommand(envelope({ kind: 'grocery.add', items: 'milk and eggs' }), { ...deps(), newId: () => `new-${n++}` })
    expect(await db.all('SELECT id FROM lists')).toEqual([{ id: 'new-0' }])
    expect(await db.all('SELECT id FROM list_items ORDER BY sort_order')).toEqual([{ id: 'new-1' }, { id: 'new-2' }])
  })

  it.each<[string, unknown, string]>([
    ['nothing', '', "I didn't hear what to add."],
    ['only marks', ' , . ', "I didn't hear what to add."],
    ['too long', 'milk '.repeat(500), 'That was too much at once. Nothing was added.'],
    ['one item that is too long', 'milk'.repeat(60), 'That was too much at once. Nothing was added.'],
    ['too many items', Array.from({ length: 51 }, (_, i) => `x${i}`).join(', '), 'That was too much at once. Nothing was added.'],
    ['a control character', `milk${String.fromCharCode(0)}`, "I couldn't read that. Nothing was changed."],
    ['no text', undefined, "I couldn't read that. Nothing was changed."],
    ['a list', ['milk'], "I couldn't read that. Nothing was changed."],
  ])('refuses %s and writes nothing', async (_name, items, sentence) => {
    // Nothing heard has nothing to show a person: its file is deleted.
    const queue = sentence === "I didn't hear what to add." ? 'delete' : 'aside'
    expect(await add(items as string)).toEqual({ outcome: { kind: 'failed', sentence }, wrote: false, queue })
    expect(await names()).toEqual([])
    expect(claim).not.toHaveBeenCalled()
  })

  it('takes the most items that it allows', async () => {
    await add(Array.from({ length: 50 }, (_, i) => `x${i}`).join(', '))
    expect(await texts()).toHaveLength(50)
  })
})

describe('grocery.read', () => {
  it('says what is still to buy, in the order of the screen', async () => {
    const list = await makeList('Groceries')
    const r = repos()
    const dairy = await r.listSections.create({ list_id: list.id, name: 'Dairy' })
    await r.listItems.create({ list_id: list.id, text: 'Milk', section_id: dairy.id })
    await r.listItems.create({ list_id: list.id, text: 'Tea' })
    await r.listItems.create({ list_id: list.id, text: 'Eggs', checked: true })
    expect(await read()).toEqual({
      outcome: { kind: 'answer', sentence: 'There are 2 things on Groceries: tea and milk.' },
      wrote: false,
      queue: 'delete',
    })
  })

  it('names the first few of a long list and how many there are', async () => {
    const list = await makeList('Groceries')
    for (let i = 1; i <= 12; i++) await repos().listItems.create({ list_id: list.id, text: `Thing${i}` })
    expect((await read()).outcome.sentence).toBe(
      'There are 12 things on Groceries. The first five are thing1, thing2, thing3, thing4 and thing5.'
    )
  })

  it('an empty list, and no list: nothing is made', async () => {
    expect((await read()).outcome).toEqual({ kind: 'answer', sentence: 'There is no grocery list yet.' })
    expect(await names()).toEqual([])
    await makeList('Groceries')
    expect((await read()).outcome).toEqual({ kind: 'answer', sentence: 'There is nothing to buy on Groceries.' })
  })

  it('writes nothing, notes nothing and needs no claim', async () => {
    await makeList('Groceries')
    await db.run('DELETE FROM change_log')
    await read()
    expect(claim).not.toHaveBeenCalled()
    expect(await kvGet(db, KV_KEYS.commandsApplied)).toBeNull()
    expect(await db.all('SELECT * FROM change_log')).toEqual([])
  })
})

describe('exactly once', () => {
  const again = { outcome: { kind: 'done', sentence: 'That was already done.' }, wrote: false, queue: 'delete' }

  it('the same id twice gives one item', async () => {
    expect((await add('milk', { id: id(1) })).wrote).toBe(true)
    expect(await add('milk', { id: id(1) })).toEqual(again)
    expect(await texts()).toEqual(['Milk'])
    expect(claim).toHaveBeenCalledTimes(1)
  })

  it('also when both run at the same time', async () => {
    const both = await Promise.all([add('milk', { id: id(1) }), add('milk', { id: id(1) })])
    expect(both.map((r) => r.wrote).sort()).toEqual([false, true])
    expect(await texts()).toEqual(['Milk'])
  })

  it('also after the item, or the whole list, was deleted', async () => {
    await add('milk', { id: id(1) })
    await db.run('DELETE FROM list_items')
    expect(await add('milk', { id: id(1) })).toEqual(again)
    await db.run('DELETE FROM lists')
    expect(await add('milk', { id: id(1) })).toEqual(again)
    expect(await names()).toEqual([])
  })

  it('two ids with the same words are two commands', async () => {
    await add('milk')
    await add('milk')
    expect(await texts()).toEqual(['Milk', 'Milk'])
  })
})

describe('the claim', () => {
  it('comes directly before the write, with the id as it was sent, and within the transaction', async () => {
    const swift = 'E621E1F8-C36C-495A-93FC-0C247A3E6E5F'
    steps = []
    await add('milk', { id: swift })
    const at = steps.indexOf('claim')
    expect(steps[at + 1]).toMatch(/^INSERT INTO lists/)
    expect(steps.slice(0, at).filter((sql) => /INSERT|UPDATE|DELETE/.test(sql))).toEqual([])
    expect(steps.slice(0, at).filter((sql) => /^BEGIN/.test(sql))).toHaveLength(1)
    expect(steps.filter((sql) => /^(BEGIN|COMMIT|ROLLBACK)/.test(sql))).toEqual(['BEGIN IMMEDIATE', 'COMMIT'])
    expect(claim.mock.calls).toEqual([[swift]])
  })

  it.each<[string, () => unknown]>([
    ['says no', () => false],
    ['breaks', () => { throw new Error('gone') }],
    ['is not an answer', () => Promise.resolve(true)],
    ['says nothing', () => undefined],
  ])('writes nothing when it %s, and the command can come again', async (_name, answer) => {
    claim.mockImplementationOnce(answer as () => boolean)
    expect(await add('milk', { id: id(1) })).toEqual({
      outcome: { kind: 'failed', sentence: SAVED },
      wrote: false,
      queue: 'keep',
    })
    expect(await names()).toEqual([])
    expect(await db.all('SELECT * FROM change_log')).toEqual([])
    expect(await kvGet(db, KV_KEYS.commandsApplied)).toBeNull()
    expect((await add('milk', { id: id(1) })).wrote).toBe(true)
  })
})

describe('the transaction', () => {
  it.each([
    ['the second item', 'Eggs'],
    ['the note', KV_KEYS.commandsApplied + ' ['],
    ['the commit', 'COMMIT'],
  ])('an error at %s leaves neither an item nor a note, and the next run does it', async (_name, at) => {
    failAt = at
    const result = await add('milk and eggs', { id: id(1) })
    expect(result).toEqual({ outcome: { kind: 'failed', sentence: SAVED }, wrote: false, queue: 'keep' })
    failAt = null
    expect(await names()).toEqual([])
    expect(await texts()).toEqual([])
    expect(await kvGet(db, KV_KEYS.commandsApplied)).toBeNull()
    expect(await db.all('SELECT * FROM change_log')).toEqual([])
    expect((await add('milk and eggs', { id: id(1) })).wrote).toBe(true)
    expect(await texts()).toEqual(['Milk', 'Eggs'])
  })

  it('a database that cannot be opened ends with a sentence', async () => {
    const closed = { ...deps(), db: () => Promise.reject(new Error('unable to open database file')) }
    expect(await runCommand(envelope({ kind: 'grocery.add', items: 'milk' }), closed)).toEqual({ outcome: { kind: 'failed', sentence: SAVED }, wrote: false, queue: 'keep' })
    expect(await runCommand(envelope({ kind: 'grocery.read' }), closed)).toEqual({
      outcome: { kind: 'failed', sentence: "That didn't work. Nothing was changed." }, wrote: false, queue: 'delete',
    })
  })

  it('without a household there is nothing to add to', async () => {
    await db.run('DELETE FROM households')
    expect(await add('milk')).toEqual({ outcome: { kind: 'failed', sentence: SAVED }, wrote: false, queue: 'keep' })
    // Nothing is kept of a question.
    expect(await read()).toEqual({ outcome: { kind: 'failed', sentence: 'Please set up OpenSlate first.' }, wrote: false, queue: 'delete' })
    expect(claim).not.toHaveBeenCalled()
  })
})

describe('beside everything else that writes', () => {
  /** A real gap between statements, as with the native thread of expo-sqlite. */
  const slow = async () => {
    const d = createDriver({
      ...conn,
      run: async (sql, params) => {
        await new Promise((done) => setTimeout(done, 1))
        if (failAt && params.includes(failAt)) throw new Error('disk')
        return conn.run(sql, params)
      },
    }, { watchdogMs: false })
    return { ...deps(), db: async () => d, d }
  }

  it('a command that rolls back takes nothing of a screen or of the sync with it', async () => {
    const list = await makeList('Groceries')
    const { d, ...slowDeps } = await slow()
    const both = envelope({ kind: 'grocery.add', items: 'milk and eggs' })
    failAt = 'Eggs'
    const [result] = await Promise.all([
      runCommand(both, slowDeps),
      createRepos(d).listItems.create({ list_id: list.id, text: 'Typed' }),
      d.tx((t) => createRepos(t).listItems.create({ list_id: list.id, text: 'Synced' })),
    ])
    expect(result).toMatchObject({ wrote: false, queue: 'keep' })
    failAt = null
    expect(await texts()).toEqual(['Typed', 'Synced'])
    expect((await runCommand(both, slowDeps)).wrote).toBe(true)
    expect(await texts()).toEqual(['Typed', 'Synced', 'Milk', 'Eggs'])
  })

  it('ten commands, each twice, all at once: ten items and one list', async () => {
    const { d: _d, ...slowDeps } = await slow()
    const ten = Array.from({ length: 10 }, (_, i) => envelope({ kind: 'grocery.add', items: `x${i}` }))
    const results = await Promise.all([...ten, ...ten].map((e) => runCommand(e, slowDeps)))
    expect(results.filter((r) => r.wrote)).toHaveLength(10)
    expect(await texts()).toHaveLength(10)
    expect(await names()).toEqual(['Groceries'])
  })

  it('a referee that gives each command out once must release it when the advice is keep', async () => {
    const given = new Set<string>()
    const once = { ...deps(), claim: (i: string) => !given.has(i) && !!given.add(i) }
    const milk = envelope({ kind: 'grocery.add', items: 'milk' })
    failAt = 'COMMIT'
    expect(await runCommand(milk, once)).toMatchObject({ wrote: false, queue: 'keep' })
    failAt = null
    expect(await runCommand(milk, once)).toMatchObject({ wrote: false, queue: 'keep' })
    given.delete(milk.id)
    expect(await runCommand(milk, once)).toMatchObject({ wrote: true, queue: 'delete' })
    expect(await texts()).toEqual(['Milk'])
  })

  it('a clock that was far ahead for a while does not bring a command back', async () => {
    await add('milk', { id: id(1) })
    const later = NOW + 40 * 86_400_000
    await runCommand(envelope({ kind: 'grocery.add', items: 'tea' }, { createdAt: new Date(later).toISOString() }), { ...deps(), now: () => later })
    expect(await add('milk', { id: id(1) })).toMatchObject({ wrote: false, queue: 'delete' })
    expect(await texts()).toEqual(['Milk', 'Tea'])
  })
})

describe('it never throws', () => {
  const oneOf = expect.stringMatching(/^(delete|keep|ask|aside)$/)

  it('when a handler breaks while it reads what was said: that would happen again, so the command is set aside', async () => {
    const spy = vi.spyOn(groceryAdd, 'understand').mockImplementation(() => { throw new RangeError('butter') })
    expect(await add('butter')).toEqual({ outcome: { kind: 'failed', sentence: "I couldn't read that. Nothing was changed." }, wrote: false, queue: 'aside' })
    spy.mockRestore()
    expect(JSON.stringify(vi.mocked(console.warn).mock.calls)).toContain('"step":"understand","error":"RangeError"')
    expect(JSON.stringify(vi.mocked(console.warn).mock.calls)).not.toContain('butter')
  })

  it('gives a handler the time and the zone of the command', async () => {
    const spy = vi.spyOn(groceryAdd, 'understand')
    await add('milk', { timeZone: 'Pacific/Auckland' })
    expect(spy.mock.calls[0][1]).toEqual({ createdAt: '2026-12-29T14:59:58Z', timeZone: 'Pacific/Auckland' })
    spy.mockRestore()
  })

  it('what is not given is taken from the app', async () => {
    const said = envelope({ kind: 'grocery.add', items: 'milk' }, { createdAt: new Date().toISOString() })
    expect(await runCommand(said, { ...deps(), now: undefined, newId: undefined, allowOld: undefined })).toMatchObject({ wrote: true })
    expect((await db.get<{ id: string }>('SELECT id FROM list_items'))?.id).toMatch(/^[0-9a-f-]{36}$/)
  })

  it.each<[string, unknown]>([
    ['none', undefined],
    ['null', null],
    ['no database', { claim: () => true }],
    ['a clock that breaks', { db: async () => db, claim: () => true, now: () => { throw new Error('butter') } }],
    ['no claim', { db: async () => db }],
    ['ids that break', { db: async () => db, claim: () => true, now: () => NOW, newId: () => { throw new Error('butter') } }],
  ])('with odd dependencies: %s', async (_name, odd) => {
    for (const input of [envelope({ kind: 'grocery.add', items: 'butter' }), envelope({ kind: 'grocery.read' }), 'junk']) {
      const result = await runCommand(input, odd as never)
      expect(result).toEqual({ outcome: expect.objectContaining({ sentence: expect.any(String) }), wrote: false, queue: oneOf })
    }
    expect(await names()).toEqual([])
    expect(JSON.stringify([console.log, console.warn].flatMap((f) => vi.mocked(f).mock.calls))).not.toContain('butter')
  })

  it('a log or a clock that breaks after the commit does not turn a done command into a failed one', async () => {
    vi.mocked(console.log).mockImplementation(() => { throw new Error('no console') })
    expect(await add('milk')).toMatchObject({ outcome: { kind: 'done' }, wrote: true, queue: 'delete' })
    vi.stubGlobal('__DEV__', undefined)
    let committed = false
    const clock = () => { if (committed) throw new Error('gone'); return NOW }
    const watched: Driver = { ...db, tx: async (fn) => { const r = await db.tx(fn); committed = true; return r } }
    const result = await runCommand(envelope({ kind: 'grocery.add', items: 'tea' }), { ...deps(), db: async () => watched, now: clock })
    expect(result).toMatchObject({ outcome: { kind: 'done' }, wrote: true, queue: 'delete' })
    expect(await texts()).toEqual(['Milk', 'Tea'])
  })
})

describe('an old command', () => {
  const old = { id: id(1), createdAt: '2026-12-22T14:59:59Z' }

  it('is not done silently, but when a person says so', async () => {
    expect(await add('milk', old)).toMatchObject({ outcome: { kind: 'failed' }, wrote: false, queue: 'ask' })
    expect(await names()).toEqual([])
    const asked = await runCommand(envelope({ kind: 'grocery.add', items: 'milk' }, old), { ...deps(), allowOld: true })
    expect(asked.wrote).toBe(true)
  })

  it('that was applied is only cleared away', async () => {
    await add('milk', { id: id(1) })
    expect(await add('milk', old)).toMatchObject({ wrote: false, queue: 'delete' })
    expect(await runCommand(envelope({ kind: 'grocery.add', items: 'milk' }, old), { ...deps(), allowOld: true })).toMatchObject({ wrote: false, queue: 'delete' })
    expect(await texts()).toEqual(['Milk'])
  })
})

describe('the rules', () => {
  afterEach(() => void Object.assign(RULES['grocery.add'], { unlocked: 'allow', locked: 'allow', homepod: 'allow', wall: 'allow' }))

  it('groceries work everywhere', async () => {
    for (const [locked, voiceOnly] of [[true, true], [true, null], [null, null], [false, false]]) {
      expect((await add('milk', { locked, voiceOnly })).wrote).toBe(true)
    }
  })

  it.each([
    ['personal', false, false, 'unlocked'],
    ['personal', true, false, 'locked'],
    ['personal', false, true, 'unlocked'],
    ['personal', true, true, 'homepod'],
    ['shared', false, null, 'wall'],
  ] as const)('a rule for a %s device (locked %s, voice only %s) is followed', async (mode, locked, voiceOnly, place) => {
    await kvSet(db, KV_KEYS.deviceMode, mode)
    Object.assign(RULES['grocery.add'], { [place]: 'phone' })
    expect(await add('milk', { locked, voiceOnly })).toEqual({
      outcome: { kind: 'refused', sentence: 'Please use your phone for that.' },
      wrote: false,
      queue: 'ask',
    })
    expect(await names()).toEqual([])
    expect(claim).not.toHaveBeenCalled()
  })

  it('a refused question is over, a refused add is not lost', async () => {
    Object.assign(RULES['grocery.read'], { unlocked: 'unlock' })
    await makeList('Groceries')
    const refused = await read()
    Object.assign(RULES['grocery.read'], { unlocked: 'allow' })
    expect(refused).toEqual({ outcome: { kind: 'refused', sentence: 'Please unlock your device for that.' }, wrote: false, queue: 'delete' })
  })

  it('a device without a chosen mode counts as a personal one', async () => {
    Object.assign(RULES['grocery.add'], { wall: 'phone' })
    expect((await add('milk', { locked: false, voiceOnly: false })).wrote).toBe(true)
  })

  it.each(['readBack', 'confirm', 'app', 'setting', 'unlock', 'never'])('nothing is written for a rule that is not a plain yes: %s', async (verdict) => {
    Object.assign(RULES['grocery.add'], { unlocked: verdict })
    expect(await add('milk', { locked: false, voiceOnly: false })).toMatchObject({ outcome: { kind: 'refused' }, wrote: false })
    expect(await names()).toEqual([])
  })
})

describe('what is not a command', () => {
  it.each<[string, unknown, string]>([
    ['junk', '{"items":"butter', "I couldn't read that. Nothing was changed."],
    ['another version', { ...envelope({ kind: 'grocery.read' }), version: 9 }, "This version of OpenSlate can't do that."],
    ['another kind', { ...envelope({ kind: 'grocery.read' }), command: { kind: 'butter.melt' } }, "This version of OpenSlate can't do that."],
  ])('%s is set aside without opening the database', async (_name, input, sentence) => {
    const open = vi.fn(async () => db)
    expect(await runCommand(input, { ...deps(), db: open })).toEqual({ outcome: { kind: 'failed', sentence }, wrote: false, queue: 'aside' })
    expect(open).not.toHaveBeenCalled()
  })
})

describe('the log', () => {
  const logged = () => JSON.stringify([console.log, console.warn, console.error].flatMap((f) => vi.mocked(f).mock.calls))

  it('has the kind, the outcome and the time', async () => {
    let t = NOW
    await runCommand(envelope({ kind: 'grocery.add', items: 'butter' }), { ...deps(), now: () => (t += 7) })
    expect(vi.mocked(console.log).mock.calls).toEqual([['[skylite:commands] command', { kind: 'grocery.add', outcome: 'done', ms: expect.any(Number) }]])
  })

  it('says at which step it failed', async () => {
    failAt = 'INSERT INTO list_items'
    await add('butter')
    expect(vi.mocked(console.warn).mock.calls).toEqual([
      ['[skylite:commands] command failed', { kind: 'grocery.add', step: 'write', error: 'Error', ms: 0 }],
    ])
  })

  it('has nothing that was said, whatever happens', async () => {
    const list = await makeList('Butterfly list')
    await add('butter and jam')
    await read()
    await add(`butter${String.fromCharCode(1)}`)
    await add('butter '.repeat(400))
    // Both messages quote the text.
    failAt = 'INSERT INTO list_items'
    await add('butter')
    failAt = null
    await runCommand('{"items":"butter', deps())
    await runCommand({ ...envelope({ kind: 'grocery.read' }), command: { kind: 'butter.melt' }, source: 'butter' }, deps())
    await runCommand(envelope({ kind: 'grocery.add', items: 'butter' }), { ...deps(), claim: () => { throw new Error('butter') } })
    expect(await texts(list.id)).toEqual(['Butter', 'Jam'])
    expect(logged()).toContain('grocery.add')
    expect(logged()).not.toMatch(/butter|jam/i)
  })
})
