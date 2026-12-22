import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { subscribe } from '../db/bus'
import { runMigrations } from '../db/migrations'
import { openNodeDriver } from '../db/testing/node-driver'
import { mealSlotTime } from '../meal-event-time'
import { categoriesOf, defaultOverrides } from './categories'
import {
  DEFAULT_MEAL_PLAN_SETTINGS,
  MealPlanSettingsError,
  resolveMealPlanSettings,
  saveMealPlanSettings,
} from './settings'

// The backup and repo modules import expo-secure-store (native); only the Keychain calls are used.
vi.mock('expo-secure-store', () => ({
  deleteItemAsync: async () => undefined,
  getItemAsync: async () => null,
  setItemAsync: async () => undefined,
}))

const { createRepos } = await import('../db/repos/index')
const { exportJson, importBackup, validateBackup } = await import('../db/backup')

let db: ReturnType<typeof openNodeDriver>
let repos: ReturnType<typeof createRepos>
let emitted: string[]
let unsubscribe: () => void
const flush = () => new Promise<void>((r) => setTimeout(r, 0))

const settingsOf = async () => (await repos.households.get())!.settings as Record<string, unknown>
const changeLog = () => db.all<{ table_name: string; op: string }>("SELECT table_name, op FROM change_log WHERE table_name = 'households' ORDER BY seq")

beforeEach(async () => {
  db = openNodeDriver()
  await runMigrations(db)
  repos = createRepos(db)
  await flush()
  emitted = []
  unsubscribe = subscribe((t) => emitted.push(t))
})
afterEach(() => {
  unsubscribe()
  db.close()
})

describe('meal planning settings through the household repo', () => {
  it('an old household without meal_plan reads as the defaults', async () => {
    const h = await repos.households.create({ name: 'Home', settings: { default_event_duration: 45 } })
    expect(h.settings).toEqual({ default_event_duration: 45 })
    expect(resolveMealPlanSettings(h.settings)).toEqual(DEFAULT_MEAL_PLAN_SETTINGS)
  })

  it('saves, reads back, and keeps the other settings keys', async () => {
    await repos.households.create({ name: 'Home', settings: { default_event_duration: 45 } })
    const saved = await saveMealPlanSettings(repos.households, {
      slots: ['lunch', 'dinner'],
      mealTimes: { dinner: '19:30' },
      noRepeatDays: 10,
      diet: ['Vegetarian'],
      excludeIngredients: ['Peanut', 'Tree nut'],
      excludeTags: ['dessert'],
      staples: ['Salt', 'Olive oil'],
      addToCalendar: false,
      listId: 'list-1',
    })
    const expected = {
      slots: ['lunch', 'dinner'],
      mealTimes: { breakfast: '08:00', lunch: '12:00', dinner: '19:30', snack: '15:00' },
      noRepeatDays: 10,
      diet: ['vegetarian'],
      excludeIngredients: ['peanut', 'tree nut'],
      excludeTags: ['dessert'],
      staples: ['salt', 'olive oil'],
      addToCalendar: false,
      listId: 'list-1',
      categories: defaultOverrides(),
    }
    expect(saved).toEqual(expected)
    expect(resolveMealPlanSettings(await settingsOf())).toEqual(expected)
    expect((await settingsOf()).default_event_duration).toBe(45)
    // The stored shape is the documented one.
    expect((await settingsOf()).meal_plan).toEqual({
      slots: ['lunch', 'dinner'],
      meal_times: { dinner: '19:30' },
      no_repeat_days: 10,
      diet: ['vegetarian'],
      exclude_ingredients: ['peanut', 'tree nut'],
      exclude_tags: ['dessert'],
      staples: ['salt', 'olive oil'],
      add_to_calendar: false,
      list_id: 'list-1',
    })
  })

  it('a later save of one field leaves the others, and meal times merge slot by slot', async () => {
    await repos.households.create({ name: 'Home' })
    await saveMealPlanSettings(repos.households, { mealTimes: { dinner: '19:00' }, staples: ['salt'], noRepeatDays: 3 })
    await saveMealPlanSettings(repos.households, { mealTimes: { lunch: '11:30' } })
    await saveMealPlanSettings(repos.households, { staples: ['salt', 'pepper'] })
    const s = resolveMealPlanSettings(await settingsOf())
    expect(s.mealTimes).toEqual({ breakfast: '08:00', lunch: '11:30', dinner: '19:00', snack: '15:00' })
    expect(s.staples).toEqual(['salt', 'pepper'])
    expect(s.noRepeatDays).toBe(3)
  })

  it('replaces a list instead of merging it, and an empty list clears it', async () => {
    await repos.households.create({ name: 'Home' })
    await saveMealPlanSettings(repos.households, { excludeIngredients: ['egg', 'soy'] })
    await saveMealPlanSettings(repos.households, { excludeIngredients: ['egg'] })
    expect(resolveMealPlanSettings(await settingsOf()).excludeIngredients).toEqual(['egg'])
    await saveMealPlanSettings(repos.households, { excludeIngredients: [] })
    expect(resolveMealPlanSettings(await settingsOf()).excludeIngredients).toEqual([])
  })

  it('clearing the list choice removes the stored key (back to the default list)', async () => {
    await repos.households.create({ name: 'Home' })
    await saveMealPlanSettings(repos.households, { listId: 'list-1' })
    expect((await settingsOf()).meal_plan).toHaveProperty('list_id', 'list-1')
    await saveMealPlanSettings(repos.households, { listId: null })
    expect((await settingsOf()).meal_plan).not.toHaveProperty('list_id')
    expect(resolveMealPlanSettings(await settingsOf()).listId).toBeNull()
  })

  it('goes through the update path: one households change_log row and one bus emit per save', async () => {
    await repos.households.create({ name: 'Home' })
    await flush()
    emitted.length = 0
    const before = (await changeLog()).length
    await saveMealPlanSettings(repos.households, { noRepeatDays: 4 })
    await flush()
    expect(emitted).toEqual(['households'])
    const rows = await changeLog()
    expect(rows.slice(before)).toEqual([{ table_name: 'households', op: 'U' }])
  })

  it('an invalid change throws and writes nothing: no row change, no emit', async () => {
    await repos.households.create({ name: 'Home' })
    await saveMealPlanSettings(repos.households, { noRepeatDays: 4 })
    await flush()
    emitted.length = 0
    const before = JSON.stringify(await settingsOf())
    const logged = (await changeLog()).length
    for (const bad of [{ mealTimes: { dinner: '7pm' } }, { slots: ['brunch'] }, { noRepeatDays: 99 }, { unknown: true }]) {
      await expect(saveMealPlanSettings(repos.households, bad)).rejects.toBeInstanceOf(MealPlanSettingsError)
    }
    await flush()
    expect(JSON.stringify(await settingsOf())).toBe(before)
    expect((await changeLog()).length).toBe(logged)
    expect(emitted).toEqual([])
  })

  it('returns null with no household', async () => {
    expect(await saveMealPlanSettings(repos.households, { noRepeatDays: 4 })).toBeNull()
  })

  it('saved times are the ones calendar events read', async () => {
    await repos.households.create({ name: 'Home' })
    await saveMealPlanSettings(repos.households, { mealTimes: { snack: '16:20' } })
    const hh = (await repos.households.get())!
    expect(mealSlotTime(hh.settings, 'snack')).toBe('16:20')
    expect(mealSlotTime(hh.settings, 'dinner')).toBe('18:00')
  })
})

