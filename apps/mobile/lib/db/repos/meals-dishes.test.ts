/**
 * Meal planner depth P2 (#306): the meals repository's dishes and members,
 * recipe link clearing, and event retitling, on real SQL (node:sqlite).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { runMigrations } from '../migrations'
import { openNodeDriver } from '../testing/node-driver'
import type { Repos } from './types'

vi.mock('react-native-get-random-values', () => ({}))
const { createRepos } = await import('./index')

let db: ReturnType<typeof openNodeDriver>
let repos: Repos

const log = (table: string) =>
  db.all<{ op: string; row_id: string }>('SELECT op, row_id FROM change_log WHERE table_name = ? ORDER BY seq', [table])
const rawMeal = (id: string) => db.get<Record<string, unknown>>('SELECT * FROM meals WHERE id = ?', [id])
const eventOf = (mealId: string) => db.get<{ id: string; title: string; member_id: string | null }>('SELECT * FROM events WHERE meal_id = ?', [mealId])
const eventMembers = async (eventId: string) =>
  (await db.all<{ member_id: string }>('SELECT member_id FROM event_members WHERE event_id = ? ORDER BY member_id', [eventId])).map((r) => r.member_id)

beforeEach(async () => {
  db = openNodeDriver()
  await runMigrations(db)
  await db.exec(`
    INSERT INTO households (id, name, settings) VALUES ('h1', 'Home', '{"meal_plan":{"categories":{"dinner":{"name":"Supper"}}}}');
    INSERT INTO members (id, household_id, name, role, color, sort_order) VALUES
      ('ann', 'h1', 'Ann', 'admin', '#f00', 0), ('bo', 'h1', 'Bo', 'child', '#0f0', 1);
  `)
  repos = createRepos(db)
})
afterEach(() => db.close())

const plan = (title = 'Tacos') => repos.meals.upsertSlot({ household_id: 'h1', date: '2027-01-05', meal_type: 'dinner', title })

describe('dishes', () => {
  it('adding a second dish keeps the first; reorder keeps every id; rename works', async () => {
    const m = await plan()
    const two = (await repos.meals.addDish(m.id, { title: '  Rice\n' }))!
    expect(two).toMatchObject({ title: 'Tacos', first_dish_id: null })
    expect(two.extra_dishes).toEqual([{ id: expect.any(String), title: 'Rice', recipe_id: null }])
    const riceId = two.extra_dishes[0].id
    expect(riceId).not.toBe(m.id)

    const three = (await repos.meals.addDish(m.id, { title: 'Beans', recipe_id: null }))!
    const beansId = three.extra_dishes[1].id
    const reordered = (await repos.meals.reorderDishes(m.id, [beansId, m.id, riceId]))!
    expect(reordered).toMatchObject({ title: 'Beans', first_dish_id: beansId })
    expect(reordered.extra_dishes.map((d) => [d.id, d.title])).toEqual([
      [m.id, 'Tacos'],
      [riceId, 'Rice'],
    ])
    const back = (await repos.meals.reorderDishes(m.id, [m.id, riceId, beansId]))!
    expect(back).toMatchObject({ title: 'Tacos', first_dish_id: null })

    const renamed = (await repos.meals.renameDish(m.id, riceId, 'Brown rice'))!
    expect(renamed.extra_dishes[0]).toEqual({ id: riceId, title: 'Brown rice', recipe_id: null })
    expect((await repos.meals.renameDish(m.id, m.id, 'Fish tacos'))!.title).toBe('Fish tacos')
    await expect(repos.meals.reorderDishes(m.id, [m.id, riceId])).rejects.toThrow(/try again/)
  })

  it('removing the first dish promotes the second with its id; removing the last removes the meal and its event', async () => {
    const m = await plan()
    const withRice = (await repos.meals.addDish(m.id, { title: 'Rice', recipe_id: null }))!
    const riceId = withRice.extra_dishes[0].id
    await repos.events.upsertForMeal(m.id)
    const promoted = (await repos.meals.removeDish(m.id, m.id))!
    expect(promoted).toMatchObject({ id: m.id, title: 'Rice', first_dish_id: riceId, extra_dishes: [] })
    expect(await repos.meals.removeDish(m.id, riceId)).toBeNull()
    expect(await rawMeal(m.id)).toBeNull()
    expect(await eventOf(m.id)).toBeNull()
  })

  it('limits are refused with a message and nothing is written', async () => {
    const m = await plan()
    await expect(repos.meals.addDish(m.id, { title: '   ' })).rejects.toThrow('A dish needs a name.')
    await expect(repos.meals.addDish(m.id, { title: 'x'.repeat(201) })).rejects.toThrow(/at most 200 characters/)
    for (let i = 2; i <= 8; i++) await repos.meals.addDish(m.id, { title: `Dish ${i}` })
    const before = await log('meals')
    await expect(repos.meals.addDish(m.id, { title: 'Ninth' })).rejects.toThrow(/at most 8 dishes/)
    expect(await log('meals')).toEqual(before)
    await expect(repos.meals.setMembers(m.id, Array.from({ length: 101 }, (_, i) => `m${i}`))).rejects.toThrow(/at most 100/)
    await expect(
      repos.meals.upsertSlot({ household_id: 'h1', date: '2027-01-06', meal_type: 'dinner', title: 'x', dishes: Array.from({ length: 9 }, () => ({ title: 'y' })) })
    ).rejects.toThrow(/at most 8 dishes/)
  })

  it('setDishes never deletes: an empty list is refused and the meal and its event stay', async () => {
    const m = await plan()
    await repos.events.upsertForMeal(m.id)
    await expect(repos.meals.setDishes(m.id, [])).rejects.toThrow('A meal needs at least one dish.')
    expect(await repos.meals.get(m.id)).not.toBeNull()
    expect(await eventOf(m.id)).not.toBeNull()
  })

  it('the repository makes dish ids: an id the meal does not have is replaced, one it has is kept', async () => {
    const m = await plan()
    const out = (await repos.meals.setDishes(m.id, [{ id: m.id, title: 'Tacos' }, { id: 'caller-made', title: 'Rice' }]))!
    expect(out.first_dish_id).toBeNull()
    expect(out.extra_dishes[0].id).not.toBe('caller-made')
    const created = await repos.meals.create({ household_id: 'h1', date: '2027-02-01', meal_type: 'lunch', title: 'x', dishes: [{ id: 'mine', title: 'Soup' }] })
    expect(created).toMatchObject({ title: 'Soup', first_dish_id: null })
  })

  it('upsertSlot checks a dish list first title like any typed dish, and keeps the plain title as given', async () => {
    await expect(
      repos.meals.upsertSlot({ household_id: 'h1', date: '2027-01-06', meal_type: 'dinner', title: 'x', dishes: [{ title: ' \n ' }] })
    ).rejects.toThrow('A dish needs a name.')
    const typed = await repos.meals.upsertSlot({ household_id: 'h1', date: '2027-01-06', meal_type: 'dinner', title: 'x', dishes: [{ title: ' Tacos\nrice ' }] })
    expect(typed.title).toBe('Tacos rice')
    const plain = await repos.meals.upsertSlot({ household_id: 'h1', date: '2027-01-07', meal_type: 'dinner', title: '  Plan my week title ' })
    expect(plain.title).toBe('  Plan my week title ')
  })

  it('a replace through upsertSlot clears extra dishes and first_dish_id and keeps members', async () => {
    const m = await plan()
    await repos.meals.addDish(m.id, { title: 'Rice' })
    await repos.meals.reorderDishes(m.id, [(await repos.meals.get(m.id))!.extra_dishes[0].id, m.id])
    await repos.meals.setMembers(m.id, ['ann'])
    const replaced = await repos.meals.upsertSlot({ household_id: 'h1', date: '2027-01-05', meal_type: 'dinner', title: 'Soup', recipe_id: null })
    expect(replaced).toMatchObject({ id: m.id, title: 'Soup', first_dish_id: null, extra_dishes: [], member_ids: ['ann'] })
    const withDishes = await repos.meals.upsertSlot({
      household_id: 'h1',
      date: '2027-01-05',
      meal_type: 'dinner',
      title: 'ignored',
      dishes: [{ title: 'Curry' }, { title: ' Naan ' }],
    })
    expect(withDishes).toMatchObject({ title: 'Curry', member_ids: ['ann'], extra_dishes: [{ title: 'Naan', recipe_id: null }] })
  })

  it('a legacy first title (blank, long, padded, newline, tab, U+0085) is normalised when a reorder moves it', async () => {
    const legacy = ['', '  ', `Lasagne ${'with ragù '.repeat(40)}`, '  Tacos  ', 'Tacos\nand rice', 'Rice\tbeans', 'Soup\u0085bread ']
    for (const [i, title] of legacy.entries()) {
      // Written as an older build or a restore would, with no check on meals.title.
      await db.run(`INSERT INTO meals (id, household_id, date, meal_type, title) VALUES (?, 'h1', ?, 'dinner', ?)`, [`old${i}`, `2026-01-0${i + 1}`, title])
      const added = (await repos.meals.addDish(`old${i}`, { title: 'Salad' }))!
      const moved = (await repos.meals.reorderDishes(`old${i}`, [added.extra_dishes[0].id, `old${i}`]))!
      const dish = moved.extra_dishes[0]
      expect(dish.id).toBe(`old${i}`)
      expect(dish.title.length).toBeGreaterThan(0)
      expect(dish.title.length).toBeLessThanOrEqual(200)
      expect(dish.title).toBe(dish.title.trim())
      // eslint-disable-next-line no-control-regex
      expect(dish.title).not.toMatch(/[\u0000-\u001f\u007f-\u009f]/)
      if (title.trim() === '') expect(dish.title).toBe('Supper')
    }
    // Every row still backs up: the validator would refuse it otherwise.
    const { validateRow, columnsOf } = await import('../row-validator')
    const cols = await columnsOf(db, 'meals')
    for (const row of await db.all<Record<string, unknown>>('SELECT * FROM meals')) expect(() => validateRow('meals', cols, row)).not.toThrow()
  })
})

describe('linked events', () => {
  it('retitles an existing linked event when the dish titles change, and never creates one', async () => {
    const m = await plan()
    await repos.meals.addDish(m.id, { title: 'Rice' })
    expect(await eventOf(m.id)).toBeNull()
    expect(await repos.events.retitleForMeal(m.id)).toBeNull()
    expect(await eventOf(m.id)).toBeNull()

    await repos.events.upsertForMeal(m.id)
    expect((await eventOf(m.id))!.title).toBe('Tacos, Rice')
    await repos.meals.addDish(m.id, { title: 'Beans' })
    expect((await eventOf(m.id))!.title).toBe('Tacos, Rice, Beans')
  })

  it('update leaves the event title to the replan; the dish operations retitle', async () => {
    const m = await plan()
    await repos.events.upsertForMeal(m.id)
    await repos.meals.update(m.id, { extra_dishes: [{ id: 'd2', title: 'Rice', recipe_id: null }] })
    expect((await eventOf(m.id))!.title).toBe('Tacos')
    await repos.meals.renameDish(m.id, 'd2', 'Brown rice')
    expect((await eventOf(m.id))!.title).toBe('Tacos, Brown rice')
  })

  it('an unchanged meal keeps a title edited on the calendar', async () => {
    const m = await plan()
    await repos.events.upsertForMeal(m.id)
    const ev = (await eventOf(m.id))!
    await repos.events.update(ev.id, { title: 'Taco Tuesday!' })
    await repos.meals.setDishes(m.id, [{ id: m.id, title: 'Tacos' }])
    await repos.meals.setMembers(m.id, ['ann'])
    expect((await eventOf(m.id))!.title).toBe('Taco Tuesday!')
    await repos.meals.renameDish(m.id, m.id, 'Fish tacos')
    expect((await eventOf(m.id))!.title).toBe('Fish tacos')
  })

  it("changing a meal's members updates its event's members in the same transaction, skipping ids with no member row", async () => {
    const m = await plan()
    await repos.events.upsertForMeal(m.id)
    const ev = (await eventOf(m.id))!
    const updated = (await repos.meals.setMembers(m.id, ['bo', 'not-here-yet', 'ann']))!
    expect(updated.member_ids).toEqual(['bo', 'not-here-yet', 'ann'])
    expect(await eventMembers(ev.id)).toEqual(['ann', 'bo'])
    expect((await eventOf(m.id))!.member_id).toBe('bo')
    const ops = await db.all<{ table_name: string }>('SELECT table_name FROM change_log ORDER BY seq')
    expect(ops.map((o) => o.table_name)).toContain('event_members')
    await repos.meals.update(m.id, { member_ids: [] })
    expect(await eventMembers(ev.id)).toEqual([])
    // A meal without an event just stores its members.
    const other = await repos.meals.upsertSlot({ household_id: 'h1', date: '2027-01-06', meal_type: 'lunch', title: 'Soup' })
    expect((await repos.meals.setMembers(other.id, ['ann']))!.member_ids).toEqual(['ann'])
  })

  it('a failed event member write rolls back the meal too', async () => {
    const m = await plan()
    await repos.events.upsertForMeal(m.id)
    await db.exec(`CREATE TRIGGER boom BEFORE INSERT ON event_members BEGIN SELECT RAISE(ABORT, 'boom'); END`)
    await expect(repos.meals.setMembers(m.id, ['ann'])).rejects.toThrow('boom')
    expect((await repos.meals.get(m.id))!.member_ids).toEqual([])
  })
})

describe('recipes.remove', () => {
  it('clears its links inside extra dishes of meals and series in one transaction', async () => {
    const r = await repos.recipes.create({ household_id: 'h1', title: 'Rice' })
    const keep = await repos.recipes.create({ household_id: 'h1', title: 'Beans' })
    const m = await plan()
    await repos.meals.addDish(m.id, { title: 'Rice', recipe_id: r.id })
    await repos.meals.addDish(m.id, { title: 'Beans', recipe_id: keep.id })
    const s = await repos.mealSeries.create({
      household_id: 'h1',
      meal_type: 'lunch',
      dishes: [{ title: 'Soup' }, { title: 'Rice', recipe_id: r.id }],
      recurrence: 'RRULE:FREQ=DAILY',
      start_date: '2027-01-05',
    })
    await db.run('DELETE FROM change_log')
    expect(await repos.recipes.remove(r.id)).toBe(true)
    expect((await repos.meals.get(m.id))!.extra_dishes.map((d) => d.recipe_id)).toEqual([null, keep.id])
    expect((await repos.mealSeries.get(s.id))!.extra_dishes.map((d) => d.recipe_id)).toEqual([null])
    expect((await db.all<{ table_name: string; op: string }>('SELECT table_name, op FROM change_log ORDER BY seq')).map((l) => `${l.table_name}:${l.op}`)).toEqual([
      'recipes:D',
      'meals:U',
      'meal_series:U',
    ])
  })

  it('rolls back the recipe delete when clearing a link fails', async () => {
    const r = await repos.recipes.create({ household_id: 'h1', title: 'Rice' })
    const m = await plan()
    await repos.meals.addDish(m.id, { title: 'Rice', recipe_id: r.id })
    await db.exec(`CREATE TRIGGER boom BEFORE UPDATE OF extra_dishes ON meals BEGIN SELECT RAISE(ABORT, 'boom'); END`)
    await expect(repos.recipes.remove(r.id)).rejects.toThrow('boom')
    expect(await repos.recipes.get(r.id)).not.toBeNull()
  })
})
