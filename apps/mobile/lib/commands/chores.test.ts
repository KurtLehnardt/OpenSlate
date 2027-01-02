/** "Mark dishes as done" from Alexa (docs/specs/smart-home.md, 10.5), on a real database. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createDriver, type Driver } from '../db/driver'
import { runMigrations } from '../db/migrations'
import { createRepos } from '../db/repos'
import { openNodeConnection } from '../db/testing/node-driver'

vi.mock('expo-secure-store', () => ({ deleteItemAsync: async () => undefined, getItemAsync: async () => null, setItemAsync: async () => undefined }))
vi.mock('expo-calendar', () => ({}))
const { runCommand } = await import('./run')

/** Tuesday, 29 December 2026, 15:12 in New York. */
const AFTERNOON = '2026-12-29T20:12:00.000Z'

let conn: ReturnType<typeof openNodeConnection>
let db: Driver
let n = 0
beforeEach(async () => {
  vi.stubGlobal('__DEV__', true)
  for (const level of ['log', 'warn', 'error'] as const) vi.spyOn(console, level).mockImplementation(() => undefined)
  conn = openNodeConnection()
  db = createDriver(conn, { watchdogMs: false })
  await runMigrations(db)
  await db.exec("INSERT INTO households (id, name, timezone) VALUES ('h1', 'Home', 'America/New_York')")
  for (const id of ['ann', 'bo', 'cy']) await db.exec(`INSERT INTO members (id, household_id, name, role, color) VALUES ('${id}', 'h1', '${id}', 'child', '#000000')`)
})
afterEach(() => {
  conn.close()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

const repos = () => createRepos(db)
const chore = (title: string, memberIds: string[], more: object = {}) =>
  repos().tasks.create({ household_id: 'h1', title, description: null, category: null, assigned_member_id: memberIds[0] ?? null, memberIds, star_value: 3, recurrence: 'FREQ=DAILY', icon: null, created_at: '2026-12-01T12:00:00.000Z', ...more } as never)
const newId = () => `00000000-0000-4000-8000-${String(++n).padStart(12, '0')}`
const mark = (task: string, member: string, { id = newId(), at = AFTERNOON, now = Date.parse(at) + 5000 } = {}) =>
  runCommand(
    { version: 1, id, command: { kind: 'chore.done', chore: task, member }, createdAt: at, timeZone: 'America/New_York', source: 'alexa', locked: null, voiceOnly: true },
    { db: async () => db, claim: () => true, isPad: true, allowOld: true, now: () => now }
  )
const rows = async (task: string) => (await repos().taskCompletions.listForTask(task)).map((c) => [c.member_id, c.completed_at, c.stars_earned, c.completed_by, c.status])

describe('a chore is done', () => {
  it('for the person who was named, who earns the stars, at the time it was said', async () => {
    const { id } = await chore('Wash dishes', ['ann'])
    expect(await mark(id, 'ann')).toEqual({ outcome: { kind: 'done', sentence: 'wash dishes is done for ann.' }, wrote: true, queue: 'delete' })
    expect(await rows(id)).toEqual([['ann', AFTERNOON, 3, null, 'done']])
  })

  it('once: the same command again, and another one on the same day', async () => {
    const { id } = await chore('Wash dishes', ['ann'])
    const command = newId()
    await mark(id, 'ann', { id: command })
    expect(await mark(id, 'ann', { id: command })).toMatchObject({ outcome: { sentence: 'That was already done.' }, wrote: false, queue: 'delete' })
    expect(await mark(id, 'ann')).toMatchObject({ outcome: { sentence: 'wash dishes was already done.' }, wrote: false })
    expect(await rows(id)).toHaveLength(1)
  })

  it('on the day when it was said, when the app comes days later', async () => {
    const { id } = await chore('Wash dishes', ['ann'])
    // 23:30 in New York is the next day in UTC.
    await mark(id, 'ann', { at: '2026-12-30T04:30:00.000Z', now: Date.parse('2027-01-10T12:00:00Z') })
    expect((await rows(id)).map((r) => r[1])).toEqual(['2026-12-30T04:30:00.000Z'])
  })

  it('a chore of nobody in particular, for anybody', async () => {
    const { id } = await chore('Take out trash', [])
    expect((await mark(id, 'bo')).outcome.kind).toBe('done')
    expect((await rows(id)).map((r) => r[0])).toEqual(['bo'])
  })

  it('a shared chore, for each person', async () => {
    const { id } = await chore('Make your bed', ['ann', 'bo'])
    await mark(id, 'ann')
    await mark(id, 'bo')
    expect((await rows(id)).map((r) => r[0]).sort()).toEqual(['ann', 'bo'])
  })
})

describe('nothing is written, and the command is over', () => {
  it.each<[string, () => Promise<[string, string]>, string]>([
    ['a chore that was deleted', async () => ['gone', 'ann'], 'That chore is not there any more.'],
    ['a person who was removed', async () => {
      const { id } = await chore('Wash dishes', [])
      await repos().members.remove('cy')
      return [id, 'cy']
    }, 'That person is not there any more.'],
    ['a chore of somebody else', async () => [(await chore('Wash dishes', ['ann'])).id, 'bo'], 'That is a chore of somebody else.'],
    ['ids that are none', async () => ['a b', "x'"], "I couldn't read that. Nothing was changed."],
  ])('%s', async (_name, make, sentence) => {
    const [task, member] = await make()
    expect(await mark(task, member)).toEqual({ outcome: { kind: 'failed', sentence }, wrote: false, queue: 'aside' })
    expect(await db.all('SELECT * FROM task_completions')).toEqual([])
  })
})

it('waits while a backup or a restore runs', async () => {
  const { id } = await chore('Wash dishes', ['ann'])
  const command = { version: 1, id: newId(), command: { kind: 'chore.done', chore: id, member: 'ann' }, createdAt: AFTERNOON, timeZone: 'America/New_York', source: 'alexa', locked: null, voiceOnly: true }
  expect(await runCommand(command, { db: async () => db, claim: () => false, isPad: true, allowOld: true })).toMatchObject({ wrote: false, queue: 'keep' })
  expect(await rows(id)).toEqual([])
})
