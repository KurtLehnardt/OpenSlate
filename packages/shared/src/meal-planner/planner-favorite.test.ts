import { describe, expect, it } from 'vitest'
import { NON_VARIETY_TAGS, planMeals } from './planner'
import type { PlanInput } from './types'

describe('the heart is not a variety signal', () => {
  const input = (tag: string): PlanInput => ({
    recipes: [
      { id: 'a', title: 'Apple', ingredients: ['1 apple'], tags: [tag] },
      { id: 'b', title: 'Bread', ingredients: ['1 loaf bread'], tags: [tag] },
    ],
    pantry: [],
    startDate: '2026-12-07',
    endDate: '2026-12-08',
    slots: ['dinner'],
    householdSize: 2,
    seed: 1,
  })

  it('two favorites on neighbouring days are no repeat, in any letter case', () => {
    expect(NON_VARIETY_TAGS.has('favorite')).toBe(true)
    for (const tag of ['Favorite', 'FAVORITE', 'italian']) {
      const second = planMeals(input(tag)).slots[1]
      expect(second.score?.tagRepeat, tag).toBe(tag === 'italian' ? -1 : 0)
    }
  })
})
