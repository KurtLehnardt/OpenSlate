import {
  ingredientStorageKey,
  normalizeIngredientName,
  pantryCoversIngredient,
  parseIngredientLine,
  singularizeWord,
  MAX_NAME_LENGTH,
  type ParsedIngredient,
} from '../ingredients'
import { nameWords } from '../ingredients/normalize'
import { dayNumber } from './dates'
import type {
  CoverageLine,
  CoveredLine,
  PlannerPantryItem,
  PlannerRecipe,
  RecipeCoverage,
} from './types'

/**
 * Ingredients that are in nearly every recipe and never "the main thing".
 * The main ingredient of a recipe is its first required line whose match key
 * is not in this set.
 */
export const NON_MAIN_INGREDIENTS: ReadonlySet<string> = new Set(
  [
    'water', 'salt', 'pepper', 'black pepper', 'oil', 'olive oil', 'vegetable oil', 'cooking oil', 'butter',
    'sugar', 'flour', 'garlic', 'onion', 'stock', 'broth', 'chicken broth', 'vegetable broth', 'soy sauce',
    'vinegar', 'milk', 'egg', 'lemon juice', 'baking powder', 'baking soda', 'cornstarch',
  ].map((n) => normalizeIngredientName(n)),
)

// ---------------------------------------------------------------------------
// Tags

/** Lowercase, trimmed, with runs of spaces, hyphens and underscores folded to one hyphen ("Gluten free", "gluten_free" and "Gluten-Free" are one tag). */
export function normalizeTag(tag: unknown): string {
  if (typeof tag !== 'string') return ''
  let out = ''
  let gap = false
  for (const c of tag.trim().toLowerCase()) {
    if (c === ' ' || c === '-' || c === '_' || c === '\t' || c === '\n' || c === '\r') {
      gap = out !== ''
    } else {
      if (gap) out += '-'
      gap = false
      out += c
    }
  }
  return out
}

/**
 * Tags a tag implies. A recipe tagged vegan also counts as vegetarian and
 * dairy-free, for `includeTags` and `excludeTags` alike. Nothing else is implied
 * (vegan does not imply gluten-free).
 */
export const TAG_IMPLICATIONS: Readonly<Record<string, readonly string[]>> = Object.freeze({
  vegan: ['vegetarian', 'dairy-free'],
})

/**
 * Tags that mark a recipe as not a meal: a recipe with one of them and no
 * meal-slot tag (breakfast, lunch, dinner, snack) is never planned for lunch
 * or dinner. Compared after `normalizeTag`.
 */
export const NON_MEAL_TAGS: ReadonlySet<string> = new Set([
  'dessert', 'desserts', 'side', 'sides', 'side-dish', 'side-dishes', 'drink', 'drinks', 'beverage', 'beverages',
])

// ---------------------------------------------------------------------------
// Excluded ingredients

/**
 * What an excluded term also means. The list is explicit and small. An excluded
 * term (compared singular, lowercase) also excludes every entry listed for it,
 * and nothing is expanded anywhere else. Use these as the excluded terms for
 * common allergens: peanut, sesame, dairy, gluten, egg, shellfish. Each entry
 * starts with the core list (peanut: groundnut, arachis; sesame: tahini; dairy:
 * milk, butter, cream, cheese, yogurt, ghee, whey; gluten: wheat, flour, barley,
 * rye, bread, pasta, soy sauce; egg: mayonnaise; shellfish: shrimp, prawn, crab,
 * lobster, scallop) and then adds the common names that would otherwise slip
 * through (parmesan is not "cheese" to a word match, spaghetti is not "pasta").
 *
 * Notes: "gluten" lists flour and soy sauce, so it also excludes rice flour and
 * gluten-free soy sauce (false positives are accepted). "dairy" lists milk,
 * butter, cream, cheese, yogurt, ghee and whey, so coconut milk and cream of
 * tartar are excluded too. This is a convenience filter, not an allergy guarantee.
 */
