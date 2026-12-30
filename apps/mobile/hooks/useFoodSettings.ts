import { useMemo } from 'react'
import { foodSettings, type FoodSettings } from '../lib/recipe-ideas/suggestions'

// One object for every screen: the suggestions of Meals and of Today compare it by identity, so with two objects that say
// the same the second screen would calculate again.
let kept: { text: string; food: FoodSettings } | null = null

/** The food settings, the same object until one of them changes: the household is read again for many other reasons. */
export function useFoodSettings(settings: unknown): FoodSettings {
  return useMemo(() => {
    const food = foodSettings(settings)
    const text = JSON.stringify(food)
    if (kept?.text !== text) kept = { text, food }
    return kept.food
  }, [settings])
}
