import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { planMeals, PLANNER_VERSION, type MealPlan, type PlannedSlot, type PlanSlot } from '@skylite/shared'
import { runMigrations } from '../db/migrations'
import { openNodeDriver } from '../db/testing/node-driver'
import type { Repos } from '../db/repos/types'
import { mealCalendarEvent } from './calendar'

// lib/utils imports the React Native polyfill (Flow source); Node has crypto already.
vi.mock('react-native-get-random-values', () => ({}))
const { createRepos } = await import('../db/repos/index')
const { applyMealPlan, toPlannerRecipe } = await import('./apply')

let db: ReturnType<typeof openNodeDriver>
let repos: Repos

const slot = (date: string, s: PlanSlot, recipeId: string | null, source: PlannedSlot['source'] = 'planned'): PlannedSlot => ({
  date,
  slot: s,
  recipeId,
  source,
  reasons: [],
})
const plan = (slots: PlannedSlot[], seed: number | string = 's1'): MealPlan => ({
  slots,
  shoppingList: [],
  warnings: [],
  excluded: [],
  seed,
  plannerVersion: PLANNER_VERSION,
})
const ing = (...lines: string[]) => lines.map((item) => ({ item, quantity: '', unit: '' }))

async function setup(tz = 'America/New_York') {
  db = openNodeDriver()
  await runMigrations(db)
  await db.exec(`INSERT INTO households (id, name, timezone) VALUES ('h1', 'Home', '${tz}')`)
  repos = createRepos(db)
  await repos.recipes.create({ id: 'pasta', household_id: 'h1', title: 'Pasta', ingredients: ing('2 cups flour', '3 eggs') })
  await repos.recipes.create({ id: 'stew', household_id: 'h1', title: 'Stew', ingredients: ing('1 lb beef', '1 cup flour') })
  await repos.recipes.create({ id: 'salad', household_id: 'h1', title: 'Salad', ingredients: ing('1 head lettuce', 'For the dressing:', '!!!') })
  await repos.lists.create({ id: 'groc', household_id: 'h1', name: 'Groceries', list_type: 'shopping' })
  await repos.lists.create({ id: 'todo', household_id: 'h1', name: 'Chores', list_type: 'todo' })
}

const counts = async () => ({
  meals: (await db.get<{ n: number }>('SELECT count(*) n FROM meals'))!.n,
  events: (await db.get<{ n: number }>('SELECT count(*) n FROM events'))!.n,
  items: (await db.get<{ n: number }>('SELECT count(*) n FROM list_items'))!.n,
  log: (await db.get<{ n: number }>('SELECT count(*) n FROM change_log'))!.n,
})
const itemTexts = async () => (await repos.listItems.list('groc')).map((i) => i.text).sort()
const eventTimes = async () =>
  (await db.all<{ title: string; start_time: string; end_time: string }>('SELECT title, start_time, end_time FROM events ORDER BY start_time')).map(
    (e) => `${e.title} ${e.start_time} ${e.end_time}`
  )

beforeEach(() => setup())
afterEach(() => db.close())

describe('leftovers', () => {
  it('are never an ingredient: the groceries of a plan buy what only they would cover, also when marked as a staple', async () => {
    await repos.pantry.upsert({ household_id: 'h1', name: 'beef', category: 'Leftovers', is_staple: true })
    await repos.pantry.upsert({ household_id: 'h1', name: 'flour' })
    await applyMealPlan(plan([slot('2026-12-07', 'dinner', 'stew')]), { repos, groceries: { listId: 'groc' } })
    expect(await itemTexts()).toEqual(['1 lb beef'])
  })
})

const week = () =>
  plan([slot('2026-12-07', 'dinner', 'pasta'), slot('2026-12-08', 'dinner', 'stew'), slot('2026-12-09', 'dinner', 'salad')])