export const ALLERGEN_ALIASES: Readonly<Record<string, readonly string[]>> = Object.freeze({
  peanut: ['groundnut', 'arachis'],
  sesame: ['tahini'],
  dairy: ['milk', 'butter', 'cream', 'cheese', 'yogurt', 'ghee', 'whey', 'buttermilk', 'parmesan', 'mozzarella', 'cheddar', 'feta', 'ricotta'],
  gluten: ['wheat', 'flour', 'barley', 'rye', 'bread', 'pasta', 'soy sauce', 'spaghetti', 'noodle', 'couscous', 'breadcrumb', 'tortilla', 'macaroni'],
  egg: ['mayonnaise'],
  shellfish: ['shrimp', 'prawn', 'crab', 'lobster', 'scallop', 'clam', 'mussel', 'oyster', 'crawfish'],
})

/**
 * Names the ingredient module keeps apart (coriander the spice and cilantro
 * the herb) but a person excluding one means both. Applied in both directions.
 */
export const EXCLUSION_SYNONYMS: Readonly<Record<string, readonly string[]>> = Object.freeze({
  coriander: ['cilantro'],
  cilantro: ['coriander'],
})

/** Lines longer than this are not scanned word by word: they count as a possible hit for any exclusion. */
export const MAX_SCAN_LENGTH = MAX_NAME_LENGTH

function wordsOf(text: string): string[] {
  return nameWords(text).map(singularizeWord)
}

/** The word sequences that stand for an excluded term: the term, its synonyms and aliases, and the keys the ingredient module gives them. */
export function exclusionVariants(term: string): string[][] {
  const out = new Map<string, string[]>()
  const add = (text: string) => {
    for (const w of [wordsOf(text), ingredientStorageKey(text).split(' ').filter(Boolean), normalizeIngredientName(text).split(' ').filter(Boolean)]) {
      if (w.length > 0) out.set(w.join(' '), w)
    }
  }
  const base = wordsOf(term).join(' ')
  if (base === '') return []
  add(term)
  for (const group of [ALLERGEN_ALIASES, EXCLUSION_SYNONYMS]) {
    const extra = own(group, base)
    if (extra) for (const e of extra) add(e)
  }
  return [...out.values()]
}

// ---------------------------------------------------------------------------
// Perishables (for the shared-perishables bonus)

/**
 * An explicit, small list of words that make a missing ingredient perishable.
 * Fresh herbs, dairy and fresh produce. A line only counts when none of
 * `NOT_FRESH_WORDS` is also present (canned tomatoes, dried basil, coconut milk).
 */
export const PERISHABLE_CATEGORIES: Readonly<Record<'herbs' | 'dairy' | 'produce', readonly string[]>> = Object.freeze({
  herbs: ['basil', 'cilantro', 'parsley', 'mint', 'dill', 'chive', 'rosemary', 'thyme', 'sage', 'tarragon', 'oregano', 'scallion'],
  dairy: ['milk', 'cream', 'yogurt', 'cheese', 'cheddar', 'mozzarella', 'parmesan', 'feta', 'ricotta', 'buttermilk', 'butter', 'cottage'],
  produce: [
    'spinach', 'lettuce', 'romaine', 'kale', 'cabbage', 'broccoli', 'cauliflower', 'mushroom', 'tomato', 'cucumber', 'zucchini',
    'bell', 'jalapeno', 'avocado', 'lime', 'lemon', 'carrot', 'celery', 'eggplant', 'arugula', 'berry', 'blueberry',
    'strawberry', 'apple', 'banana', 'potato', 'asparagus', 'leek', 'shallot', 'ginger',
  ],
})

/** Words that mean the item keeps (canned, dried, frozen, ground, a sauce or a powder). */
export const NOT_FRESH_WORDS: ReadonlySet<string> = new Set([
  'canned', 'can', 'dried', 'dry', 'frozen', 'ground', 'powder', 'powdered', 'paste', 'sauce', 'broth', 'stock', 'oil', 'extract',
  'jarred', 'pickled', 'smoked', 'condensed', 'evaporated', 'coconut', 'seed', 'flake', 'crushed', 'diced', 'sun-dried', 'tartar', 'peanut', 'almond', 'nut', 'black', 'white',
])

const PERISHABLE_WORDS: ReadonlySet<string> = new Set(
  [...PERISHABLE_CATEGORIES.herbs, ...PERISHABLE_CATEGORIES.dairy, ...PERISHABLE_CATEGORIES.produce].map((w) => singularizeWord(w)),
)