describe('backup and restore carry meal planning settings', () => {
  it('export, validate and import give back the same settings', async () => {
    await repos.households.create({ name: 'Home', settings: { default_event_duration: 45 } })
    await saveMealPlanSettings(repos.households, {
      slots: ['breakfast', 'dinner'],
      mealTimes: { breakfast: '07:15' },
      noRepeatDays: 0,
      diet: ['gluten-free'],
      excludeIngredients: ['peanut'],
      staples: ['salt'],
      addToCalendar: false,
      listId: 'list-9',
    })
    const before = resolveMealPlanSettings(await settingsOf())
    const text = JSON.stringify(await exportJson(db, { appVersion: '1.0.0' }))
    expect(text).toContain('exclude_ingredients')
    await validateBackup(db, JSON.parse(text))

    const other = openNodeDriver()
    try {
      await runMigrations(other)
      const otherRepos = createRepos(other)
      await otherRepos.households.create({ name: 'Elsewhere' })
      await saveMealPlanSettings(otherRepos.households, { staples: ['to be replaced'], noRepeatDays: 20 })
      await importBackup(other, text)
      const restored = (await otherRepos.households.get())!
      expect(resolveMealPlanSettings(restored.settings)).toEqual(before)
      expect((restored.settings as Record<string, unknown>).default_event_duration).toBe(45)
    } finally {
      other.close()
    }
  })

  it('a backup from before these settings existed restores to the defaults', async () => {
    await repos.households.create({ name: 'Home' })
    const text = JSON.stringify(await exportJson(db, { appVersion: '1.0.0' }))
    const other = openNodeDriver()
    try {
      await runMigrations(other)
      const otherRepos = createRepos(other)
      await otherRepos.households.create({ name: 'Elsewhere' })
      await saveMealPlanSettings(otherRepos.households, { noRepeatDays: 20 })
      await importBackup(other, text)
      expect(resolveMealPlanSettings((await otherRepos.households.get())!.settings)).toEqual(DEFAULT_MEAL_PLAN_SETTINGS)
    } finally {
      other.close()
    }
  })
})

