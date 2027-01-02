/** The copy for Alexa, on a real database: it says what the Today screen shows, and nothing that Alexa is not asked for. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ALEXA_DAYS, ALEXA_LIMITS, readAlexaSnapshot } from '@skylite/shared'
import { createDriver, type Driver } from '../db/driver'
import { runMigrations } from '../db/migrations'
import { createRepos } from '../db/repos'
import { openNodeConnection } from '../db/testing/node-driver'
import { buildAlexaSnapshot, dayNow } from './snapshot'

/** Tuesday, 29 December 2026, 15:12 in New York. */
const NOW = Date.parse('2026-12-29T20:12:00Z')
const TODAY = '2026-12-29'

let conn: ReturnType<typeof openNodeConnection>
let db: Driver
beforeEach(async () => {
  vi.stubGlobal('__DEV__', true)
  conn = openNodeConnection()
  db = createDriver(conn, { watchdogMs: false })
  await runMigrations(db)
  await db.exec("INSERT INTO households (id, name, timezone) VALUES ('h1', 'Home', 'America/New_York')")
  for (const [i, name] of ['Ann', 'Bo'].entries()) await db.exec(`INSERT INTO members (id, household_id, name, role, color, sort_order) VALUES ('${name.toLowerCase()}', 'h1', '${name}', 'child', '#000000', ${i})`)
})
afterEach(() => {
  conn.close()
  vi.unstubAllGlobals()
})

const repos = () => createRepos(db)
const chore = (title: string, memberIds: string[], more: object = {}) =>
  repos().tasks.create({ household_id: 'h1', title, description: 'a secret note', category: null, assigned_member_id: memberIds[0] ?? null, memberIds, star_value: 3, recurrence: 'FREQ=DAILY', icon: null, created_at: '2026-12-01T12:00:00.000Z', ...more } as never)
const build = async (now = NOW) => (await buildAlexaSnapshot(repos(), now, async () => undefined))!

describe('buildAlexaSnapshot', () => {
  it('an empty household, and none', async () => {
    const { household, day, snapshot } = await build()
    expect([household, day]).toEqual(['h1', TODAY])
    expect(snapshot).toMatchObject({ version: 1, timeZone: 'America/New_York', groceries: null, people: [{ id: 'ann', name: 'Ann' }, { id: 'bo', name: 'Bo' }] })
    expect(snapshot.dinners).toHaveLength(ALEXA_DAYS)
    expect(snapshot.dinners[0]).toEqual({ day: TODAY, say: 'Nothing is planned for dinner.' })
    expect(snapshot.chores.map((c) => c.items)).toEqual(Array(ALEXA_DAYS).fill([]))
    await db.exec('DELETE FROM households')
    expect(await buildAlexaSnapshot(repos(), NOW)).toBeNull()
  })

  it('the open items of the grocery list', async () => {
    const list = await repos().lists.create({ household_id: 'h1', name: 'Store', list_type: 'shopping' })
    for (const text of ['Milk', 'Eggs']) await repos().listItems.create({ list_id: list.id, text, section_id: null })
    const [milk] = await repos().listItems.list(list.id)
    await repos().listItems.update(milk!.id, { checked: 1 } as never)
    expect((await build()).snapshot.groceries).toEqual({ list: 'Store', open: ['Eggs'] })
  })

  it('the dinners of the days to come', async () => {
    const plan = (date: string, title: string) => repos().meals.upsertSlot({ household_id: 'h1', date, meal_type: 'dinner', title, dishes: [{ title }] })
    await plan(TODAY, 'Tacos')
    await plan('2027-01-05', 'Pizza')
    await plan('2027-01-06', 'Too far')
    const { dinners } = (await build()).snapshot
    expect([dinners[0], dinners[1], dinners[7]]).toEqual([{ day: TODAY, say: 'Tacos.' }, { day: '2026-12-30', say: 'Nothing is planned for dinner.' }, { day: '2027-01-05', say: 'Pizza.' }])
    expect(JSON.stringify(dinners)).not.toContain('Too far')
  })

  it('the chores of each day, with who still has to do them', async () => {
    const dishes = await chore('Dishes', ['ann'])
    const bed = await chore('Bed', ['ann', 'bo'])
    const trash = await chore('Trash', [])
    await repos().tasks.complete(bed.id, 'bo', { completedAt: new Date(NOW).toISOString() })
    await repos().tasks.complete(dishes.id, 'ann', { completedAt: '2026-12-28T20:00:00.000Z' })
    const { chores } = (await build()).snapshot
    const by = (day: number) => Object.fromEntries(chores[day]!.items.map(({ id: _id, title, ...rest }) => [title, rest]))
    expect(by(0)).toEqual({ Dishes: { left: ['ann'], done: [] }, Bed: { left: ['ann'], done: ['bo'] }, Trash: { left: [], done: [], anyone: 'left' } })
    expect(by(1)).toEqual({ Dishes: { left: ['ann'], done: [] }, Bed: { left: ['ann', 'bo'], done: [] }, Trash: { left: [], done: [], anyone: 'left' } })
    await repos().tasks.complete(trash.id, 'bo', { completedAt: new Date(NOW).toISOString() })
    expect((await build()).snapshot.chores[0]!.items.find((c) => c.title === 'Trash')).toMatchObject({ anyone: 'done' })
  })

  it('has no note, no star and no person who was removed', async () => {
    await chore('Dishes', ['ann'])
    await repos().members.remove('bo')
    const text = JSON.stringify((await build()).snapshot)
    expect(text).not.toMatch(/secret note|star|"Bo"/)
  })

  it('is always one that the server takes, whatever is in the household', async () => {
    const list = await repos().lists.create({ household_id: 'h1', name: 'x'.repeat(400), list_type: 'shopping' })
    await repos().listItems.create({ list_id: list.id, text: '🥛'.repeat(400), section_id: null })
    await chore('y'.repeat(900), ['ann'])
    const { snapshot } = await build()
    expect(readAlexaSnapshot(JSON.parse(JSON.stringify(snapshot)))).toEqual(snapshot)
    expect(snapshot.groceries!.open[0]!.length).toBeLessThanOrEqual(ALEXA_LIMITS.text)
    expect(snapshot.groceries!.open[0]).toMatch(/^(?:🥛)+$/u)
  })
})

it('dayNow is the day of the household', () => {
  expect([dayNow('America/New_York', Date.parse('2026-12-30T04:59:00Z')), dayNow('America/New_York', Date.parse('2026-12-30T05:01:00Z'))]).toEqual([TODAY, '2026-12-30'])
})
