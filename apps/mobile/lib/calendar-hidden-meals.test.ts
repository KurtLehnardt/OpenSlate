/**
 * Meal events of a hidden meal category leave the calendar (docs/specs/meal-planner-depth.md 10.4, PR #332 review
 * B3): events.listRange joins the linked meal's category, toCalendarEvent carries it, and withoutHiddenMealEvents
 * (what the Calendar screen applies to its local events) leaves those events out while hidden, and brings them back
 * when the category is shown again. Ordinary events and other categories are untouched.
 */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { runMigrations } from './db/migrations'
import { openNodeDriver } from './db/testing/node-driver'
import type { Repos } from './db/repos/types'
import { withoutHiddenMealEvents } from './calendar-filter'
import { categoriesOf } from './meal-plan/categories'

vi.mock('react-native-get-random-values', () => ({}))
vi.mock('expo-secure-store', () => ({
  deleteItemAsync: async () => undefined,
  getItemAsync: async () => null,
  setItemAsync: async () => undefined,
}))
// useEventsQuery's hook imports; only its toCalendarEvent is used.
vi.mock('react-native', () => ({ AppState: { addEventListener: () => ({ remove() {} }) } }))
vi.mock('../contexts/HouseholdContext', () => ({ useHousehold: () => ({}) }))
vi.mock('./db/client', () => ({ getDb: async () => ({}), getRepos: async () => ({}) }))
const { createRepos } = await import('./db/repos/index')
const { toCalendarEvent } = await import('../hooks/queries/useEventsQuery')

let db: ReturnType<typeof openNodeDriver>
let repos: Repos

beforeEach(async () => {
  db = openNodeDriver()
  await runMigrations(db)
  await db.exec(`INSERT INTO households (id, name, timezone, settings) VALUES ('h1', 'Home', 'UTC', '{}');`)
  repos = createRepos(db)
})
afterEach(() => db.close())

async function calendar(): Promise<string[]> {
  const settings = (await repos.households.get())!.settings
  const hidden = new Set(categoriesOf(settings).filter((c) => c.hidden).map((c) => c.key))
  const events = (await repos.events.listRange('h1', '2027-01-04T00:00:00', '2027-01-05T00:00:00')).map((e) => toCalendarEvent(e as never))
  return withoutHiddenMealEvents(events, hidden).map((e) => e.title).sort()
}

describe('the calendar hides the meal events of a hidden category', () => {
  it('joins the linked meal category, hides those events while the category is hidden, and shows them again', async () => {
    for (const [id, meal_type, title] of [['m1', 'snack', 'Fruit'], ['m2', 'dinner', 'Tacos']] as const) {
      await repos.meals.upsertSlot({ id, household_id: 'h1', date: '2027-01-04', meal_type, title } as never)
      await repos.events.upsertForMeal(id)
    }
    await repos.events.create({
      household_id: 'h1',
      title: 'Dentist',
      start_time: '2027-01-04T09:00:00',
      end_time: '2027-01-04T10:00:00',
      all_day: false,
    } as never)

    const views = await repos.events.listRange('h1', '2027-01-04T00:00:00', '2027-01-05T00:00:00')
    expect(views.map((v) => [v.title, v.mealType]).sort()).toEqual([['Dentist', null], ['Fruit', 'snack'], ['Tacos', 'dinner']])
    expect(await calendar()).toEqual(['Dentist', 'Fruit', 'Tacos'])

    await repos.households.patchSettings({ meal_plan: { categories: { snack: { hidden: true } } } })
    expect(await calendar()).toEqual(['Dentist', 'Tacos'])

    await repos.households.patchSettings({ meal_plan: { categories: { snack: { hidden: false } } } })
    expect(await calendar()).toEqual(['Dentist', 'Fruit', 'Tacos'])
  })
})

describe('the Calendar screen applies it', () => {
  // There is no renderer for the whole Calendar screen here, so this reads the source, as lib/external-calendar/a11y.test.ts does.
  const read = (...path: string[]) => readFileSync(join(import.meta.dirname, '..', ...path), 'utf8')
  const screen = read('app', '(tabs)', 'calendar', 'index.tsx')
  const src = read('hooks', 'useCalendarEvents.ts')

  it("to the month's events and to the split view's day pane, from the household's hidden categories", () => {
    // Both read through useCalendarEvents, which leaves them out.
    expect(screen).toMatch(/useCalendarEvents\(dateRange\)/)
    expect(screen).toMatch(/useCalendarEvents\(dayQuery,/)
    expect(src).toMatch(/withoutHiddenMealEvents\(localAll, hiddenMealTypes\)/)
    expect(src).toMatch(/categoriesOf\(household\?\.settings\)/)
  })
})