function isPerishable(keyWords: readonly string[]): boolean {
  let hit = false
  for (const w of keyWords) {
    if (NOT_FRESH_WORDS.has(w)) return false
    if (PERISHABLE_WORDS.has(w)) hit = true
  }
  return hit
}

// ---------------------------------------------------------------------------
// Lines and recipes

/** What parsing a line gives. It does not depend on the pantry, so it can be kept between plans. */
export interface ParsedLine extends CoverageLine {
  optional: boolean
  /** True when the line has no ingredient name. */
  unparseable: boolean
  /** Words of the match key, for word-bounded exclusion checks. */
  keyWords: string[]
  /** Words of the storage key, to find candidate pantry items. */
  storageWords: string[]
  /** True when the match key names a perishable (fresh herb, dairy, fresh produce). */
  perishable: boolean
  /** Word lists the exclusion scan reads, filled on first use (kept with the parse so rerolls skip it). */
  scan?: string[][] | 'too-long'
}

/**
 * Parsed ingredient lines, kept between calls to `planMeals` (pass it as
 * `options.parseCache`). Parsing is the slowest part of a plan; with a warm
 * cache a reroll skips it. Holds only parse results, which depend on the line
 * text alone, never on the pantry or the recipes. Grows with the number of
 * distinct lines; make a new one to drop it.
 */
export type ParseCache = Map<string, ParsedLine | null>

export function createParseCache(): ParseCache {
  return new Map()
}

export interface AnalyzedLine extends ParsedLine {
  /** Indexes of the pantry items that cover the line, soonest expiry first (no expiry last). Shared between lines with the same ingredient name. */
  coverers: readonly number[]
  /** The cached parse this line was built from. */
  source: ParsedLine
}

export interface AnalyzedRecipe {
  recipe: PlannerRecipe
  /** Non-blank lines. */
  lines: AnalyzedLine[]
  unparseable: string[]
  /** Match key of the main ingredient, or '' when there is none. */
  mainKey: string
  /** Normalised tags, with implied tags added. */
  tags: ReadonlySet<string>
  servings: number | null
  titleKey: string
}

interface PantryEntry {
  name: string
  /** Day number of the last good day, or null. */
  expiresDay: number | null
}

const NO_COVERERS: readonly number[] = []

/** Own property lookup, so a tag or term called "constructor" or "__proto__" finds nothing. */
function own<T>(obj: Readonly<Record<string, T>>, key: string): T | undefined {
  return Object.prototype.hasOwnProperty.call(obj, key) ? obj[key] : undefined
}

