/**
 * Meal planner depth P2 (#306): the meal_series repository on real SQL
 * (node:sqlite) — the rows each change of docs/specs/meal-planner-depth.md
 * 5.3 writes, its limits, and the change log other devices receive.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { runMigrations } from '../migrations'
import { openNodeDriver } from '../testing/node-driver'
import { MAX_SKIP_DATES } from '../row-validator'
import { repeatSeriesId, splitSeriesId } from '../../meal-series'
import { addDays } from '../../task-schedule'
import type { Repos } from './types'

vi.mock('react-native-get-random-values', () => ({}))
const { createRepos } = await import('./index')

let db: ReturnType<typeof openNodeDriver>
let repos: Repos

const ops = async () =>
  (await db.all<{ table_name: string; row_id: string; op: string }>('SELECT table_name, row_id, op FROM change_log ORDER BY seq')).map(
    (r) => `${r.table_name}:${r.op}:${r.row_id}`
  )
const clearLog = () => db.run('DELETE FROM change_log')
const seriesIds = async () => (await db.all<{ id: string }>('SELECT id FROM meal_series ORDER BY id')).map((r) => r.id)
const eventOf = (mealId: string) => db.get<{ id: string; title: string }>('SELECT * FROM events WHERE meal_id = ?', [mealId])
/** Day -> the series ids showing in the dinner slot. */
async function days(from: string, to: string): Promise<Record<string, string[]>> {
  const out: Record<string, string[]> = {}
  for (const o of await repos.mealSeries.occurrences('h1', from, to)) (out[o.date] ??= []).push(o.series.id)
  return out
}

async function setSettings(settings: unknown) {
  await db.run('UPDATE households SET settings = ? WHERE id = ?', [JSON.stringify(settings), 'h1'])
}

beforeEach(async () => {
  db = openNodeDriver()
  await runMigrations(db)
  await db.exec(`
    INSERT INTO households (id, name, settings) VALUES ('h1', 'Home', '{"meal_plan":{"add_to_calendar":false}}');
    INSERT INTO members (id, household_id, name, role, color, sort_order) VALUES
      ('ann', 'h1', 'Ann', 'admin', '#f00', 0), ('bo', 'h1', 'Bo', 'child', '#0f0', 1);
  `)
  repos = createRepos(db)
})
afterEach(() => db.close())

/** A daily taco series from Tuesday 2027-01-05. */
const tacos = (over: Partial<Parameters<Repos['mealSeries']['create']>[0]> = {}) =>
  repos.mealSeries.create({
    household_id: 'h1',
    meal_type: 'dinner',
    dishes: [{ title: 'Tacos' }, { title: 'Rice' }],
    member_ids: ['ann'],
    recurrence: 'RRULE:FREQ=DAILY',
    start_date: '2027-01-05',
    ...over,
  })

describe('create and update', () => {
  it('creates a root with repository dish ids and refuses rules outside the subset', async () => {
    const s = await tacos()
    expect(s).toMatchObject({ title: 'Tacos', first_dish_id: null, split_from: null, skip_dates: [], member_ids: ['ann'] })
    expect(s.extra_dishes).toEqual([{ id: expect.any(String), title: 'Rice', recipe_id: null }])
    await expect(tacos({ recurrence: 'RRULE:FREQ=WEEKLY;BYDAY=WE' })).rejects.toThrow(/weekday of its first day/)
    await expect(tacos({ recurrence: 'RRULE:FREQ=MONTHLY' })).rejects.toThrow(/does not support/)
    await expect(tacos({ dishes: Array.from({ length: 9 }, (_, i) => ({ title: `D${i}` })) })).rejects.toThrow(/at most 8 dishes/)
    await expect(tacos({ end_date: '2027-01-01' })).rejects.toThrow(/end before it starts/)
    expect(await seriesIds()).toEqual([s.id])
  })

  it('create never overwrites an existing series', async () => {
    const s = await tacos({ id: 'root' })
    await repos.mealSeries.skipDay(s.id, '2027-01-07')
    await expect(tacos({ id: 'root', meal_type: 'lunch', dishes: [{ title: 'Other' }] })).rejects.toThrow()
    expect(await repos.mealSeries.get('root')).toMatchObject({ meal_type: 'dinner', title: 'Tacos', skip_dates: ['2027-01-07'] })
  })

  it('updates in place and refuses a rule without the start weekday', async () => {
    const s = await tacos()
    expect(await repos.mealSeries.update(s.id, { recurrence: 'RRULE:FREQ=WEEKLY;BYDAY=TU,FR' })).toMatchObject({ recurrence: 'RRULE:FREQ=WEEKLY;BYDAY=TU,FR' })
    await expect(repos.mealSeries.update(s.id, { recurrence: 'RRULE:FREQ=WEEKLY;BYDAY=FR' })).rejects.toThrow()
    expect(await repos.mealSeries.update('nope', { end_date: null })).toBeNull()
  })
})

