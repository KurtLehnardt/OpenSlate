import { singularizeWord } from '../ingredients'
import { scanDiet } from '../recipe-import/diet'
import { PASTA_SHAPES, normalizeTag } from './analyze'

/**
 * Household dietary restrictions (meal preferences, issue #173) as filters for
 * the planner. The list matches the web app's Meal Preferences.
 *
 * A recipe is LEFT OUT when its title or ingredient lines show the problem. This
 * is a convenience filter, not a guarantee: it cannot see hidden ingredients in a
 * sauce, spice blend or store-bought item, so labels must still be checked.
 *
 * How each one is enforced:
 *   vegetarian, vegan   `scanDiet` over the title and ingredient lines (meat, fish, gelatin,
 *                       and for vegan also dairy, egg and honey). Fails closed: a recipe too
 *                       long to scan completely is left out.
 *   dairy-free          excluded ingredient group "dairy" (butter, ghee, whey, cheeses...)
 *   nut-free            excluded groups "tree nut" and "peanut" (almond, almond flour, pesto...)
 *   gluten-free         excluded group "gluten" (flour, pasta shapes, soy sauce...)
 *   halal               the tag AND no pork, bacon, ham, lard, gelatin or cured pork in the text
 *   kosher              the tag AND the same, and no shellfish
 *   keto                the tag AND no pasta, noodles, bread, rice, sugar, potato or wheat flour in the text
 *   low-carb, paleo     the recipe must CARRY that tag (the text cannot prove them)
 *
 * The ingredient groups reuse ALLERGEN_ALIASES and ALLERGEN_SAFE_FORMS, so "almond milk"
 * and "peanut butter" do not trip dairy-free, and "almond flour" does not trip gluten-free.
 */
export const DIETARY_RESTRICTIONS = ['vegetarian', 'vegan', 'gluten-free', 'dairy-free', 'nut-free', 'kosher', 'halal', 'low-carb', 'keto', 'paleo'] as const
export type DietaryRestriction = (typeof DIETARY_RESTRICTIONS)[number]

const KNOWN: ReadonlySet<string> = new Set(DIETARY_RESTRICTIONS)
const TAG_REQUIRED: ReadonlySet<string> = new Set(['kosher', 'halal', 'low-carb', 'keto', 'paleo'])
/** Pork and what is made from it, and gelatin (usually pork). */
const PORK = ['pork', 'bacon', 'ham', 'lard', 'gelatin', 'gelatine', 'prosciutto', 'pancetta', 'pepperoni', 'salami', 'chorizo', 'guanciale']
const TERMS: Readonly<Record<string, readonly string[]>> = Object.freeze({
  'dairy-free': ['dairy'],
  'nut-free': ['tree nut', 'peanut'],
  'gluten-free': ['gluten'],
  halal: PORK,
  kosher: [...PORK, 'shellfish'],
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
  /** True when the input was given but is not a list. A lone text value is read as a one entry list; any other value asks for nothing. */
  notAList: boolean
  /** Tags every recipe must carry. */
  includeTags: string[]
  /** Excluded ingredient terms (allergen group names, or plain words). */
  excludeTerms: string[]
  /** 'vegan' when vegan is on, else 'vegetarian' when it is on, else null. */
  scan: 'vegan' | 'vegetarian' | null
  /** Keto is on: the text is checked for high carb staples. */
  keto: boolean
}

export function dietaryRules(input: unknown): DietaryRules {
  const rules: DietaryRules = { restrictions: [], unknown: [], notAList: false, includeTags: [], excludeTerms: [], scan: null, keto: false }
  let list: unknown[] = []
  if (Array.isArray(input)) list = input
  else if (input !== undefined && input !== null) {
    rules.notAList = true
    // A restriction that arrived as bare text ("nut-free") is still a restriction: read it, never drop it.
    if (typeof input === 'string') list = [input]
  }
  const given = new Set<string>()
  for (const raw of list) {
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
  rules.keto = given.has('keto')
  return rules
}

/** True when the recipe text shows meat or fish (vegetarian), or any animal product (vegan), or could not be read completely. */
export function breaksVegDiet(mode: 'vegan' | 'vegetarian', title: string, ingredients: readonly string[]): boolean {
  const evidence = scanDiet([title, ...ingredients])
  return evidence.overBudget || (mode === 'vegan' ? evidence.blocksVegan : evidence.blocksVegetarian)
}

// --- keto ---------------------------------------------------------------------------------------------------------

const KETO_WORDS: ReadonlySet<string> = new Set(
  [
    'pasta', ...PASTA_SHAPES, 'noodle', 'bread', 'breadcrumb', 'crouton', 'panko', 'rice', 'sugar', 'potato', 'bun', 'bagel', 'tortilla', 'cracker',
    'all purpose flour', 'wheat flour', 'white flour', 'bread flour', 'plain flour', 'self rising flour', 'cake flour', 'pastry flour',
  ].map((w) => w.split(' ').map(singularizeWord).join(' '))
)
/** Low carb stand-ins that contain a keto staple word. */
const KETO_SAFE: readonly string[][] = [
  'cauliflower rice', 'riced cauliflower', 'broccoli rice', 'cauli rice', 'shirataki rice', 'konjac rice', 'shirataki noodle', 'konjac noodle',
  'zucchini noodle', 'kelp noodle', 'sugar free', 'sugar snap', 'rice vinegar', 'rice wine vinegar', 'almond flour bread', 'sugar substitute',
].map((p) => p.split(' ').map(singularizeWord))
const maxKetoWords = Math.max(...[...KETO_WORDS].map((w) => w.split(' ').length))

function ketoTokens(text: string): string[] {
  return (text.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().match(/[a-z]+/g) ?? []).map(singularizeWord)
}

/** The first high carb staple a recipe's title or ingredients show (a keto recipe has none), or null. Cauliflower rice, sugar-free and the like are fine. */
export function ketoBreaker(title: string, ingredients: readonly string[]): string | null {
  for (const text of [title, ...ingredients]) {
    const t = ketoTokens(text)
    const skip = new Array<boolean>(t.length).fill(false)
    for (const phrase of KETO_SAFE) {
      for (let i = 0; i + phrase.length <= t.length; i++) {
        if (phrase.every((w, j) => t[i + j] === w)) for (let j = 0; j < phrase.length; j++) skip[i + j] = true
      }
    }
    for (let i = 0; i < t.length; i++) {
      if (skip[i]) continue
      for (let n = Math.min(maxKetoWords, t.length - i); n >= 1; n--) {
        const gram = t.slice(i, i + n)
        if (gram.some((_, j) => skip[i + j])) continue
        const joined = gram.join(' ')
        if (KETO_WORDS.has(joined)) return joined
      }
    }
  }
  return null
}
