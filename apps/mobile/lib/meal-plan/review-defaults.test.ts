import { describe, expect, it } from 'vitest'
import { createParseCache, type PlannerRecipe } from '@skylite/shared'
import {
  initialOptions,
  initialState,
  mergeExclusions,
  optionsFromSettings,
  planKey,
  planWeek,
  resolveTargetListId,
  reviewReducer,
  type ReviewData,
} from './review'
import { effectiveStaples, resolveMealPlanSettings } from './settings'

const START = '2026-12-07'
const recipe = (id: string, title: string, ingredients: string[], tags: string[] = []): PlannerRecipe => ({ id, title, ingredients, tags })
const RECIPES = [
  recipe('a', 'Alpha', ['1 cup rice']),
  recipe('b', 'Bravo', ['1 cup beans']),
  recipe('c', 'Charlie', ['1 peanut butter']),
  recipe('d', 'Delta', ['2 eggs'], ['dessert']),
  recipe('e', 'Echo', ['1 zucchini'], ['vegetarian']),
]
const data = (extra: Partial<ReviewData> = {}): ReviewData => ({
  recipes: RECIPES,
  pantry: [],
  staples: [],
  existing: new Map(),
  householdSize: 2,
  parseCache: createParseCache(),
  ...extra,
})

const LISTS = [
  { id: 'todo', list_type: 'todo', is_default: false },
  { id: 'shop1', list_type: 'shopping', is_default: true },
  { id: 'shop2', list_type: 'shopping', is_default: false },
]