describe('a stopped member stays stopped', () => {
  it("refuses editFrom on an emptied member's day (the round-1 critic's probe)", async () => {
    const s = await tacos({ id: 'root' })
    const m = await repos.mealSeries.editFrom(s.id, '2027-01-10', { dishes: [{ title: 'B' }] })
    await repos.mealSeries.stopFrom(s.id, '2027-01-08')
    await clearLog()
    await expect(repos.mealSeries.editFrom('root', '2027-01-10', { end_date: null })).rejects.toThrow(/does not repeat on that day/)
    await expect(repos.mealSeries.editFrom(m.id, '2027-01-10', { dishes: [{ title: 'C' }] })).rejects.toThrow(/does not repeat on that day/)
    await expect(repos.mealSeries.editDay(m.id, '2027-01-10', [{ title: 'C' }])).rejects.toThrow(/does not repeat on that day/)
    expect(await ops()).toEqual([])
    expect(Object.keys(await days('2027-01-05', '2027-01-15')).sort().at(-1)).toBe('2027-01-07')
  })

  it('refuses giving an emptied member days again through update', async () => {
    const s = await tacos()
    const m = await repos.mealSeries.editFrom(s.id, '2027-01-10', {})
    await repos.mealSeries.stopFrom(s.id, '2027-01-08')
    await expect(repos.mealSeries.update(m.id, { end_date: null })).rejects.toThrow(/was stopped/)
    await expect(repos.mealSeries.update(m.id, { end_date: '2027-02-01' })).rejects.toThrow(/was stopped/)
    expect(await repos.mealSeries.get(m.id)).toMatchObject({ end_date: '2027-01-10', skip_dates: ['2027-01-10'] })
  })

  it('refuses a change from any skipped day', async () => {
    const s = await tacos()
    await repos.mealSeries.skipDay(s.id, '2027-01-07')
    await expect(repos.mealSeries.editFrom(s.id, '2027-01-07', {})).rejects.toThrow(/does not repeat on that day/)
    await expect(repos.mealSeries.editDay(s.id, '2027-01-07', [{ title: 'X' }])).rejects.toThrow(/does not repeat on that day/)
  })
})