describe('full apply', () => {
  it('writes meals, events and grocery items together and returns the summary', async () => {
    const res = await applyMealPlan(week(), { repos, groceries: { listId: 'groc' } })
    expect(res.ok).toBe(true)
    if (!res.ok) return
    const s = res.summary
    expect(s.meals).toEqual({ created: 3, replaced: 0, unchanged: 0, skipped: 0 })
    expect(s.events).toEqual({ created: 3, updated: 0, unchanged: 0 })
    expect(s.plannerVersion).toBe(PLANNER_VERSION)
    expect(s.seed).toBe('s1')

    const meals = await repos.meals.listRange('h1', '2026-12-07', '2026-12-09')
    expect(meals.map((m) => [m.date, m.meal_type, m.title, m.recipe_id])).toEqual([
      ['2026-12-07', 'dinner', 'Pasta', 'pasta'],
      ['2026-12-08', 'dinner', 'Stew', 'stew'],
      ['2026-12-09', 'dinner', 'Salad', 'salad'],
    ])
    expect(await eventTimes()).toEqual([
      'Pasta 2026-12-07T18:00:00 2026-12-07T18:45:00',
      'Stew 2026-12-08T18:00:00 2026-12-08T18:45:00',
      'Salad 2026-12-09T18:00:00 2026-12-09T18:45:00',
    ])
    const events = await repos.events.list('h1')
    expect(events.map((e) => e.meal_id).sort()).toEqual(meals.map((m) => m.id).sort())

    // flour merges across Pasta and Stew: 2 cups + 1 cup
    expect(await itemTexts()).toEqual(['1 head lettuce', '1 lb beef', '3 cups flour', '3 eggs'].sort())
    expect(s.groceries!.added).toHaveLength(4)
    expect(s.groceries!.headings).toEqual([{ recipeId: 'salad', line: 'For the dressing:' }])
    expect(s.groceries!.unparseable).toEqual([{ recipeId: 'salad', line: '!!!' }])
  })

  it('skips calendar events when calendar is off, and groceries when no list is given', async () => {
    const res = await applyMealPlan(week(), { repos, calendar: false })
    expect(res).toMatchObject({ ok: true, summary: { events: { created: 0 }, groceries: null } })
    expect(await counts()).toMatchObject({ meals: 3, events: 0, items: 0 })
  })

  it('works on a plan from planMeals, using the stored recipes', async () => {
    await repos.pantry.upsert({ household_id: 'h1', name: 'eggs' })
    await repos.pantry.upsert({ household_id: 'h1', name: 'beef', is_staple: true })
    const recipes = (await repos.recipes.list('h1')).map(toPlannerRecipe)
    const p = planMeals({
      recipes,
      pantry: [{ name: 'eggs' }],
      startDate: '2026-12-07',
      endDate: '2026-12-09',
      slots: ['dinner'],
      householdSize: 4,
      seed: 7,
    })
    const res = await applyMealPlan(p, { repos, groceries: { listId: 'groc' } })
    expect(res).toMatchObject({ ok: true, summary: { meals: { created: 3 } } })
    expect(await itemTexts()).toEqual(['1 head lettuce', '3 cups flour'])
    expect(await counts()).toMatchObject({ meals: 3, events: 3 })
  })

  it('emits each changed table once after the commit, and nothing after the commit when nothing changed', async () => {
    const bus = await import('../db/bus')
    const emitted: { table: string; committed: boolean }[] = []
    let committed = false
    const spy = vi.spyOn(bus, 'emit').mockImplementation((table: string) => void emitted.push({ table, committed }))
    // The repositories emit as they write, inside the transaction; apply's own emits come after it.
    const afterCommit = { ...repos, tx: async <T,>(fn: (r: Repos) => Promise<T>) => {
      const out = await repos.tx(fn)
      committed = true
      return out
    } } as Repos
    await applyMealPlan(week(), { repos: afterCommit, groceries: { listId: 'groc' } })
    const post = emitted.filter((e) => e.committed).map((e) => e.table)
    expect([...post].sort()).toEqual(['events', 'list_items', 'meals'])

    emitted.length = 0
    committed = false
    await applyMealPlan(week(), { repos: afterCommit, groceries: { listId: 'groc' } })
    expect(emitted.filter((e) => e.committed)).toEqual([])
    spy.mockRestore()
  })
})