describe('Plan my week defaults from settings', () => {
  it('household without meal_plan starts exactly like before', () => {
    const o = optionsFromSettings(START, resolveMealPlanSettings({}), [])
    expect(o).toEqual(initialOptions(START))
  })

  it('takes slots, diet, exclusions, tags and the calendar choice from the settings', () => {
    const s = resolveMealPlanSettings({
      meal_plan: {
        slots: ['lunch', 'dinner'],
        diet: ['vegetarian'],
        exclude_ingredients: ['peanut'],
        exclude_tags: ['dessert'],
        add_to_calendar: false,
        list_id: 'shop2',
      },
    })
    const o = optionsFromSettings(START, s, LISTS)
    expect(o).toMatchObject({
      startDate: START,
      slots: ['lunch', 'dinner'],
      diet: ['vegetarian'],
      excludeIngredients: ['peanut'],
      excludeTags: ['dessert'],
      calendar: false,
      groceries: true,
      listId: 'shop2',
      includeExisting: false,
      includePast: false,
    })
  })

  it('copies the settings arrays, so a session change cannot touch them', () => {
    const s = resolveMealPlanSettings({ meal_plan: { diet: ['vegan'] } })
    const o = optionsFromSettings(START, s)
    expect(o.diet).not.toBe(s.diet)
    expect(o.slots).not.toBe(s.slots)
  })

  it('falls back to the default shopping list when the saved list is gone or is not shopping', () => {
    expect(resolveTargetListId('gone', LISTS)).toBe('shop1')
    expect(resolveTargetListId('todo', LISTS)).toBe('shop1')
    expect(resolveTargetListId(null, LISTS)).toBe('shop1')
    expect(resolveTargetListId('shop2', LISTS)).toBe('shop2')
    expect(resolveTargetListId('shop2', [])).toBeNull()
    expect(resolveTargetListId(null, [LISTS[0]])).toBeNull()
  })

  it('opening the sheet applies the defaults and drops anything from an earlier visit', () => {
    const s = resolveMealPlanSettings({ meal_plan: { slots: ['breakfast'], diet: ['vegan'] } })
    let state = initialState(initialOptions(START))
    state = reviewReducer(state, { type: 'options', patch: { slots: ['snack'], diet: [], excludeIngredients: ['egg'] } })
    expect(state.options.slots).toEqual(['snack'])
    state = reviewReducer(state, { type: 'open', startDate: '2026-12-14', options: optionsFromSettings('2026-12-14', s, LISTS) })
    expect(state.options).toMatchObject({ startDate: '2026-12-14', slots: ['breakfast'], diet: ['vegan'], excludeIngredients: [] })
    expect(state.seed).toBe(1)
  })

  it('open without options still gives the old defaults', () => {
    expect(reviewReducer(initialState(initialOptions(START)), { type: 'open', startDate: START }).options).toEqual(initialOptions(START))
  })

  it('a session override replaces the default and the settings object is left alone', () => {
    const s = resolveMealPlanSettings({ meal_plan: { slots: ['dinner'], diet: ['vegetarian'] } })
    let state = initialState(optionsFromSettings(START, s))
    state = reviewReducer(state, { type: 'options', patch: { diet: [], slots: ['lunch', 'dinner'] } })
    expect(state.options.diet).toEqual([])
    expect(state.options.slots).toEqual(['lunch', 'dinner'])
    expect(s.diet).toEqual(['vegetarian'])
    expect(s.slots).toEqual(['dinner'])
  })

  it('the defaults reach the planner: diet, excluded ingredients and excluded tags filter recipes', () => {
    const veg = planWeek(initialState(optionsFromSettings(START, resolveMealPlanSettings({ meal_plan: { diet: ['vegetarian'] } }))), data())
    expect(new Set(veg.slots.map((x) => x.recipeId))).toEqual(new Set(['e']))
    const noPeanut = planWeek(initialState(optionsFromSettings(START, resolveMealPlanSettings({ meal_plan: { exclude_ingredients: ['peanut'] } }))), data())
    expect(noPeanut.slots.some((x) => x.recipeId === 'c')).toBe(false)
    const noDessert = planWeek(initialState(optionsFromSettings(START, resolveMealPlanSettings({ meal_plan: { exclude_tags: ['dessert'] } }))), data())
    expect(noDessert.slots.some((x) => x.recipeId === 'd')).toBe(false)
    expect(noDessert.excluded.map((x) => x.recipeId)).toContain('d')
  })

  it('the no-repeat window reaches the planner', () => {
    const state = initialState(initialOptions(START))
    const dinners = (noRepeatDays: number | undefined) =>
      planWeek(state, data({ noRepeatDays })).slots.map((x) => x.recipeId)
    // 5 recipes, 7 dinners: with a 7 day window the planner repeats (and warns); with a 1 day window or off it does not need to wait.
    const off = dinners(0)
    const week = dinners(7)
    expect(off).toHaveLength(7)
    expect(week).toHaveLength(7)
    expect(planWeek(state, data({ noRepeatDays: 7 })).warnings.map((w) => w.code)).toContain('repeat_relaxed')
    expect(planWeek(state, data({ noRepeatDays: 0 })).warnings.map((w) => w.code)).not.toContain('repeat_relaxed')
  })

  it('a changed setting re-plans: no-repeat days and excluded tags are in the plan key', () => {
    const state = initialState(initialOptions(START))
    expect(planKey(state, data({ noRepeatDays: 3 }))).not.toBe(planKey(state, data({ noRepeatDays: 4 })))
    const withTag = initialState({ ...initialOptions(START), excludeTags: ['dessert'] })
    expect(planKey(withTag, data())).not.toBe(planKey(state, data()))
  })

  it('changing the excluded tags resets per-slot decisions like diet does', () => {
    let state = initialState(initialOptions(START))
    state = { ...state, pinned: { 'x|dinner': true } }
    state = reviewReducer(state, { type: 'options', patch: { excludeTags: ['dessert'] } })
    expect(state.pinned).toEqual({})
  })

  it('staples: saved names and pantry staples both count, once', () => {
    const s = resolveMealPlanSettings({ meal_plan: { staples: ['Salt', 'olive oil'] } })
    expect(effectiveStaples(s.staples, ['olive oil', 'Flour'])).toEqual(['salt', 'olive oil', 'Flour'])
  })
})