describe('this and future days (split)', () => {
  it('writes exactly one row; the old series ends the day before', async () => {
    const s = await tacos()
    await clearLog()
    const m = await repos.mealSeries.editFrom(s.id, '2027-01-10', { dishes: [{ title: 'Burritos' }] })
    expect(m).toMatchObject({ id: splitSeriesId(s.id, '2027-01-10'), split_from: s.id, start_date: '2027-01-10', member_ids: ['ann'] })
    expect(await ops()).toEqual([`meal_series:I:${m.id}`])
    const d = await days('2027-01-08', '2027-01-11')
    expect(d).toEqual({ '2027-01-08': [s.id], '2027-01-09': [s.id], '2027-01-10': [m.id], '2027-01-11': [m.id] })
  })

  it('keeps dish ids that are copied, the first included', async () => {
    const s = await tacos()
    const m = await repos.mealSeries.editFrom(s.id, '2027-01-10', { member_ids: ['bo'] })
    expect(m).toMatchObject({ first_dish_id: s.id, extra_dishes: s.extra_dishes, member_ids: ['bo'] })
  })

  it('two splits on the same day, from different members of one lineage, are one row', async () => {
    const s = await tacos()
    const m10 = await repos.mealSeries.editFrom(s.id, '2027-01-10', { dishes: [{ title: 'A' }] })
    const a = await repos.mealSeries.editFrom(m10.id, '2027-01-20', { dishes: [{ title: 'B' }] })
    // A second device's version of the same split, applied from the root: same id, rewritten, no primary-key failure.
    const b = await repos.mealSeries.editFrom(s.id, '2027-01-20', { dishes: [{ title: 'C' }] })
    expect(b.id).toBe(a.id)
    expect(b.title).toBe('C')
    expect(await seriesIds()).toHaveLength(3)
  })

  it('on the series first day rewrites it in place', async () => {
    const s = await tacos()
    const same = await repos.mealSeries.editFrom(s.id, '2027-01-05', { dishes: [{ id: s.id, title: 'Tacos' }] })
    expect(same.id).toBe(s.id)
    expect(same.extra_dishes).toEqual([])
    await expect(repos.mealSeries.editFrom(s.id, '2027-01-01', {})).rejects.toThrow(/not started/)
  })
})

describe('stop', () => {
  it('split at D, then stop the new member at D: nothing shows from D on, and the member is emptied, not deleted', async () => {
    const s = await tacos()
    const m = await repos.mealSeries.editFrom(s.id, '2027-01-10', { dishes: [{ title: 'Burritos' }] })
    await clearLog()
    await repos.mealSeries.stopFrom(m.id, '2027-01-10')
    expect(await repos.mealSeries.get(m.id)).toMatchObject({ end_date: '2027-01-10', skip_dates: ['2027-01-10'] })
    expect(await ops()).toEqual([`meal_series:U:${m.id}`])
    const d = await days('2027-01-05', '2027-03-01')
    expect(Object.keys(d).sort().at(-1)).toBe('2027-01-09')
  })

  it('a stop between two members ends the covering one and empties the later one', async () => {
    const s = await tacos()
    const m = await repos.mealSeries.editFrom(s.id, '2027-01-20', { dishes: [{ title: 'Burritos' }] })
    await repos.mealSeries.stopFrom(s.id, '2027-01-12')
    expect(await repos.mealSeries.get(s.id)).toMatchObject({ end_date: '2027-01-11' })
    expect(await repos.mealSeries.get(m.id)).toMatchObject({ end_date: '2027-01-20', skip_dates: ['2027-01-20'] })
    expect(Object.keys(await days('2027-01-01', '2027-03-01')).sort().at(-1)).toBe('2027-01-11')
  })

  it('deletes a series alone in its lineage stopped on its first day', async () => {
    const s = await tacos()
    await repos.mealSeries.stopFrom(s.id, '2027-01-05')
    expect(await seriesIds()).toEqual([])
  })
})

describe('skip', () => {
  it('skips a day on the covering member', async () => {
    const s = await tacos()
    const m = await repos.mealSeries.editFrom(s.id, '2027-01-10', {})
    await repos.mealSeries.skipDay(s.id, '2027-01-12')
    expect((await repos.mealSeries.get(m.id))!.skip_dates).toEqual(['2027-01-12'])
    expect((await repos.mealSeries.get(s.id))!.skip_dates).toEqual([])
    await expect(repos.mealSeries.skipDay(s.id, '2027-01-04')).rejects.toThrow(/not started/)
  })

  it('at the cap starts a new member instead of refusing', async () => {
    const s = await tacos()
    const skips = Array.from({ length: MAX_SKIP_DATES }, (_, i) => addDays('2027-01-06', i * 2))
    await db.run('UPDATE meal_series SET skip_dates = ? WHERE id = ?', [JSON.stringify(skips), s.id])
    const day = addDays(skips[100], 1)
    await clearLog()
    await repos.mealSeries.skipDay(s.id, day)
    const member = await repos.mealSeries.get(splitSeriesId(s.id, day))
    expect(member).toMatchObject({ split_from: s.id, start_date: day, title: 'Tacos', member_ids: ['ann'] })
    expect(member!.skip_dates).toEqual([day, ...skips.filter((x) => x > day)])
    expect(await ops()).toEqual([`meal_series:I:${member!.id}`])
    expect((await days(day, day))[day]).toBeUndefined()
  })
})