describe('meal categories through the household repo (#307)', () => {
  it('a categories patch leaves the other meal_plan keys alone, and a later patch keeps earlier categories', async () => {
    await repos.households.create({ name: 'Home', settings: { default_event_duration: 45 } })
    await saveMealPlanSettings(repos.households, { staples: ['Salt'], mealTimes: { dinner: '19:30' } })
    await saveMealPlanSettings(repos.households, { categories: { snack: { name: ' Dessert ', color: 'basil' } } })
    await saveMealPlanSettings(repos.households, { categories: { breakfast: { hidden: true } } })
    const plan = (await settingsOf()).meal_plan as Record<string, unknown>
    expect(plan.staples).toEqual(['salt'])
    expect((plan.meal_times as Record<string, string>).dinner).toBe('19:30')
    expect(plan.categories).toEqual({ snack: { name: 'Dessert', color: 'basil' }, breakfast: { hidden: true } })
    expect((await settingsOf()).default_event_duration).toBe(45)
  })

  it('refuses a clashing name or hiding the last shown category against what is saved, writing nothing', async () => {
    await repos.households.create({ name: 'Home' })
    await saveMealPlanSettings(repos.households, { categories: { snack: { name: 'Dessert' } } })
    await expect(saveMealPlanSettings(repos.households, { categories: { lunch: { name: 'dessert' } } })).rejects.toBeInstanceOf(MealPlanSettingsError)
    await saveMealPlanSettings(repos.households, { categories: { breakfast: { hidden: true }, lunch: { hidden: true }, dinner: { hidden: true } } })
    await expect(saveMealPlanSettings(repos.households, { categories: { snack: { hidden: true } } })).rejects.toThrow(/stay shown/)
    expect(categoriesOf(await settingsOf()).map((c) => [c.key, c.name, c.hidden])).toEqual([
      ['breakfast', 'Breakfast', true],
      ['lunch', 'Lunch', true],
      ['dinner', 'Dinner', true],
      ['snack', 'Dessert', false],
    ])
  })

  it('an empty name and Reset remove the saved values', async () => {
    await repos.households.create({ name: 'Home' })
    await saveMealPlanSettings(repos.households, { categories: { snack: { name: 'Dessert', color: 'basil' }, dinner: { name: 'Supper' } } })
    await saveMealPlanSettings(repos.households, { categories: { dinner: { name: '  ' } } })
    expect(((await settingsOf()).meal_plan as Record<string, any>).categories.dinner).toEqual({})
    await saveMealPlanSettings(repos.households, { categories: { breakfast: { name: null, color: null }, snack: { name: null, color: null } } })
    expect(categoriesOf(await settingsOf()).map((c) => [c.name, c.color])).toEqual([
      ['Breakfast', 'saffron'],
      ['Lunch', 'basil'],
      ['Dinner', 'raspberry'],
      ['Snack', 'blueberry'],
    ])
  })

  it('the choice survives backup and restore', async () => {
    await repos.households.create({ name: 'Home' })
    await saveMealPlanSettings(repos.households, { categories: { snack: { name: 'Dessert', color: 'raspberry' }, breakfast: { hidden: true } }, staples: ['Salt'] })
    const text = JSON.stringify(await exportJson(db, { appVersion: '1.0.0' }))
    const other = openNodeDriver()
    try {
      await runMigrations(other)
      const otherRepos = createRepos(other)
      await otherRepos.households.create({ name: 'Elsewhere' })
      await importBackup(other, text)
      const restored = (await otherRepos.households.get())!.settings
      expect(categoriesOf(restored)).toEqual(categoriesOf(await settingsOf()))
      expect(categoriesOf(restored)[3]).toMatchObject({ name: 'Dessert', color: 'raspberry' })
      expect(categoriesOf(restored)[0].hidden).toBe(true)
    } finally {
      other.close()
    }
  })

  it('a meal event with a blank title is named after the category, and a later save follows a rename', async () => {
    const h = await repos.households.create({ name: 'Home' })
    await saveMealPlanSettings(repos.households, { categories: { snack: { name: 'Dessert' } } })
    const meal = await repos.meals.upsertSlot({ household_id: h.id, date: '2027-02-01', meal_type: 'snack', title: '  ', recipe_id: null })
    const event = await repos.events.upsertForMeal(meal.id)
    expect(event?.title).toBe('Dessert')
    await saveMealPlanSettings(repos.households, { categories: { snack: { name: 'Treat' } } })
    expect((await repos.events.upsertForMeal(meal.id))?.title).toBe('Treat')
  })
})