describe('idempotent re-apply', () => {
  it('changes nothing the second time, not even after the items were checked off', async () => {
    await applyMealPlan(week(), { repos, groceries: { listId: 'groc' } })
    const before = await counts()
    const meals = await repos.meals.listRange('h1', '2026-12-07', '2026-12-09')
    for (const it of await repos.listItems.list('groc')) await repos.listItems.toggle(it.id, true)
    const checkedLog = (await counts()).log

    const res = await applyMealPlan(week(), { repos, groceries: { listId: 'groc' } })
    expect(res).toMatchObject({
      ok: true,
      summary: { meals: { created: 0, replaced: 0, unchanged: 3 }, events: { created: 0, updated: 0, unchanged: 3 }, groceries: { added: [] } },
    })
    expect({ ...(await counts()), log: 0 }).toEqual({ ...before, log: 0 })
    expect((await counts()).log).toBe(checkedLog)
    expect(await repos.meals.listRange('h1', '2026-12-07', '2026-12-09')).toEqual(meals)
  })

  it('with includeUnchanged, the unchecked items still block duplicates', async () => {
    await applyMealPlan(week(), { repos, groceries: { listId: 'groc' } })
    const res = await applyMealPlan(week(), { repos, groceries: { listId: 'groc', includeUnchanged: true } })
    expect(res).toMatchObject({ ok: true, summary: { groceries: { added: [] } } })
    if (res.ok) expect(res.summary.groceries!.shortfalls.map((x) => x.key).sort()).toEqual(['beef', 'egg', 'flour', 'lettuce'])
    expect(await itemTexts()).toHaveLength(4)
  })

  it('with includeUnchanged, meals applied earlier without groceries get them now', async () => {
    await applyMealPlan(week(), { repos })
    expect((await counts()).items).toBe(0)
    await applyMealPlan(week(), { repos, groceries: { listId: 'groc', includeUnchanged: true } })
    expect((await counts()).items).toBe(4)
  })
})

describe('partial edits', () => {
  it('an edited plan only changes the slots that changed', async () => {
    const first = week()
    await applyMealPlan(first, { repos, groceries: { listId: 'groc' } })
    const eventIds = (await repos.events.list('h1')).map((e) => e.id).sort()
    const mealsBefore = await repos.meals.listRange('h1', '2026-12-07', '2026-12-09')

    // day 2 goes from stew to pasta; the others are as before
    const edited = plan([slot('2026-12-07', 'dinner', 'pasta'), slot('2026-12-08', 'dinner', 'pasta'), slot('2026-12-09', 'dinner', 'salad')], 's2')
    const res = await applyMealPlan(edited, { repos, groceries: { listId: 'groc' }, previous: first })
    expect(res).toMatchObject({
      ok: true,
      summary: { meals: { created: 0, replaced: 1, unchanged: 2 }, events: { created: 0, updated: 1, unchanged: 2 } },
    })
    const mealsAfter = await repos.meals.listRange('h1', '2026-12-07', '2026-12-09')
    expect(mealsAfter[0]).toEqual(mealsBefore[0])
    expect(mealsAfter[2]).toEqual(mealsBefore[2])
    expect(mealsAfter[1]).toMatchObject({ id: mealsBefore[1].id, title: 'Pasta', recipe_id: 'pasta' })
    // same event rows (ids), the changed one follows the title, times stay
    expect((await repos.events.list('h1')).map((e) => e.id).sort()).toEqual(eventIds)
    expect(await eventTimes()).toContain('Pasta 2026-12-08T18:00:00 2026-12-08T18:45:00')
    // pasta's flour and eggs are on the list already (as "3 cups flour" / "3 eggs"): nothing new is bought
    expect(await itemTexts()).toHaveLength(4)
  })

  it('adds a new slot only, and buys only for it', async () => {
    await applyMealPlan(plan([slot('2026-12-07', 'dinner', 'pasta')]), { repos, groceries: { listId: 'groc' } })
    const res = await applyMealPlan(plan([slot('2026-12-07', 'dinner', 'pasta'), slot('2026-12-08', 'dinner', 'salad')]), {
      repos,
      groceries: { listId: 'groc' },
    })
    expect(res).toMatchObject({ ok: true, summary: { meals: { created: 1, unchanged: 1 } } })
    expect(await itemTexts()).toEqual(['1 head lettuce', '2 cups flour', '3 eggs'])
  })

  it('does not delete a meal the edited plan dropped', async () => {
    await applyMealPlan(week(), { repos })
    await applyMealPlan(plan([slot('2026-12-07', 'dinner', 'pasta'), slot('2026-12-08', 'dinner', null, 'empty')]), { repos })
    expect((await counts()).meals).toBe(3)
  })
})