describe('this day only', () => {
  it('creates a meal with the series members and first dish id, and skips the day', async () => {
    const s = await tacos()
    const meal = await repos.mealSeries.editDay(s.id, '2027-01-07', [
      { id: s.id, title: 'Tacos' },
      { title: 'Guacamole' },
    ])
    expect(meal).toMatchObject({ date: '2027-01-07', meal_type: 'dinner', title: 'Tacos', first_dish_id: s.id, member_ids: ['ann'] })
    expect(meal.extra_dishes.map((d) => d.title)).toEqual(['Guacamole'])
    expect((await repos.mealSeries.get(s.id))!.skip_dates).toEqual(['2027-01-07'])
    // "Add to calendar" is off: no event.
    expect(await eventOf(meal.id)).toBeNull()
  })

  it('into an existing meal keeps its members and replaces a dish id it already uses', async () => {
    const s = await tacos()
    const existing = await repos.meals.upsertSlot({ household_id: 'h1', date: '2027-01-07', meal_type: 'dinner', title: 'Soup' })
    await repos.meals.setMembers(existing.id, ['bo'])
    const meal = await repos.mealSeries.editDay(s.id, '2027-01-07', [{ id: existing.id, title: 'Tacos' }])
    expect(meal.id).toBe(existing.id)
    expect(meal.member_ids).toEqual(['bo'])
    expect(meal.title).toBe('Soup')
    expect(meal.extra_dishes).toHaveLength(1)
    expect(meal.extra_dishes[0].id).not.toBe(existing.id)
    expect(meal.extra_dishes[0].title).toBe('Tacos')
  })

  it('is refused before any write when the day would pass 8 dishes', async () => {
    const s = await tacos()
    const existing = await repos.meals.upsertSlot({
      household_id: 'h1',
      date: '2027-01-12',
      meal_type: 'dinner',
      title: 'One',
      dishes: Array.from({ length: 7 }, (_, i) => ({ title: `Dish ${i + 1}` })),
    })
    await clearLog()
    await expect(repos.mealSeries.editDay(s.id, '2027-01-12', [{ title: 'A' }, { title: 'B' }])).rejects.toThrow(
      "Tuesday's dinner already has 7 dishes. Remove one first."
    )
    expect(await ops()).toEqual([])
    expect((await repos.mealSeries.get(s.id))!.skip_dates).toEqual([])
    expect((await repos.meals.get(existing.id))!.extra_dishes).toHaveLength(6)
  })

  it('creates the linked event only when the day was on the calendar', async () => {
    const s = await tacos()
    await setSettings({ meal_plan: { add_to_calendar: true, categories: { dinner: { hidden: true } } } })
    const hidden = await repos.mealSeries.editDay(s.id, '2027-01-08', [{ title: 'Tacos' }])
    expect(await eventOf(hidden.id)).toBeNull()
    await setSettings({ meal_plan: { add_to_calendar: true } })
    const shown = await repos.mealSeries.editDay(s.id, '2027-01-09', [{ id: s.id, title: 'Tacos' }, { title: 'Salsa' }])
    const ev = await eventOf(shown.id)
    expect(ev).toMatchObject({ title: 'Tacos, Salsa' })
    expect((await db.all<{ member_id: string }>('SELECT member_id FROM event_members WHERE event_id = ?', [ev!.id])).map((r) => r.member_id)).toEqual(['ann'])
  })
})

