/**
 * Meals for some members (meal planner depth P5, issue #309): the "For"
 * chips' rules, the sentences and labels, and, on a real migrated database,
 * the grid filter over saved meals, a meal whose members were all removed,
 * the linked event following the meal's members (existing members only), and
 * the assignment surviving backup and restore
 * (docs/specs/meal-planner-depth.md 5.4, 8, 10.1, 10.2 and 10.5).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { PLANNER_VERSION, type MealPlan, type PlannedSlot } from '@skylite/shared'
import { subscribe } from './db/bus'
import { runMigrations } from './db/migrations'
import { openNodeDriver } from './db/testing/node-driver'
import type { Repos } from './db/repos/types'
import { mealMatchesFilter } from './meal-dishes'
import {
  FOR_FOLLOWS_EVENT_NOTE,
  filteredOutCellLabel,
  forChipHint,
  forChipLabel,
  mealFilterChipHint,
  mealFilterSummary,
  mealForSentence,
  mealMembersOf,
  nextMealMembers,
} from './meal-members'
import { cellSentence } from './meal-sheet'

vi.mock('react-native-get-random-values', () => ({}))
vi.mock('expo-secure-store', () => ({
  deleteItemAsync: async () => undefined,
  getItemAsync: async () => null,
  setItemAsync: async () => undefined,
}))
const { createRepos } = await import('./db/repos/index')
const { exportBackup, importBackup } = await import('./db/backup')
const { applyMealPlan } = await import('./meal-plan/apply')

const ANN = { id: 'ann', name: 'Ann', color: 'c1' }
const BO = { id: 'bo', name: 'Bo', color: 'c2' }
const CY = { id: 'cy', name: 'Cy', color: 'c3' }
const GONE = { id: 'gone', name: 'Dee', color: 'c4', deleted_at: '2026-12-01T00:00:00.000Z' }
const MEMBERS = [ANN, BO, CY]

describe('the "For" chips', () => {
  it("are the meal's active members in the meal's order; none (or only removed or unknown ids) is everyone", () => {
    expect(mealMembersOf(['bo', 'ann'], MEMBERS).map((m) => m.name)).toEqual(['Bo', 'Ann'])
    expect(mealMembersOf([], MEMBERS)).toEqual([])
    expect(mealMembersOf(['gone', 'quarantined'], [...MEMBERS, GONE])).toEqual([])
    expect(mealMembersOf(['gone', 'cy'], [...MEMBERS, GONE]).map((m) => m.id)).toEqual(['cy'])
  })

  it('a member chip adds or removes that member, several at once', () => {
    expect(nextMealMembers([], 'bo', MEMBERS)).toEqual(['bo'])
    expect(nextMealMembers(['bo'], 'ann', MEMBERS)).toEqual(['bo', 'ann'])
    expect(nextMealMembers(['bo', 'ann'], 'bo', MEMBERS)).toEqual(['ann'])
  })

  it('taking the last member off, or "Everyone", leaves the meal for the whole family', () => {
    expect(nextMealMembers(['bo'], 'bo', MEMBERS)).toEqual([])
    expect(nextMealMembers(['bo', 'ann'], null, MEMBERS)).toEqual([])
  })

  it('"Everyone" on a meal already for everyone changes nothing, and neither does a chip for no active member', () => {
    expect(nextMealMembers([], null, MEMBERS)).toBeNull()
    expect(nextMealMembers(['gone'], null, [...MEMBERS, GONE])).toBeNull()
    expect(nextMealMembers(['ann'], 'gone', [...MEMBERS, GONE])).toBeNull()
    expect(nextMealMembers(['ann'], 'nobody', MEMBERS)).toBeNull()
  })

  it('keeps the ids the chips cannot show (a member in sync quarantine, a removed one) when a member is added or taken off', () => {
    // Spec 5.4: the id stays. Otherwise a tap on a device that has not received NewKid's record yet would take
    // the meal away from NewKid on every device (last write wins on the meal row).
    expect(nextMealMembers(['ann', 'newkid'], 'bo', MEMBERS)).toEqual(['ann', 'bo', 'newkid'])
    expect(nextMealMembers(['gone', 'ann', 'bo'], 'bo', [...MEMBERS, GONE])).toEqual(['ann', 'gone'])
    // A meal for only an unseen member reads as everyone; choosing someone keeps that id too.
    expect(nextMealMembers(['newkid'], 'ann', MEMBERS)).toEqual(['ann', 'newkid'])
  })

  it('"Everyone", or taking the last active member off, clears the unseen ids too', () => {
    expect(nextMealMembers(['ann', 'newkid'], 'ann', MEMBERS)).toEqual([])
    expect(nextMealMembers(['ann', 'newkid'], null, MEMBERS)).toEqual([])
  })

  it('are named and hinted so VoiceOver reads them sensibly', () => {
    expect(forChipLabel(null)).toBe('For everyone')
    expect(forChipLabel('Ann')).toBe('For Ann')
    expect(forChipHint(null, true, false)).toBe('This meal is for the whole family')
    expect(forChipHint(null, false, true)).toBe('Plans this meal for the whole family')
    expect(forChipHint('Ann', true, true)).toBe('Takes Ann off this meal')
    expect(forChipHint('Ann', false, false)).toBe('Plans this meal for Ann')
    expect(forChipHint('Ann', false, true)).toBe('Adds Ann to this meal')
    expect(FOR_FOLLOWS_EVENT_NOTE).toBe("This meal has a calendar event. Changing who it is for changes the event's people too.")
  })
})

describe('sentences and labels', () => {
  it("a cell's sentence names the members after the dishes and before the warnings (10.5)", () => {
    const dishes = [
      { title: 'Tacos', problem: null },
      { title: 'Satay sauce', problem: 'Possibly contains peanut' },
    ]
    expect(cellSentence('Dinner', 'Tuesday 23 December', dishes, ['Ann', 'Bo'])).toBe(
      'Dinner, Tuesday 23 December: Tacos and Satay sauce. For Ann and Bo. Warning: Satay sauce: Possibly contains peanut.'
    )
    expect(cellSentence('Dinner', 'Tuesday 23 December', dishes.slice(0, 1), [])).toBe('Dinner, Tuesday 23 December: Tacos.')
    expect(mealForSentence(['Ann', 'Bo', 'Cy'])).toBe('For Ann, Bo and Cy.')
    expect(mealForSentence([])).toBe('')
  })

  it('the filter reads what it shows, and a slot it leaves out says so', () => {
    expect(mealFilterSummary([])).toBe('Showing meals for everyone')
    expect(mealFilterSummary(['Ann', 'Bo'])).toBe('Showing meals for Ann and Bo')
    expect(mealFilterChipHint(false)).toBe('Tap to show only meals for this member and the whole family')
    expect(mealFilterChipHint(true)).toBe('Tap to stop filtering by this member')
    expect(filteredOutCellLabel('Supper', 'Tuesday 23 December')).toBe('Supper, Tuesday 23 December: planned for other members.')
  })
})

// ---------------------------------------------------------------------------
// On a real database
// ---------------------------------------------------------------------------

let db: ReturnType<typeof openNodeDriver>
let repos: Repos
const others: ReturnType<typeof openNodeDriver>[] = []

beforeEach(async () => {
  db = openNodeDriver()
  await runMigrations(db)
  await db.exec(`INSERT INTO households (id, name, timezone) VALUES ('h1', 'Home', 'America/New_York')`)
  await db.exec(
    `INSERT INTO members (id, household_id, name, color, sort_order) VALUES
       ('ann', 'h1', 'Ann', '#111111', 0), ('bo', 'h1', 'Bo', '#222222', 1), ('cy', 'h1', 'Cy', '#333333', 2)`
  )
  repos = createRepos(db)
})
afterEach(() => {
  db.close()
  for (const d of others.splice(0)) d.close()
})

const plan = (date: string, title: string) => repos.meals.upsertSlot({ household_id: 'h1', date, meal_type: 'dinner', title, recipe_id: null })
const active = async () => (await repos.members.list('h1')).map((m) => m.id)
const eventMembers = async (mealId: string) => (await repos.events.listForMeals([mealId]))[0]?.memberIds ?? null

/** The meals the grid shows under `selected` (the screen hides the rest: lib/meal-dishes.ts mealMatchesFilter). */
async function shown(selected: string[]): Promise<string[]> {
  const ids = await active()
  const meals = await repos.meals.listRange('h1', '2026-12-01', '2026-12-31')
  return meals.filter((m) => mealMatchesFilter(m.member_ids, selected, ids)).map((m) => m.title)
}