describe('locks and user meals', () => {
  it('never writes a locked or empty slot', async () => {
    const res = await applyMealPlan(
      plan([slot('2026-12-07', 'dinner', 'pasta', 'locked'), slot('2026-12-08', 'dinner', null, 'empty'), slot('2026-12-09', 'dinner', 'stew')]),
      { repos },
    )
    expect(res).toMatchObject({
      ok: true,
      summary: {
        meals: { created: 1, skipped: 2 },
        skipped: [
          { date: '2026-12-07', reason: 'locked' },
          { date: '2026-12-08', reason: 'empty' },
        ],
      },
    })
    expect((await counts()).meals).toBe(1)
  })

  it('keeps a meal the user entered and reports it, with no event or groceries for it', async () => {
    const mine = await repos.meals.create({ household_id: 'h1', date: '2026-12-07', meal_type: 'dinner', title: 'Grandma lasagna' })
    const res = await applyMealPlan(plan([slot('2026-12-07', 'dinner', 'pasta')]), { repos, groceries: { listId: 'groc' } })
    expect(res).toMatchObject({
      ok: true,
      summary: {
        meals: { created: 0, skipped: 1 },
        events: { created: 0 },
        skipped: [{ status: 'skipped', reason: 'existing_meal', mealId: mine.id, title: 'Grandma lasagna' }],
      },
    })
    expect(await repos.meals.get(mine.id)).toEqual(mine)
    expect(await counts()).toMatchObject({ events: 0, items: 0 })
  })

  it('keeps a user meal that has a different recipe, even with a previous plan that never wrote it', async () => {
    await repos.meals.create({ household_id: 'h1', date: '2026-12-07', meal_type: 'dinner', title: 'Mine', recipe_id: 'stew' })
    const previous = plan([slot('2026-12-07', 'dinner', 'salad')])
    const res = await applyMealPlan(plan([slot('2026-12-07', 'dinner', 'pasta')]), { repos, previous })
    expect(res).toMatchObject({ ok: true, summary: { meals: { skipped: 1 } } })
  })

  it('overwrites with replace: true, or for the listed slots only', async () => {
    const a = await repos.meals.create({ household_id: 'h1', date: '2026-12-07', meal_type: 'dinner', title: 'A' })
    const b = await repos.meals.create({ household_id: 'h1', date: '2026-12-08', meal_type: 'dinner', title: 'B' })
    const p = plan([slot('2026-12-07', 'dinner', 'pasta'), slot('2026-12-08', 'dinner', 'stew')])
    const res = await applyMealPlan(p, { repos, replace: [{ date: '2026-12-07', slot: 'dinner' }] })
    expect(res).toMatchObject({ ok: true, summary: { meals: { replaced: 1, skipped: 1 } } })
    expect(await repos.meals.get(a.id)).toMatchObject({ title: 'Pasta', recipe_id: 'pasta' })
    expect(await repos.meals.get(b.id)).toMatchObject({ title: 'B', recipe_id: null })

    const all = await applyMealPlan(p, { repos, replace: true })
    expect(all).toMatchObject({ ok: true, summary: { meals: { replaced: 1, unchanged: 1 } } })
    expect(await repos.meals.get(b.id)).toMatchObject({ title: 'Stew' })
  })

  it('leaves a title the user edited on an existing meal with the same recipe', async () => {
    await repos.meals.create({ household_id: 'h1', date: '2026-12-07', meal_type: 'dinner', title: 'Pasta (big)', recipe_id: 'pasta' })
    const res = await applyMealPlan(plan([slot('2026-12-07', 'dinner', 'pasta')]), { repos })
    expect(res).toMatchObject({ ok: true, summary: { meals: { unchanged: 1 }, events: { created: 1 } } })
    expect(await eventTimes()).toEqual(['Pasta (big) 2026-12-07T18:00:00 2026-12-07T18:45:00'])
  })

  it('skips a slot whose recipe was deleted', async () => {
    const res = await applyMealPlan(plan([slot('2026-12-07', 'dinner', 'gone')]), { repos })
    expect(res).toMatchObject({ ok: true, summary: { skipped: [{ reason: 'recipe_missing' }] } })
  })
})

