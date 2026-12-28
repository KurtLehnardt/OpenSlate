/**
 * What the family has at home, as the recipe ideas read it (docs/specs/recipe-ideas.md, section 3.1).
 * The one place between the pantry rows and `suggestMeals`, so that every idea counts the same stock.
 * Expired items stay in: `suggestMeals` knows the day of the meal and ignores what is no longer good then.
 */
import { isCloseMatch, type PlannerPantryItem } from '@skylite/shared'
import type { PantryItemRecord } from '../db/rows'
import { effectiveStaples } from '../meal-plan/settings'
import { chosenKey } from './chosen'

export interface IdeaStock {
  /** Every pantry item, the staples too. */
  pantry: PlannerPantryItem[]
  /** Always on hand: the names in the meal settings, then the pantry items marked as staples, each once. */
  staples: string[]
}

/** Parts of a food, which are gone with it: without chicken there are no chicken thighs. */
const PARTS = new Set(['thigh', 'breast', 'wing', 'leg', 'drumstick', 'tender', 'fillet', 'chop', 'loin', 'tenderloin', 'steak', 'rib', 'mince', 'clove', 'floret', 'leaf'])

/** Whether `name` is a kind or a part of `food`. "Egg noodles" are close to "eggs" in a recipe, and still no eggs. */
function isKindOf(food: string, name: string): boolean {
  if (!isCloseMatch(food, name)) return false
  const words = chosenKey(name).split(' ')
  while (words.length > 1 && PARTS.has(words[words.length - 1])) words.pop()
  return chosenKey(food).split(' ').pop() === words.pop()
}

/**
 * Which stored names still count as on hand when somebody said "we have no milk" (section 5.3): not "Milk" and not
 * "Whole milk", but "Almond milk". What is chosen counts again. It is for one search: nothing is written, and it
 * can only take things away from the stock. The food settings, and so the allergies, never see it.
 */
export function stillOnHand(missing: readonly string[], chosen: readonly string[] = []): (name: string) => boolean {
  if (missing.length === 0) return () => true
  const gone = new Set(missing.map(chosenKey))
  const picked = new Set(chosen.map(chosenKey))
  return (name) => {
    const key = chosenKey(name)
    return picked.has(key) || !(gone.has(key) || missing.some((m) => isKindOf(m, name)))
  }
}

/** `settingsStaples` is `resolveMealPlanSettings(household.settings).staples`, `onHand` is `stillOnHand`. */
export function ideaStock(
  items: readonly Pick<PantryItemRecord, 'name' | 'expires_on' | 'is_staple'>[],
  settingsStaples: readonly string[],
  onHand: (name: string) => boolean = () => true
): IdeaStock {
  const there = items.filter((p) => onHand(p.name))
  return {
    pantry: there.map((p) => ({ name: p.name, expiresOn: p.expires_on })),
    staples: effectiveStaples(settingsStaples, there.filter((p) => p.is_staple).map((p) => p.name)).filter(onHand),
  }
}