export function createAnalyzer(pantry: readonly PlannerPantryItem[], parseCache: ParseCache = createParseCache()) {
  const entries: PantryEntry[] = []
  const byWord = new Map<string, number[]>()
  for (const item of pantry) {
    if (!item || typeof item.name !== 'string') continue
    const storage = ingredientStorageKey(item.name)
    if (!storage) continue
    const idx = entries.length
    const expiresDay = item.expiresOn == null ? null : dayNumber(item.expiresOn)
    entries.push({ name: item.name, expiresDay })
    for (const w of new Set(storage.split(' '))) {
      const list = byWord.get(w)
      if (list) list.push(idx)
      else byWord.set(w, [idx])
    }
  }

  function parseLine(raw: string): ParsedLine | null {
    const cached = parseCache.get(raw)
    if (cached !== undefined) return cached
    let result: ParsedLine | null = null
    if (raw.trim() !== '') {
      const parsed: ParsedIngredient = parseIngredientLine(raw)
      const key = normalizeIngredientName(parsed.item)
      const unparseable = parsed.item === '' || key === ''
      const keyWords = key === '' ? [] : key.split(' ')
      result = {
        line: raw,
        parsed,
        key,
        optional: parsed.optional === true,
        unparseable,
        keyWords,
        storageWords: unparseable ? [] : ingredientStorageKey(parsed.item).split(' '),
        perishable: !unparseable && isPerishable(keyWords),
      }
    }
    parseCache.set(raw, result)
    return result
  }

  // Coverage is cached per (pantry item, ingredient name): every line with the
  // same ingredient name (any quantity, unit or note) shares one list of coverers.
  const itemIds = new Map<string, number>()
  const coverersByItem: Array<readonly number[]> = []

  function coverersOf(base: ParsedLine): readonly number[] {
    const item = base.parsed.item
    const known = itemIds.get(item)
    if (known !== undefined) return coverersByItem[known]
    // A pantry item can only cover a line when they share a word of the storage key
    // (equal keys, "ground cumin" vs "cumin", "fresh parsley" vs "parsley" and the
    // match-key rule all do), so only those items are asked.
    const candidates = new Set<number>()
    for (const w of base.storageWords) {
      const list = byWord.get(w)
      if (list) for (const i of list) candidates.add(i)
    }
    const found: number[] = []
    for (const i of candidates) if (pantryCoversIngredient(entries[i].name, base.line)) found.push(i)
    found.sort((a, b) => {
      const ea = entries[a].expiresDay
      const eb = entries[b].expiresDay
      if (ea === eb) return a - b
      if (ea === null) return 1
      if (eb === null) return -1
      return ea - eb
    })
    itemIds.set(item, coverersByItem.length)
    coverersByItem.push(found.length === 0 ? NO_COVERERS : found)
    return found.length === 0 ? NO_COVERERS : found
  }

  const lineCache = new Map<string, AnalyzedLine | null>()

  function analyzeLine(raw: string): AnalyzedLine | null {
    const cached = lineCache.get(raw)
    if (cached !== undefined) return cached
    const base = parseLine(raw)
    const result: AnalyzedLine | null = base ? Object.assign({}, base, { coverers: base.unparseable ? NO_COVERERS : coverersOf(base), source: base }) : null
    lineCache.set(raw, result)
    return result
  }

  const recipeCache = new Map<PlannerRecipe, AnalyzedRecipe>()

  function analyzeRecipe(recipe: PlannerRecipe): AnalyzedRecipe {
    const cached = recipeCache.get(recipe)
    if (cached) return cached
    const lines: AnalyzedLine[] = []
    const unparseable: string[] = []
    const rawLines = Array.isArray(recipe.ingredients) ? recipe.ingredients : []
    for (const raw of rawLines) {
      if (typeof raw !== 'string') continue
      const a = analyzeLine(raw)
      if (!a) continue
      lines.push(a)
      if (a.unparseable) unparseable.push(raw)
    }
    let mainKey = ''
    let firstKey = ''
    for (const l of lines) {
      if (l.unparseable || l.optional) continue
      if (firstKey === '') firstKey = l.key
      if (!NON_MAIN_INGREDIENTS.has(l.key)) {
        mainKey = l.key
        break
      }
    }
    if (mainKey === '') mainKey = firstKey
    const tags = new Set<string>()
    if (Array.isArray(recipe.tags)) {
      for (const t of recipe.tags) {
        const n = normalizeTag(t)
        if (!n) continue
        tags.add(n)
        const implied = own(TAG_IMPLICATIONS, n)
        if (implied) for (const i of implied) tags.add(i)
      }
    }
    const servings =
      typeof recipe.servings === 'number' && Number.isFinite(recipe.servings) && recipe.servings > 0 ? recipe.servings : null
    const titleKey = typeof recipe.title === 'string' ? recipe.title.toLowerCase() : ''
    const out: AnalyzedRecipe = { recipe, lines, unparseable, mainKey, tags, servings, titleKey }
    recipeCache.set(recipe, out)
    return out
  }

  /**
   * The pantry item that covers a line on `day`, or -1. Items that have not
   * expired are tried soonest-expiring first, and one not yet in `used` wins, so
   * two cartons of eggs are used up one after the other.
   */
  function usableCoverer(line: AnalyzedLine, day: number, used?: ReadonlySet<number>): number {
    let first = -1
    for (const i of line.coverers) {
      const e = entries[i].expiresDay
      if (e !== null && e < day) continue
      if (used === undefined || !used.has(i)) return i
      if (first < 0) first = i
    }
    return first
  }

  /**
   * Cheap coverage numbers for scoring one candidate on one day (no objects built).
   * `used` holds pantry items already counted for an earlier slot's expiry bonus.
   */
  function measure(
    a: AnalyzedRecipe,
    day: number,
    horizon: number,
    used: ReadonlySet<number>,
  ): { coverage: number; urgency: number } {
    let covered = 0
    let required = 0
    let urgency = 0
    let seen: number[] | null = null
    for (const l of a.lines) {
      if (l.unparseable || l.optional) continue
      required++
      const i = usableCoverer(l, day, used)
      if (i < 0) continue
      covered++
      const e = entries[i].expiresDay
      if (e === null || used.has(i)) continue
      const left = e - day
      if (left > horizon) continue
      if (seen === null) seen = []
      else if (seen.includes(i)) continue
      seen.push(i)
      urgency += 1 - left / (horizon + 1)
    }
    return { coverage: required === 0 ? 0 : covered / required, urgency }
  }

  /** Match keys of the perishable required lines the pantry does not cover on `day`. */
  function perishableMissing(a: AnalyzedRecipe, day: number): string[] {
    const out: string[] = []
    for (const l of a.lines) {
      if (l.unparseable || l.optional || !l.perishable) continue
      if (usableCoverer(l, day) < 0 && !out.includes(l.key)) out.push(l.key)
    }
    return out
  }

  /** Full coverage details of a recipe on a day, plus the pantry items that were used (parallel to `covered`). */
  function coverageAt(a: AnalyzedRecipe, day: number, used?: ReadonlySet<number>): { coverage: RecipeCoverage; usedPantry: number[] } {
    const covered: CoveredLine[] = []
    const missing: CoverageLine[] = []
    const optional: Array<CoverageLine & { covered: boolean }> = []
    const usedPantry: number[] = []
    for (const l of a.lines) {
      if (l.unparseable) continue
      const base: CoverageLine = { line: l.line, parsed: l.parsed, key: l.key }
      const i = usableCoverer(l, day, used)
      if (l.optional) {
        optional.push({ ...base, covered: i >= 0 })
        continue
      }
      if (i < 0) {
        missing.push(base)
        continue
      }
      const e = entries[i].expiresDay
      covered.push({ ...base, pantryItem: entries[i].name, expiresInDays: e === null ? null : e - day })
      usedPantry.push(i)
    }
    const required = covered.length + missing.length
    return {
      coverage: {
        recipeId: a.recipe.id,
        covered,
        missing,
        unparseable: a.unparseable.slice(),
        optional,
        coverage: required === 0 ? 0 : covered.length / required,
      },
      usedPantry,
    }
  }

  function expiresDayOf(index: number): number | null {
    return entries[index].expiresDay
  }

  /**
   * Whether the recipe possibly contains an excluded term. Returns the term as
   * the caller wrote it and the text that matched, or null. Scans the raw line
   * (alternatives, notes, parentheses), the ingredient name and key, and the title.
   */
  function findExcluded(a: AnalyzedRecipe, terms: ReadonlyArray<{ term: string; variants: string[][] }>): { term: string; text: string } | null {
    if (terms.length === 0) return null
    const title = typeof a.recipe.title === 'string' ? wordsOf(a.recipe.title) : []
    for (const t of terms) for (const v of t.variants) if (containsWords(title, v)) return { term: t.term, text: a.recipe.title }
    for (const l of a.lines) {
      const src = l.source
      if (src.scan === undefined) {
        // Long lines are not scanned word by word (the tokeniser reads 1000 characters): they count as a hit.
        src.scan =
          src.line.length > MAX_SCAN_LENGTH
            ? 'too-long'
            : [wordsOf(src.line), src.keyWords, src.storageWords, src.unparseable ? [] : wordsOf(src.parsed.item)]
      }
      if (src.scan === 'too-long') return { term: terms[0].term, text: `${l.line.slice(0, 40)}...` }
      for (const t of terms) {
        for (const v of t.variants) {
          for (const rep of src.scan) if (containsWords(rep, v)) return { term: t.term, text: l.line }
        }
      }
    }
    return null
  }

  return { analyzeRecipe, measure, coverageAt, expiresDayOf, perishableMissing, findExcluded }
}

export type Analyzer = ReturnType<typeof createAnalyzer>

/** True when `needle` appears in `hay` as a run of whole words. */
export function containsWords(hay: readonly string[], needle: readonly string[]): boolean {
  if (needle.length === 0 || needle.length > hay.length) return false
  for (let i = 0; i + needle.length <= hay.length; i++) {
    let ok = true
    for (let j = 0; j < needle.length; j++) {
      if (hay[i + j] !== needle[j]) {
        ok = false
        break
      }
    }
    if (ok) return true
  }
  return false
}