describe('critic fixes', () => {
  it('a locked slot of the previous plan is not ours: the user meal there is kept', async () => {
    const grandma = await repos.meals.create({ household_id: 'h1', date: '2026-12-07', meal_type: 'dinner', title: 'Grandma pasta', recipe_id: 'pasta' })
    const a = plan([slot('2026-12-07', 'dinner', 'pasta', 'locked')])
    const b = plan([slot('2026-12-07', 'dinner', 'stew')], 's2')
    const res = await applyMealPlan(b, { repos, previous: a })
    expect(res).toMatchObject({ ok: true, summary: { meals: { skipped: 1, replaced: 0 }, skipped: [{ reason: 'existing_meal' }] } })
    expect(await repos.meals.get(grandma.id)).toEqual(grandma)
  })

  it('an event the user renamed keeps its title when the plan is re-applied: no writes, no change_log rows', async () => {
    await applyMealPlan(week(), { repos })
    const [ev] = await repos.events.list('h1')
    await repos.events.update(ev.id, { title: 'Taco night!' })
    const before = await counts()
    const res = await applyMealPlan(week(), { repos })
    expect(res).toMatchObject({ ok: true, summary: { events: { created: 0, updated: 0, unchanged: 3 } } })
    expect((await repos.events.get(ev.id))!.title).toBe('Taco night!')
    expect(await counts()).toEqual(before)
  })

  it('an unchanged meal whose event was deleted gets its event back', async () => {
    await applyMealPlan(week(), { repos })
    const [ev] = await repos.events.list('h1')
    await repos.events.remove(ev.id)
    const res = await applyMealPlan(week(), { repos })
    expect(res).toMatchObject({ ok: true, summary: { events: { created: 1, unchanged: 2 } } })
    expect((await counts()).events).toBe(3)
  })

  it('finds the events of the applied meals even when the user moved them', async () => {
    await applyMealPlan(week(), { repos })
    const [ev] = await repos.events.list('h1')
    await repos.events.update(ev.id, { start_time: '2027-02-01T10:00:00', end_time: '2027-02-01T10:45:00' })
    const res = await applyMealPlan(week(), { repos })
    expect(res).toMatchObject({ ok: true, summary: { events: { created: 0, unchanged: 3 } } })
    expect((await counts()).events).toBe(3)
  })

  it('a replaced slot says what it replaced', async () => {
    const mine = await repos.meals.create({ household_id: 'h1', date: '2026-12-07', meal_type: 'dinner', title: 'Takeout' })
    const res = await applyMealPlan(plan([slot('2026-12-07', 'dinner', 'pasta')]), { repos, replace: true })
    expect(res).toMatchObject({
      ok: true,
      summary: { slots: [{ status: 'replaced', mealId: mine.id, title: 'Pasta', previousRecipeId: null, previousTitle: 'Takeout' }] },
    })
  })

  it('includeLocked also buys for locked slots', async () => {
    const p = plan([slot('2026-12-07', 'dinner', 'pasta', 'locked'), slot('2026-12-08', 'dinner', 'salad')])
    await applyMealPlan(p, { repos, groceries: { listId: 'groc' } })
    expect(await itemTexts()).toEqual(['1 head lettuce'])
    await applyMealPlan(p, { repos, groceries: { listId: 'groc', includeLocked: true } })
    expect(await itemTexts()).toEqual(['1 head lettuce', '2 cups flour', '3 eggs'])
    expect((await counts()).meals).toBe(1) // the locked meal itself is still not written
  })

  it('rejects a replace slot that is not a canonical date and a meal slot, and writes nothing', async () => {
    const p = plan([slot('2026-12-07', 'dinner', 'pasta')])
    for (const bad of [{ date: '2026-12-7', slot: 'dinner' }, { date: '2026-12-07', slot: 'supper' }]) {
      const res = await applyMealPlan(p, { repos, replace: [bad as never] })
      expect(res).toMatchObject({ ok: false, error: { code: 'invalid_plan' } })
    }
    expect((await counts()).meals).toBe(0)
  })
})

