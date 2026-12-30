/**
 * What the family has at home, as the recipe ideas read it (docs/specs/recipe-ideas.md, section 3.1).
 * The one place between the pantry rows and `suggestMeals`, so that every idea counts the same stock.
 * Expired items stay in: `suggestMeals` knows the day of the meal and ignores what is no longer good then.
 * Leftovers (the category `Leftovers`, leftovers.ts) are taken out here: they are never an ingredient, so the planner,
 * the recipe screen, the ideas, the shopping lists and what is sent to an AI service never see them.
 */
import { isCloseMatch, isSectionHeader, parseIngredientLine, type PlannerPantryItem } from '@skylite/shared'
import type { PantryItemRecord } from '../db/rows'
import { effectiveStaples } from '../meal-plan/settings'
import { chosenKey } from './chosen'
import { withoutLeftovers } from './leftovers'

export interface IdeaStock {
  /** Every pantry item but the leftovers, the staples too. */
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

/**
 * Which of the foods that somebody said they don't have are in these ingredient lines, by the same rule: "whole milk" is
 * milk, "almond milk" is not. The steps need no look: a food in a step that the list does not name is found by the check.
 */
export function missingInLines(missing: readonly string[], lines: readonly string[]): string[] {
  const names = lines.filter((line) => !isSectionHeader(line)).flatMap((line) => parseIngredientLine(line).item.split(/,|\/|\b(?:or|and)\b/i))
  return missing.filter((food) => {
    const onHand = stillOnHand([food])
    return names.some((name) => name.trim() !== '' && !onHand(name.trim()))
  })
}

/** `settingsStaples` is `resolveMealPlanSettings(household.settings).staples`, `onHand` is `stillOnHand`. */
export function ideaStock(
  items: readonly Pick<PantryItemRecord, 'name' | 'expires_on' | 'is_staple' | 'category'>[],
  settingsStaples: readonly string[],
  onHand: (name: string) => boolean = () => true
): IdeaStock {
  const there = withoutLeftovers(items).filter((p) => onHand(p.name))
  return {
    pantry: there.map((p) => ({ name: p.name, expiresOn: p.expires_on })),
    staples: effectiveStaples(settingsStaples, there.filter((p) => p.is_staple).map((p) => p.name)).filter(onHand),
  }
}
