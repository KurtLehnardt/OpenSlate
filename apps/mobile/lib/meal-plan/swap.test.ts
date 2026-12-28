/**
 * "Swap" in Plan my week (docs/specs/recipe-ideas.md 5.1): the other ideas for a day and
 * "Choose a recipe". The week of these tests starts on Monday 7 December 2026.
 */
import { describe, expect, it } from 'vitest'
import { createParseCache, createSuggestCache, suggestMeals, type PlannerRecipe } from '@skylite/shared'
import type { MealHistory, RecipeHistory } from '../recipe-ideas/history'
import { initialOptions, initialState, planWeek, reviewReducer, slotKey, type ExistingMeal, type ReviewData, type ReviewState } from './review'
import { canChoose, choicesOf, chooserInput, noIdeasText, otherIdeasInput, swapIdeas, swapTarget, weekDishes, weekdayName } from './swap'

const START = '2026-12-07'
const TODAY = '2026-12-06'
const key = (date: string, slot = 'dinner') => slotKey(date, slot)
const THU = key('2026-12-10')
const recipe = (id: string, ingredients: string[] = [`1 cup thing${id}`], tags: string[] = []): PlannerRecipe => ({ id, title: id, ingredients, tags })
const many = (n: number) => Array.from({ length: n }, (_, i) => recipe(`r${String(i).padStart(2, '0')}`))
const used = (id: string, lastDate: string | null, upcoming: string[] = []): [string, RecipeHistory] => [id, { lastDate, count: 1, upcoming }]

function data(recipes: PlannerRecipe[], extra: Partial<ReviewData> = {}, existing: Record<string, ExistingMeal> = {}): ReviewData {
  return {
    recipes,
    pantry: [],
    staples: [],
    existing: new Map(Object.entries(existing)),
    householdSize: 2,
    parseCache: createParseCache(),
    ideaCache: { list: createSuggestCache(), row: createSuggestCache() },
    history: new Map() as MealHistory,
    today: TODAY,
    ...extra,
  }
}

const planned = (d: ReviewData, state: ReviewState = initialState(initialOptions(START))) => reviewReducer(state, { type: 'planned', plan: planWeek(state, d) })
const ideasFor = (s: ReviewState, d: ReviewData, k = THU, minute = 600) => {
  const input = otherIdeasInput(s, k, d, minute)!
  return { input, result: suggestMeals(input) }
}
const offered = (s: ReviewState, d: ReviewData, k = THU) => ideasFor(s, d, k).result.ideas.map((i) => i.recipeId)
const choosable = (s: ReviewState, d: ReviewData, k = THU) => choicesOf(suggestMeals(chooserInput(s, k, d)!)).recipes.map((r) => r.recipeId)
const inPlan = (s: ReviewState) => s.plan!.slots.map((x) => x.recipeId!)