describe('typed errors write nothing', () => {
  it('a to-do list is not a shopping list', async () => {
    const before = await counts()
    const res = await applyMealPlan(week(), { repos, groceries: { listId: 'todo' } })
    expect(res).toMatchObject({ ok: false, error: { code: 'list_not_shopping', listType: 'todo' } })
    expect(await counts()).toEqual(before)
  })

  it('a missing list, and a list of another household, are list_missing', async () => {
    expect(await applyMealPlan(week(), { repos, groceries: { listId: 'nope' } })).toMatchObject({ ok: false, error: { code: 'list_missing' } })
    await db.exec(`PRAGMA foreign_keys = OFF; INSERT INTO lists (id, household_id, name) VALUES ('x', 'other', 'X')`)
    expect(await applyMealPlan(week(), { repos, groceries: { listId: 'x' } })).toMatchObject({ ok: false, error: { code: 'list_missing' } })
    expect((await counts()).meals).toBe(0)
  })

  it('a plan with two entries for one slot, or a bad date, is invalid_plan', async () => {
    expect(await applyMealPlan(plan([slot('2026-12-07', 'dinner', 'pasta'), slot('2026-12-07', 'dinner', 'stew')]), { repos })).toMatchObject({
      ok: false,
      error: { code: 'invalid_plan' },
    })
    expect(await applyMealPlan(plan([slot('2026-02-30', 'dinner', 'pasta')]), { repos })).toMatchObject({ ok: false, error: { code: 'invalid_plan' } })
    expect((await counts()).meals).toBe(0)
  })

  it('no household', async () => {
    await db.exec('DELETE FROM households')
    expect(await applyMealPlan(week(), { repos })).toMatchObject({ ok: false, error: { code: 'household_missing' } })
  })
})

describe('rollback', () => {
  it('a failure after meals and events were written leaves the database as it was', async () => {
    await repos.meals.create({ household_id: 'h1', date: '2026-12-10', meal_type: 'dinner', title: 'Existing' })
    await repos.listItems.create({ list_id: 'groc', text: 'milk' })
    const before = await counts()
    const snapshot = {
      meals: await db.all('SELECT * FROM meals ORDER BY id'),
      items: await db.all('SELECT * FROM list_items ORDER BY id'),
    }
    await db.exec(`CREATE TRIGGER boom BEFORE INSERT ON list_items WHEN new.text LIKE '%lettuce%'
      BEGIN SELECT RAISE(ABORT, 'injected failure'); END`)

    await expect(applyMealPlan(week(), { repos, groceries: { listId: 'groc' } })).rejects.toThrow(/injected failure/)

    expect(await counts()).toEqual(before)
    expect(await db.all('SELECT * FROM meals ORDER BY id')).toEqual(snapshot.meals)
    expect(await db.all('SELECT * FROM list_items ORDER BY id')).toEqual(snapshot.items)
    expect(await db.all('SELECT * FROM events')).toEqual([])

    // and it works once the fault is gone
    await db.exec('DROP TRIGGER boom')
    expect(await applyMealPlan(week(), { repos, groceries: { listId: 'groc' } })).toMatchObject({ ok: true })
  })

  it('a failure while writing events rolls back the meals', async () => {
    await db.exec(`CREATE TRIGGER boom BEFORE INSERT ON events WHEN new.title = 'Stew'
      BEGIN SELECT RAISE(ABORT, 'event failure'); END`)
    const before = await counts()
    await expect(applyMealPlan(week(), { repos })).rejects.toThrow(/event failure/)
    expect(await counts()).toEqual(before)
  })

  it('inside an outer transaction the failure rolls back to the savepoint only', async () => {
    await db.exec(`CREATE TRIGGER boom BEFORE INSERT ON list_items WHEN new.text LIKE '%lettuce%'
      BEGIN SELECT RAISE(ABORT, 'injected failure'); END`)
    await repos.tx(async (r) => {
      await r.meals.create({ household_id: 'h1', date: '2026-12-20', meal_type: 'dinner', title: 'Outer' })
      await expect(applyMealPlan(week(), { repos: r, groceries: { listId: 'groc' } })).rejects.toThrow(/injected failure/)
    })
    expect(await counts()).toMatchObject({ meals: 1, events: 0, items: 0 })
  })
})

