import { useMemo, useRef } from 'react'
import { foodSettings, type FoodSettings } from '../lib/recipe-ideas/suggestions'

/** The food settings, the same object until one of them changes: the household is read again for many other reasons. */
export function useFoodSettings(settings: unknown): FoodSettings {
  const kept = useRef<{ text: string; food: FoodSettings } | null>(null)
  return useMemo(() => {
    const food = foodSettings(settings)
    const text = JSON.stringify(food)
    if (kept.current?.text !== text) kept.current = { text, food }
    return kept.current!.food
  }, [settings])
}