describe('the other ideas for a day', () => {
  it('are three recipes for that day that are not in the week', () => {
    const d = data(many(20))
    const s = planned(d)
    const ids = offered(s, d)
    expect(ids).toHaveLength(3)
    for (const id of ids) expect(inPlan(s)).not.toContain(id)
    expect(ideasFor(s, d).input).toMatchObject({ date: '2026-12-10', today: TODAY, slot: 'dinner' })
    expect(weekdayName('2026-12-10')).toBe('Thursday')
  })

  it('never bring back a dish of the week, not even when there are too few recipes', () => {
    const d = data(many(8))
    const s = planned(d)
    const rest = many(8).map((r) => r.id).filter((id) => !inPlan(s).includes(id))
    expect(rest).toHaveLength(1)
    expect(offered(s, d)).toEqual(rest)
    expect(choosable(s, d)).toEqual(rest)
  })

  it('leaves out the dishes of meals that stay, side dishes, other meals of the week and typed names', () => {
    const existing = {
      [key('2026-12-08')]: { id: 'm', recipeId: 'r00', title: 'r00, r01', linkedRecipeIds: ['r00', 'r01'] },
      [key('2026-12-09', 'lunch')]: { id: 'l', recipeId: 'r02', title: 'r02' },
    }
    // r03 was typed on Monday: only the history knows.
    const d = data(many(20), { history: new Map([used('r03', null, ['2026-12-07'])]) }, existing)
    const s = planned(d)
    for (const id of ['r00', 'r01', 'r02', 'r03']) {
      expect(weekDishes(s, THU, d).has(id), id).toBe(true)
      expect(choosable(s, d), id).not.toContain(id)
    }
  })

  it('does not offer the meal that the slot replaces', () => {
    const existing = { [THU]: { id: 'm', recipeId: 'r00', title: 'r00' } }
    const d = data(many(4), {}, existing)
    const s = planned(d, reviewReducer(initialState(initialOptions(START)), { type: 'toggleOpen', key: THU }))
    expect(swapTarget(s, THU)).not.toBeNull()
    expect(offered(s, d)).not.toContain('r00')
    expect(choosable(s, d)).not.toContain('r00')
  })

  it('never relaxes an allergy, a diet or a food to leave out', () => {
    const bad = [recipe('nuts', ['1 cup peanuts']), recipe('meat', ['1 lb beef']), recipe('mush', ['1 cup mushrooms']), recipe('tagged', ['1 cup rice'], ['spicy'])]
    const good = many(8)
    const state = initialState({ ...initialOptions(START), excludeIngredients: ['mushroom'], excludeTags: ['spicy'] })
    const d = data([...bad, ...good], { dietaryRestrictions: ['nut-free', 'vegetarian'] })
    const s = planned(d, state)
    for (const { id } of bad) {
      expect(inPlan(s)).not.toContain(id)
      expect(offered(s, d)).not.toContain(id)
      expect(choosable(s, d)).not.toContain(id)
      expect(canChoose(s, THU, id, d)).toBe(false)
    }
    expect(choicesOf(suggestMeals(chooserInput(s, THU, d)!)).leftOut).toBe(4)
  })

  it('leaves out the dish of the meal that the slot replaces, also when the plan has it nowhere', () => {
    const existing = { [THU]: { id: 'm', recipeId: 'r00', title: 'r00' } }
    const opened = reviewReducer(initialState(initialOptions(START)), { type: 'toggleOpen', key: THU })
    // Made yesterday, so the planner does not choose it either.
    const d = data(many(20), { history: new Map([used('r00', '2026-12-05', ['2026-12-10'])]) }, existing)
    const s = planned(d, opened)
    expect(inPlan(s)).not.toContain('r00')
    expect(weekDishes(s, THU, d).has('r00')).toBe(true)
    expect(choosable(s, d)).not.toContain('r00')
    // It is no neighbour of the new dish: the meal goes away.
    expect(otherIdeasInput(s, THU, d, 600)!.history!.get('r00')!.upcoming).toEqual([])
  })

  it('lists by name what was made lately, but does not suggest it', () => {
    const d = data(many(14), { history: new Map([used('r13', '2026-12-05')]) })
    const s = planned(d)
    expect(inPlan(s)).not.toContain('r13')
    expect(offered(s, d)).not.toContain('r13')
    expect(choosable(s, d)).toContain('r13')
  })

  it('leaves out what was put aside, which can still be chosen by name', () => {
    const plain = data(many(12))
    const s = planned(plain)
    const [first, second] = offered(s, plain)
    const d = { ...plain, putAside: [first] }
    expect(offered(s, d)).not.toContain(first)
    expect(offered(s, d)).toContain(second)
    expect(choosable(s, d)).toContain(first)
    expect(canChoose(s, THU, first, d)).toBe(true)

    const all = { ...plain, putAside: many(12).map((r) => r.id) }
    expect(offered(s, all)).toEqual([])
    expect(noIdeasText(ideasFor(s, all).result, 'Thu 10 dinner')).toBe('The other recipes that fit Thu 10 dinner are put aside. You can still choose one.')
    const soon = { ...all, putAside: all.putAside.slice(0, -1), history: new Map([used(all.putAside.at(-1)!, null, ['2026-12-15'])]) }
    if (!inPlan(s).includes(all.putAside.at(-1)!)) {
      expect(noIdeasText(ideasFor(s, soon).result, 'x')).toBe('The other recipes that fit x are planned for another day already or put aside. You can still choose one.')
    }
  })

  it('does not call a dish that was put aside fitting when the food settings leave it out', () => {
    const d = { ...data([...many(7), recipe('satay', ['1 cup peanut butter'])], { dietaryRestrictions: ['nut-free'] }), putAside: ['satay'] }
    expect(noIdeasText(ideasFor(planned(d), d).result, 'Thu 10 dinner')).toBe('No other recipe fits Thu 10 dinner.')
  })

  it('says of an idea when the food rules had no ingredients to look at', () => {
    const d = data(many(20), { dietaryRestrictions: ['nut-free'], ingredientsKnown: () => false })
    const s = planned(d)
    const { input, result } = ideasFor(s, d)
    expect(swapIdeas(result, input, s, d)[0]).toMatchObject({ notKnown: 'Ingredients not known.', label: expect.stringMatching(/Ingredients not known\.$/) })
    expect(swapIdeas(result, input, s, { ...d, ingredientsKnown: () => true })[0].notKnown).toBeNull()
    expect(swapIdeas(result, input, s, { ...d, dietaryRestrictions: [] })[0].notKnown).toBeNull()
  })

  it('says that nothing fits only when the list by name is empty too', () => {
    const none = data(many(7))
    const full = planned(none)
    expect(noIdeasText(ideasFor(full, none).result, 'Thu 10 dinner')).toBe('No other recipe fits Thu 10 dinner.')
    expect(choosable(full, none)).toEqual([])

    const soon = data(many(8), { history: new Map([used('r07', null, ['2026-12-15'])]) })
    const s = planned(soon)
    expect(offered(s, soon)).toEqual([])
    expect(choosable(s, soon)).toEqual(['r07'])
    expect(noIdeasText(ideasFor(s, soon).result, 'Thu 10 dinner')).toBe('The other recipes that fit Thu 10 dinner are planned for another day already. You can still choose one.')
    expect(noIdeasText({ ...ideasFor(s, soon).result, error: 'broken' }, 'x')).toBe('Could not look for other ideas.')
  })

  it('looks past the week, so that a dish planned soon after is not offered', () => {
    const later = data(many(11), { history: new Map([used('r10', null, ['2026-12-15'])]) })
    const s = planned(later)
    expect(offered(s, later)).not.toContain('r10')
  })

  it('counts a dish like a neighbouring dinner of the plan as less', () => {
    const d = data(many(20))
    const s = planned(d)
    const wednesday = s.plan!.slots[2].recipeId!
    const input = otherIdeasInput(s, THU, d, 600)!
    expect(input.history!.get(wednesday)!.upcoming).toEqual(['2026-12-09'])
    expect(input.history!.get(s.plan!.slots[3].recipeId!)).toBeUndefined()
  })

  it('shows the reasons, and nothing about the past without a history', () => {
    const d = data(many(20))
    const s = planned(d)
    const { input, result } = ideasFor(s, d)
    expect(swapIdeas(result, input, s, d)[0]).toMatchObject({ reason: 'Not planned in the last year.' })
    expect(swapIdeas(result, input, s, { ...d, history: undefined })[0].reason).toBe('')
  })

  it('counts the time of day for tonight', () => {
    const d = data([...many(1), recipe('slow', ['1 cup thing'], ['Slow cooker'])], { today: START })
    const s = planned(d)
    const k = key(START)
    expect(otherIdeasInput(s, k, d, 15 * 60)).toMatchObject({ date: START, today: START, minuteOfDay: 900 })
  })

  it('works for a past day of the week, without the pantry', () => {
    const d = data(many(20), { today: '2026-12-09', pantry: [{ name: 'thingr00' }] })
    const s = planned(d, initialState({ ...initialOptions(START), includePast: true }))
    const input = otherIdeasInput(s, key('2026-12-07'), d, 600)!
    expect(input).toMatchObject({ date: '2026-12-07', today: '2026-12-07', pantry: [], staples: [] })
    const result = suggestMeals(input)
    expect(result.ideas).toHaveLength(3)
    expect(swapIdeas(result, input, s, d).map((i) => i.reason)).toEqual(['', '', ''])
  })

  it('offers a recipe that the engine cannot read, without a word about the stock', () => {
    const pantry = ['a', 'b', 'c', 'd', 'e'].map((name) => ({ name }))
    const d = data([recipe('odd', ['2 cups'])], { pantry })
    const s = reviewReducer(initialState(initialOptions(START)), {
      type: 'planned',
      plan: { slots: [{ date: '2026-12-10', slot: 'dinner', recipeId: 'gone', source: 'planned', reasons: [] }], shoppingList: [], warnings: [], excluded: [], seed: 1, plannerVersion: 3 },
    })
    const { input, result } = ideasFor(s, d)
    expect(result.ideas[0]).toMatchObject({ recipeId: 'odd', unreadable: 1 })
    expect(swapIdeas(result, input, s, d)[0].reason).toBe('Not planned in the last year.')
  })
})

describe('a choice', () => {
  it('is refused for a dish of the week, a deleted recipe and a locked row', () => {
    const d = data(many(20))
    const s = planned(d)
    const [free] = offered(s, d)
    expect(canChoose(s, THU, free, d)).toBe(true)
    expect(canChoose(s, THU, inPlan(s)[0], d)).toBe(false)
    expect(canChoose(s, THU, 'gone', d)).toBe(false)
    const locked = reviewReducer(s, { type: 'toggleLock', key: THU })
    expect(swapTarget(locked, THU)).toBeNull()
    expect(canChoose(locked, THU, free, d)).toBe(false)
  })
})
