import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { subscribe } from './db/bus'
import { runMigrations } from './db/migrations'
import { openNodeDriver } from './db/testing/node-driver'
import { resolveMealPlanSettings, saveMealPlanSettings } from './meal-plan/settings'
import { DEFAULT_MEAL_PREFERENCES, MealPreferencesError, getMealPreferences, saveMealPreferences } from './meal-prefs'

// The backup and repo modules import expo-secure-store (native); only the Keychain calls are used.
vi.mock('expo-secure-store', () => ({
  deleteItemAsync: async () => undefined,
  getItemAsync: async () => null,
  setItemAsync: async () => undefined,
}))

const { createRepos } = await import('./db/repos/index')
const { exportJson, importBackup, validateBackup } = await import('./db/backup')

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

describe('meal preferences through the household repo (the settings round trip)', () => {
  it('an old household without meal_preferences reads as the defaults', async () => {
    const h = await repos.households.create({ name: 'Home', settings: { default_event_duration: 45 } })
    expect(getMealPreferences(h.settings)).toEqual(DEFAULT_MEAL_PREFERENCES)
  })

  it('saves, reads back, and keeps every other settings key (including meal_plan)', async () => {
    await repos.households.create({ name: 'Home', settings: { default_event_duration: 45 } })
    await saveMealPlanSettings(repos.households, { noRepeatDays: 12, staples: ['salt'] })
    const saved = await saveMealPreferences(repos.households, {
      dietaryRestrictions: ['gluten-free', 'vegetarian'],
      cuisines: ['Italian', 'Middle Eastern'],
      familySize: 5,
      budget: 'premium',
    })
    expect(saved).toEqual({ dietaryRestrictions: ['vegetarian', 'gluten-free'], cuisines: ['italian', 'middle-eastern'], familySize: 5, budget: 'premium' })

    const stored = await settingsOf()
    expect(stored.default_event_duration).toBe(45)
    expect(stored.meal_preferences).toEqual({
      dietary_restrictions: ['vegetarian', 'gluten-free'],
      cuisines: ['italian', 'middle-eastern'],
      family_size: 5,
      budget: 'premium',
    })
    expect(getMealPreferences(stored)).toEqual(saved)
    expect(resolveMealPlanSettings(stored)).toMatchObject({ noRepeatDays: 12, staples: ['salt'] })
  })

  it('saving one field leaves the others as stored, and the lists replace rather than merge', async () => {
    await repos.households.create({ name: 'Home' })
    await saveMealPreferences(repos.households, { dietaryRestrictions: ['vegan', 'keto'], cuisines: ['thai'], familySize: 4, budget: 'budget' })
    await saveMealPreferences(repos.households, { dietaryRestrictions: ['paleo'] })
    expect(getMealPreferences(await settingsOf())).toEqual({ dietaryRestrictions: ['paleo'], cuisines: ['thai'], familySize: 4, budget: 'budget' })
    await saveMealPreferences(repos.households, { cuisines: [] })
    expect(getMealPreferences(await settingsOf()).cuisines).toEqual([])
  })

  it('familySize null removes the stored key, so the member count applies again', async () => {
    await repos.households.create({ name: 'Home' })
    await saveMealPreferences(repos.households, { familySize: 8, budget: 'budget' })
    expect(((await settingsOf()).meal_preferences as Record<string, unknown>).family_size).toBe(8)
    await saveMealPreferences(repos.households, { familySize: null })
    const prefs = (await settingsOf()).meal_preferences as Record<string, unknown>
    expect('family_size' in prefs).toBe(false)
    expect(prefs.budget).toBe('budget')
    expect(getMealPreferences(await settingsOf()).familySize).toBeNull()
  })

  it('an invalid change throws and writes nothing', async () => {
    await repos.households.create({ name: 'Home' })
    await saveMealPreferences(repos.households, { budget: 'budget' })
    const before = JSON.stringify(await settingsOf())
    const logged = (await changeLog()).length
    await expect(saveMealPreferences(repos.households, { budget: 'premium', familySize: 40 })).rejects.toBeInstanceOf(MealPreferencesError)
    expect(JSON.stringify(await settingsOf())).toBe(before)
    expect((await changeLog()).length).toBe(logged)
  })

  it('a change is logged for sync and announced on the bus', async () => {
    await repos.households.create({ name: 'Home' })
    await flush()
    const logged = (await changeLog()).length
    emitted.length = 0
    await saveMealPreferences(repos.households, { cuisines: ['thai'] })
    await flush()
    expect((await changeLog()).length).toBe(logged + 1)
    expect(emitted).toContain('households')
  })

  it('malformed values already in the household (a restore, the web, an old build) read as defaults and do not break a later save', async () => {
    await repos.households.create({
      name: 'Home',
      settings: {
        meal_preferences: { dietary_restrictions: 'vegan', cuisines: [1, null, 'Thai'], family_size: 'lots', budget: 'lavish', extra: { deep: true } },
      },
    })
    expect(getMealPreferences(await settingsOf())).toEqual({ dietaryRestrictions: [], cuisines: ['thai'], familySize: null, budget: 'moderate' })
    await saveMealPreferences(repos.households, { dietaryRestrictions: ['halal'], budget: 'budget' })
    expect(getMealPreferences(await settingsOf())).toEqual({ dietaryRestrictions: ['halal'], cuisines: ['thai'], familySize: null, budget: 'budget' })
  })

  it('a meal_preferences that is not even an object is replaced by the first save', async () => {
    await repos.households.create({ name: 'Home', settings: { meal_preferences: 'broken' } })
    expect(getMealPreferences(await settingsOf())).toEqual(DEFAULT_MEAL_PREFERENCES)
    await saveMealPreferences(repos.households, { budget: 'premium' })
    expect(getMealPreferences(await settingsOf()).budget).toBe('premium')
  })

  it('survives a backup and a restore into another device', async () => {
    await repos.households.create({ name: 'Home', settings: { default_event_duration: 45 } })
    await saveMealPreferences(repos.households, { dietaryRestrictions: ['nut-free', 'dairy-free'], cuisines: ['japanese'], familySize: 3, budget: 'premium' })
    const before = getMealPreferences(await settingsOf())
    const text = JSON.stringify(await exportJson(db, { appVersion: '1.0.0' }))
    expect(text).toContain('meal_preferences')
    await validateBackup(db, JSON.parse(text))

    const other = openNodeDriver()
    try {
      await runMigrations(other)
      const otherRepos = createRepos(other)
      await otherRepos.households.create({ name: 'Elsewhere' })
      await saveMealPreferences(otherRepos.households, { dietaryRestrictions: ['keto'], familySize: 12 })
      await importBackup(other, text)
      const restored = (await otherRepos.households.get())!
      expect(getMealPreferences(restored.settings)).toEqual(before)
      expect((restored.settings as Record<string, unknown>).default_event_duration).toBe(45)
    } finally {
      other.close()
    }
  })

  it('a backup from before preferences existed restores to the defaults', async () => {
    await repos.households.create({ name: 'Home' })
    const text = JSON.stringify(await exportJson(db, { appVersion: '1.0.0' }))
    const other = openNodeDriver()
    try {
      await runMigrations(other)
      const otherRepos = createRepos(other)
      await otherRepos.households.create({ name: 'Elsewhere' })
      await saveMealPreferences(otherRepos.households, { budget: 'premium' })
      await importBackup(other, text)
      expect(getMealPreferences((await otherRepos.households.get())!.settings)).toEqual(DEFAULT_MEAL_PREFERENCES)
    } finally {
      other.close()
    }
  })
})