describe('meals for some members, saved', () => {
  it('a meal for some members shows only for them under the filter, and for everyone when no member is selected', async () => {
    const kids = await plan('2026-12-08', 'Fish fingers')
    await repos.meals.setMembers(kids.id, ['bo', 'cy'])
    await plan('2026-12-09', 'Soup')

    expect(await shown([])).toEqual(['Fish fingers', 'Soup'])
    expect(await shown(['bo'])).toEqual(['Fish fingers', 'Soup'])
    expect(await shown(['ann'])).toEqual(['Soup'])
    expect(await shown(['ann', 'cy'])).toEqual(['Fish fingers', 'Soup'])
  })

  it('a meal whose members have all been removed shows for everyone', async () => {
    const meal = await plan('2026-12-08', 'Fish fingers')
    await repos.meals.setMembers(meal.id, ['bo'])
    expect(await shown(['ann'])).toEqual([])
    await repos.members.softDelete('bo')
    // The id stays in the row (5.4); readers ignore members who are not active.
    expect((await repos.meals.get(meal.id))!.member_ids).toEqual(['bo'])
    expect(await shown(['ann'])).toEqual(['Fish fingers'])
    expect(mealMembersOf((await repos.meals.get(meal.id))!.member_ids, await repos.members.list('h1'))).toEqual([])
  })

  it("the linked event's members follow the meal's, existing members only", async () => {
    const meal = await plan('2026-12-08', 'Fish fingers')
    await repos.events.upsertForMeal(meal.id)
    expect(await eventMembers(meal.id)).toEqual([])

    await repos.meals.setMembers(meal.id, ['bo', 'cy'])
    expect(await eventMembers(meal.id)).toEqual(['bo', 'cy'])

    // A member id can arrive by sync while its member record waits in quarantine: the meal keeps it, the event cannot.
    await repos.meals.setMembers(meal.id, ['ann', 'waiting'])
    expect((await repos.meals.get(meal.id))!.member_ids).toEqual(['ann', 'waiting'])
    expect(await eventMembers(meal.id)).toEqual(['ann'])

    await repos.meals.setMembers(meal.id, [])
    expect(await eventMembers(meal.id)).toEqual([])
  })

  it("a linked event created for a meal that already has members (Plan my week's \"Add to calendar\") is for them, existing members only", async () => {
    const meal = await plan('2026-12-08', 'Fish fingers')
    await repos.meals.setMembers(meal.id, ['bo', 'waiting'])
    const created = await repos.events.upsertForMeal(meal.id)
    expect(created!.memberIds).toEqual(['bo'])
    expect(await eventMembers(meal.id)).toEqual(['bo'])
    // An existing event keeps members changed on the calendar until the meal's members change.
    await repos.events.setMembers(created!.id, ['ann'])
    await repos.events.upsertForMeal(meal.id)
    expect(await eventMembers(meal.id)).toEqual(['ann'])
  })

  it('a removed member is never copied to the linked event, on a change of members or on a new event', async () => {
    const meal = await plan('2026-12-08', 'Fish fingers')
    await repos.events.upsertForMeal(meal.id)
    await repos.members.softDelete('bo')
    await repos.meals.setMembers(meal.id, ['bo', 'cy'])
    expect(await eventMembers(meal.id)).toEqual(['cy'])

    const other = await plan('2026-12-09', 'Soup')
    await repos.meals.setMembers(other.id, ['bo'])
    const created = await repos.events.upsertForMeal(other.id)
    expect(created!.memberIds).toEqual([])
    expect(created!.member_id).toBeNull()
  })

  it("upsertForMeal emits event_members when it gives a new event the meal's members, and not otherwise", async () => {
    const seen: string[] = []
    const off = subscribe((t) => void seen.push(t))
    const flush = () => new Promise((r) => setTimeout(r, 0))
    try {
      const plain = await plan('2026-12-08', 'Soup')
      await flush()
      seen.length = 0
      await repos.events.upsertForMeal(plain.id)
      await flush()
      expect(seen).toContain('events')
      expect(seen).not.toContain('event_members')

      const kids = await plan('2026-12-09', 'Fish fingers')
      await repos.meals.setMembers(kids.id, ['bo'])
      await flush()
      seen.length = 0
      await repos.events.upsertForMeal(kids.id)
      await flush()
      expect(seen).toEqual(expect.arrayContaining(['events', 'event_members']))
    } finally {
      off()
    }
  })

  it('Plan my week with "Add to calendar" gives a replaced meal\'s new event the members the meal keeps', async () => {
    await repos.recipes.create({ id: 'stew', household_id: 'h1', title: 'Stew', ingredients: [] })
    const meal = await plan('2026-12-08', 'Fish fingers')
    await repos.meals.setMembers(meal.id, ['bo', 'waiting'])
    const slot: PlannedSlot = { date: '2026-12-08', slot: 'dinner', recipeId: 'stew', source: 'planned', reasons: [] }
    const mealPlan: MealPlan = { slots: [slot], shoppingList: [], warnings: [], excluded: [], seed: 's1', plannerVersion: PLANNER_VERSION }
    await applyMealPlan(mealPlan, { repos, replace: true })
    const after = await repos.meals.get(meal.id)
    expect(after!.title).toBe('Stew')
    expect(after!.member_ids).toEqual(['bo', 'waiting'])
    expect(await eventMembers(meal.id)).toEqual(['bo'])
  })

  it('a meal planned by hand still gets no event when its members change', async () => {
    const meal = await plan('2026-12-08', 'Fish fingers')
    await repos.meals.setMembers(meal.id, ['bo'])
    expect(await db.all('SELECT id FROM events')).toEqual([])
  })

  it('the assignment survives backup and restore', async () => {
    const kids = await plan('2026-12-08', 'Fish fingers')
    await repos.meals.setMembers(kids.id, ['bo', 'cy'])
    await repos.events.upsertForMeal(kids.id)
    await plan('2026-12-09', 'Soup')

    const { backup } = await exportBackup(db)
    const other = openNodeDriver()
    others.push(other)
    await runMigrations(other)
    await importBackup(other, JSON.stringify(backup))

    db.close()
    db = other
    others.splice(others.indexOf(other), 1)
    repos = createRepos(db)
    expect((await repos.meals.get(kids.id))!.member_ids).toEqual(['bo', 'cy'])
    expect(await eventMembers(kids.id)).toEqual(['bo', 'cy'])
    expect(await shown(['ann'])).toEqual(['Soup'])
    expect(await shown(['bo'])).toEqual(['Fish fingers', 'Soup'])
  })
})