describe('time zones', () => {
  const dinner = (date: string) => plan([slot(date, 'dinner', 'pasta'), slot(date, 'lunch', 'stew')])

  it.each([
    ['America/New_York', '2026-03-08'], // spring forward
    ['America/New_York', '2026-11-01'], // fall back
    ['Pacific/Auckland', '2026-09-27'], // spring forward
    ['Pacific/Auckland', '2027-04-04'], // fall back
  ])('%s on %s: events are the household wall clock and match mealCalendarEvent', async (tz, date) => {
    db.close()
    await setup(tz)
    await applyMealPlan(dinner(date), { repos })
    const events = await repos.events.list('h1')
    expect(events).toHaveLength(2)
    for (const e of events) {
      const meal = (await repos.meals.get(e.meal_id!))!
      const hh = (await repos.households.get())!
      const expected = mealCalendarEvent(meal, hh.settings as object, tz)
      expect({ title: e.title, start_time: e.start_time, end_time: e.end_time }).toEqual(expected)
    }
    expect(events.map((e) => e.start_time).sort()).toEqual([`${date}T12:00:00`, `${date}T18:00:00`])
  })

  it('a slot time inside the DST gap is resolved forward and the event does not end before it starts', async () => {
    await repos.households.patchSettings({ meal_plan: { meal_times: { dinner: '02:30' } } })
    await applyMealPlan(plan([slot('2026-03-08', 'dinner', 'pasta')]), { repos })
    const [e] = await repos.events.list('h1')
    expect(e.start_time).toBe('2026-03-08T03:30:00')
    expect(e.end_time! > e.start_time).toBe(true)
    expect({ title: e.title, start_time: e.start_time, end_time: e.end_time }).toEqual(
      mealCalendarEvent({ date: '2026-03-08', meal_type: 'dinner', title: 'Pasta' }, (await repos.households.get())!.settings as object, 'America/New_York')
    )
  })

  it('uses the household time zone, not the device one (same events in any TZ)', async () => {
    await applyMealPlan(plan([slot('2026-12-07', 'dinner', 'pasta')]), { repos })
    expect(await eventTimes()).toEqual(['Pasta 2026-12-07T18:00:00 2026-12-07T18:45:00'])
  })
})

describe('staples saved in the meal planning settings', () => {
  it('a staple that exists only in settings is never written to the list', async () => {
    await repos.households.patchSettings({ meal_plan: { staples: ['Flour'] } })
    expect(await repos.pantry.list('h1')).toEqual([])
    const res = await applyMealPlan(week(), { repos, groceries: { listId: 'groc' } })
    expect(res.ok).toBe(true)
    if (!res.ok) return
    const texts = await itemTexts()
    expect(texts.some((t) => /flour/i.test(t))).toBe(false)
    expect(res.summary.groceries!.skipped.filter((x) => x.reason === 'staple').map((x) => x.key)).toContain('flour')
    // Everything else still lands.
    expect(texts.some((t) => /egg/i.test(t))).toBe(true)
    expect(texts.some((t) => /beef/i.test(t))).toBe(true)
  })

  it('pantry staples still count, and both sources together skip both', async () => {
    await repos.households.patchSettings({ meal_plan: { staples: ['flour'] } })
    await repos.pantry.upsert({ household_id: 'h1', name: 'beef', is_staple: true })
    await applyMealPlan(week(), { repos, groceries: { listId: 'groc' } })
    const texts = await itemTexts()
    expect(texts.some((t) => /flour|beef/i.test(t))).toBe(false)
  })

  it('a household without meal_plan behaves as before (no settings staples)', async () => {
    await applyMealPlan(week(), { repos, groceries: { listId: 'groc' } })
    expect((await itemTexts()).some((t) => /flour/i.test(t))).toBe(true)
  })
})