describe('make a meal repeat', () => {
  it('keeps the meal and its event, skips its day and keeps the first dish id', async () => {
    const m = await repos.meals.upsertSlot({ household_id: 'h1', date: '2027-01-05', meal_type: 'dinner', title: 'Tacos' })
    await repos.meals.addDish(m.id, { title: 'Rice' })
    await repos.events.upsertForMeal(m.id)
    const event = await eventOf(m.id)
    const { created, series } = await repos.mealSeries.makeRepeat(m.id, 'RRULE:FREQ=WEEKLY;BYDAY=FR')
    expect(created).toBe(true)
    expect(series).toMatchObject({
      id: repeatSeriesId(m.id),
      first_dish_id: m.id,
      start_date: '2027-01-05',
      skip_dates: ['2027-01-05'],
      recurrence: 'RRULE:FREQ=WEEKLY;BYDAY=TU,FR',
      end_date: null,
    })
    expect(series!.extra_dishes).toEqual((await repos.meals.get(m.id))!.extra_dishes)
    expect(await repos.meals.get(m.id)).not.toBeNull()
    expect(await eventOf(m.id)).toEqual(event)
    expect(Object.keys(await days('2027-01-05', '2027-01-12'))).toEqual(['2027-01-08', '2027-01-12'])
  })

  it('making the same meal repeat twice edits the one series instead of failing', async () => {
    const m = await repos.meals.upsertSlot({ household_id: 'h1', date: '2027-01-05', meal_type: 'dinner', title: 'Tacos' })
    const first = await repos.mealSeries.makeRepeat(m.id, 'RRULE:FREQ=WEEKLY;BYDAY=TU')
    await clearLog()
    const second = await repos.mealSeries.makeRepeat(m.id, 'RRULE:FREQ=DAILY')
    expect(second).toEqual({ created: false, series: first.series })
    expect(await ops()).toEqual([])
  })

  it('again after a stop rewrites the series and deletes its old members', async () => {
    const m = await repos.meals.upsertSlot({ household_id: 'h1', date: '2027-01-05', meal_type: 'dinner', title: 'Tacos' })
    const { series } = await repos.mealSeries.makeRepeat(m.id, 'RRULE:FREQ=WEEKLY;BYDAY=TU')
    const later = await repos.mealSeries.editFrom(series!.id, '2027-01-19', { dishes: [{ title: 'Burritos' }] })
    await repos.mealSeries.stopFrom(series!.id, '2027-01-12')
    expect(await days('2027-01-06', '2027-03-01')).toEqual({})
    await clearLog()
    const again = await repos.mealSeries.makeRepeat(m.id, 'RRULE:FREQ=WEEKLY;BYDAY=TU')
    expect(again.created).toBe(true)
    expect(again.series).toMatchObject({ id: series!.id, end_date: null, skip_dates: ['2027-01-05'], title: 'Tacos' })
    expect(await seriesIds()).toEqual([series!.id])
    expect((await ops()).sort()).toEqual([`meal_series:D:${later.id}`, `meal_series:U:${series!.id}`].sort())
    expect(Object.keys(await days('2027-01-06', '2027-01-26'))).toEqual(['2027-01-12', '2027-01-19', '2027-01-26'])
  })
})

describe('every write passes the row validator', () => {
  it('rows the repository writes restore and sync', async () => {
    const s = await tacos()
    const m = await repos.mealSeries.editFrom(s.id, '2027-01-10', { dishes: [{ title: 'Burritos' }, { title: 'Beans' }] })
    await repos.mealSeries.skipDay(m.id, '2027-01-11')
    await repos.mealSeries.editDay(m.id, '2027-01-12', [{ title: 'Tacos' }])
    await repos.mealSeries.stopFrom(s.id, '2027-01-20')
    const { validateRow, columnsOf } = await import('../row-validator')
    for (const table of ['meals', 'meal_series']) {
      const cols = await columnsOf(db, table)
      for (const row of await db.all<Record<string, unknown>>(`SELECT * FROM ${table}`)) expect(() => validateRow(table, cols, row)).not.toThrow()
    }
  })
})