describe('household exclusions are locked in Plan my week', () => {
  const household = resolveMealPlanSettings({ meal_plan: { exclude_ingredients: ['Peanut', 'tree nut'] } })
  const open = () => initialState(optionsFromSettings(START, household))

  it('mergeExclusions keeps every household entry and adds the session picks once', () => {
    expect(mergeExclusions(['peanut', 'tree nut'], [])).toEqual(['peanut', 'tree nut'])
    expect(mergeExclusions(['peanut'], ['egg', 'Peanut', ' EGG '])).toEqual(['peanut', 'egg'])
    expect(mergeExclusions([], ['soy', ''])).toEqual(['soy'])
    expect(mergeExclusions(['peanut'], ['egg'])).toEqual(['peanut', 'egg'])
  })

  it('the sheet starts with the household exclusions, locked', () => {
    const o = open().options
    expect(o.excludeIngredients).toEqual(['peanut', 'tree nut'])
    expect(o.lockedExclusions).toEqual(['peanut', 'tree nut'])
  })

  it('a session override cannot remove a household exclusion, whatever it sends', () => {
    for (const patch of [[], ['egg'], ['Peanut'], ['tree nut'], ['  PEANUT  ', 'soy']]) {
      const state = reviewReducer(open(), { type: 'options', patch: { excludeIngredients: patch } })
      const names = state.options.excludeIngredients.map((n) => n.trim().toLowerCase())
      expect(names).toContain('peanut')
      expect(names).toContain('tree nut')
    }
  })

  it('a patch cannot change lockedExclusions: only open sets it', () => {
    const state = reviewReducer(open(), { type: 'options', patch: { lockedExclusions: [], excludeIngredients: [] } })
    expect(state.options.lockedExclusions).toEqual(['peanut', 'tree nut'])
    expect(state.options.excludeIngredients).toEqual(['peanut', 'tree nut'])
    const only = reviewReducer(open(), { type: 'options', patch: { lockedExclusions: [] } })
    expect(only.options.lockedExclusions).toEqual(['peanut', 'tree nut'])
    expect(only.options.excludeIngredients).toEqual(['peanut', 'tree nut'])
  })

  it('a session can still add its own exclusions and take them off again', () => {
    let state = reviewReducer(open(), { type: 'options', patch: { excludeIngredients: mergeExclusions(['peanut', 'tree nut'], ['egg']) } })
    expect(state.options.excludeIngredients).toEqual(['peanut', 'tree nut', 'egg'])
    state = reviewReducer(state, { type: 'options', patch: { excludeIngredients: mergeExclusions(['peanut', 'tree nut'], []) } })
    expect(state.options.excludeIngredients).toEqual(['peanut', 'tree nut'])
  })

  it('the locked exclusions reach the planner even after a removal attempt', () => {
    const state = reviewReducer(open(), { type: 'options', patch: { excludeIngredients: [] } })
    const plan = planWeek(state, data())
    expect(plan.slots.some((x) => x.recipeId === 'c')).toBe(false)
  })

  it('opening the sheet again restores the household list after a session edit', () => {
    let state = reviewReducer(open(), { type: 'options', patch: { excludeIngredients: ['egg', 'peanut', 'tree nut'] } })
    state = reviewReducer(state, { type: 'open', startDate: START, options: optionsFromSettings(START, household) })
    expect(state.options.excludeIngredients).toEqual(['peanut', 'tree nut'])
  })

  it('a household with no exclusions is unchanged: the session picks freely', () => {
    const none = initialState(optionsFromSettings(START, resolveMealPlanSettings({})))
    const state = reviewReducer(none, { type: 'options', patch: { excludeIngredients: ['egg'] } })
    expect(state.options.excludeIngredients).toEqual(['egg'])
    expect(reviewReducer(state, { type: 'options', patch: { excludeIngredients: [] } }).options.excludeIngredients).toEqual([])
  })
})
