/**
 * Plan my week with the meal history and favorites (docs/specs/recipe-ideas.md, PR 1).
 */
import { describe, expect, it } from 'vitest'
import { createParseCache, type PlannerRecipe } from '@skylite/shared'
import type { MealHistory, RecipeHistory } from '../recipe-ideas/history'
import {
  historyMeals,
  initialOptions,
  initialState,
  planKey,
  planWeek,
  reviewReducer,
  slotKey,
  swapSlot,
  type ExistingMeal,
  type ReviewData,
  type ReviewState,
} from './review'

const START = '2026-12-07' // a Monday
const recipes = (n: number, favorite: readonly number[] = []): PlannerRecipe[] =>
  Array.from({ length: n }, (_, i) => ({ id: `r${i}`, title: `Recipe ${i}`, ingredients: [`1 cup thing${i}`], ...(favorite.includes(i) ? { favorite: true } : {}) }))

function data(list: PlannerRecipe[], history: MealHistory = new Map(), existing: Record<string, ExistingMeal> = {}): ReviewData {
  return { recipes: list, pantry: [], staples: [], existing: new Map(Object.entries(existing)), householdSize: 2, parseCache: createParseCache(), history }
}

const fresh = (): ReviewState => initialState(initialOptions(START))
const planned = (d: ReviewData, state = fresh()) => reviewReducer(state, { type: 'planned', plan: planWeek(state, d) })
const chosen = (d: ReviewData, state = fresh()) => planWeek(state, d).slots.map((s) => s.recipeId)
const used = (recipeId: string, lastDate: string | null, upcoming: string[] = []): [string, RecipeHistory] => [recipeId, { lastDate, count: 1, upcoming }]

describe('the history in Plan my week', () => {
  // Seven recipes made or planned from 30 November to 6 December, seven others: next week is the others.
  const lastWeek = new Map([
    ...[0, 1, 2, 3, 4, 5].map((i) => used(`r${i}`, `2026-12-0${i + 1}`)),
    used('r6', null, ['2026-12-06']),
  ])
  const twoWeeks = (history: MealHistory): ReviewData => ({ ...data(recipes(14), history), noRepeatDays: 14 })

  it('repeats nothing of the week before, past or still planned', () => {
    expect([...chosen(twoWeeks(lastWeek))].sort()).toEqual(['r10', 'r11', 'r12', 'r13', 'r7', 'r8', 'r9'])
  })

  it('counts meals planned after the week too', () => {
    const after = new Map([0, 1, 2, 3, 4, 5, 6].map((i) => used(`r${i}`, null, ['2026-12-14'])))
    expect([...chosen(twoWeeks(after))].sort()).toEqual(['r10', 'r11', 'r12', 'r13', 'r7', 'r8', 'r9'])
  })

  it('keeps to it when a meal is swapped', () => {
    const d = { ...data(recipes(16), lastWeek), noRepeatDays: 14 }
    const state = planned(d)
    const result = swapSlot(state, slotKey(START, 'dinner'), d)
    expect(Number(result.avoided?.slice(1))).toBeGreaterThanOrEqual(7)
    for (const s of result.plan.slots) expect(Number(s.recipeId?.slice(1))).toBeGreaterThanOrEqual(7)
  })

  it('does not count the meal that is being replaced on its day, and still counts its other days', () => {
    const key = slotKey('2026-12-09', 'dinner')
    const existing = { [key]: { id: 'm', recipeId: 'r0', title: 'Recipe 0' } }
    const d = data(recipes(3), new Map([used('r0', '2026-12-01', ['2026-12-09'])]), existing)
    expect(historyMeals(fresh(), d)).toEqual([
      { date: '2026-12-01', recipeId: 'r0' },
      { date: '2026-12-09', recipeId: 'r0' },
    ])
    expect(historyMeals(reviewReducer(fresh(), { type: 'toggleOpen', key }), d)).toEqual([{ date: '2026-12-01', recipeId: 'r0' }])
  })

  it('plans again when the history or the hearts change', () => {
    const base = planKey(fresh(), data(recipes(3)))
    expect(planKey(fresh(), data(recipes(3), new Map([used('r0', '2026-12-01')])))).not.toBe(base)
    expect(planKey(fresh(), data(recipes(3, [1])))).not.toBe(base)
  })
})

describe('a favorite in Plan my week', () => {
  // Thirty recipes that differ in nothing else, for seven dinners.
  it('is preferred', () => {
    for (const i of [3, 17, 29]) {
      const plan = planWeek(fresh(), data(recipes(30, [i])))
      expect(plan.slots[0].recipeId, `r${i}`).toBe(`r${i}`)
      expect(plan.slots[0].reasons.map((r) => r.text)).toContain('A favorite')
    }
  })

  it('still waits for the no-repeat window', () => {
    // Five days before the first planned day: inside the window, and not next to it.
    expect(chosen(data(recipes(30, [3]), new Map([used('r3', '2026-12-02')])))[0]).not.toBe('r3')
  })
})
