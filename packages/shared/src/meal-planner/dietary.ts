import { scanDiet } from '../recipe-import/diet'
import { normalizeTag } from './analyze'

/**
 * Household dietary restrictions (meal preferences, issue #173) as HARD filters
 * for the planner. The list matches the web app's Meal Preferences.
 *
 * How each one is enforced (never suggest a recipe that breaks it):
 *   vegetarian, vegan   `scanDiet` over the title and ingredient lines (meat, fish, gelatin,
 *                       and for vegan also dairy, egg and honey). Fails closed: a recipe too
 *                       long to scan completely is left out.
 *   dairy-free          excluded ingredient group "dairy" (butter, ghee, whey, cheeses...)
 *   nut-free            excluded groups "tree nut" and "peanut" (almond, almond flour, pesto...)
 *   gluten-free         excluded group "gluten" (flour, pasta, soy sauce...)
 *   kosher, halal,      the recipe must CARRY that tag. The text of a recipe cannot prove these,
 *   low-carb, keto,     so an untagged recipe is left out rather than guessed at.
 *   paleo
 *
 * The ingredient groups reuse ALLERGEN_ALIASES and ALLERGEN_SAFE_FORMS, so "almond milk"
 * and "peanut butter" do not trip dairy-free, and "almond flour" does not trip gluten-free.
 * Like every ingredient filter this is a convenience filter, not an allergy guarantee.
 */
export const DIETARY_RESTRICTIONS = ['vegetarian', 'vegan', 'gluten-free', 'dairy-free', 'nut-free', 'kosher', 'halal', 'low-carb', 'keto', 'paleo'] as const
export type DietaryRestriction = (typeof DIETARY_RESTRICTIONS)[number]

const KNOWN: ReadonlySet<string> = new Set(DIETARY_RESTRICTIONS)
const TAG_REQUIRED: ReadonlySet<string> = new Set(['kosher', 'halal', 'low-carb', 'keto', 'paleo'])
const TERMS: Readonly<Record<string, readonly string[]>> = Object.freeze({
  'dairy-free': ['dairy'],
  'nut-free': ['tree nut', 'peanut'],
  'gluten-free': ['gluten'],
})

/** True for a known restriction name, in its stored form ('gluten-free'). */
export function isDietaryRestriction(v: unknown): v is DietaryRestriction {
  return typeof v === 'string' && KNOWN.has(v)
}

/** What a list of restrictions asks of the planner. Unknown entries are returned in `unknown` and enforce nothing. */
export interface DietaryRules {
  /** Restrictions that were understood, in DIETARY_RESTRICTIONS order, without duplicates. */
  restrictions: DietaryRestriction[]
  /** Entries that are not a known restriction. */
  unknown: string[]
  /** Tags every recipe must carry. */
  includeTags: string[]
  /** Excluded ingredient terms (allergen group names). */
  excludeTerms: string[]
  /** 'vegan' when vegan is on, else 'vegetarian' when it is on, else null. */
  scan: 'vegan' | 'vegetarian' | null
}

export function dietaryRules(input: unknown): DietaryRules {
  const rules: DietaryRules = { restrictions: [], unknown: [], includeTags: [], excludeTerms: [], scan: null }
  if (!Array.isArray(input)) return rules
  const given = new Set<string>()
  for (const raw of input) {
    // Folded the same way tags are ("Gluten Free" and "gluten_free" are gluten-free).
    const name = typeof raw === 'string' ? normalizeTag(raw) : ''
    if (KNOWN.has(name)) given.add(name)
    else rules.unknown.push(typeof raw === 'string' ? raw : String(raw))
  }
  for (const r of DIETARY_RESTRICTIONS) {
    if (!given.has(r)) continue
    rules.restrictions.push(r)
    if (TAG_REQUIRED.has(r)) rules.includeTags.push(r)
    for (const t of TERMS[r] ?? []) if (!rules.excludeTerms.includes(t)) rules.excludeTerms.push(t)
  }
  rules.scan = given.has('vegan') ? 'vegan' : given.has('vegetarian') ? 'vegetarian' : null
  return rules
}

/** True when the recipe text shows meat or fish (vegetarian), or any animal product (vegan), or could not be read completely. */
export function breaksVegDiet(mode: 'vegan' | 'vegetarian', title: string, ingredients: readonly string[]): boolean {
  const evidence = scanDiet([title, ...ingredients])
  return evidence.overBudget || (mode === 'vegan' ? evidence.blocksVegan : evidence.blocksVegetarian)
}
