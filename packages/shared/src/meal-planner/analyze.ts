import {
  ingredientStorageKey,
  normalizeIngredientName,
  pantryCoversIngredient,
  parseIngredientLine,
  type ParsedIngredient,
} from '../ingredients'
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

/** What parsing a line gives. It does not depend on the pantry, so it can be kept between plans. */
export interface ParsedLine extends CoverageLine {
  optional: boolean
  /** True when the line has no ingredient name. */
  unparseable: boolean
  /** Words of the match key, for word-bounded exclusion checks. */
  keyWords: string[]
  /** Words of the storage key, to find candidate pantry items. */
  storageWords: string[]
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
  /** Indexes of the pantry items that cover the line, soonest expiry first (no expiry last). */
  coverers: number[]
}

export interface AnalyzedRecipe {
  recipe: PlannerRecipe
  /** Non-blank lines. */
  lines: AnalyzedLine[]
  unparseable: string[]
  /** Match key of the main ingredient, or '' when there is none. */
  mainKey: string
  /** Lowercase trimmed tags. */
  tags: ReadonlySet<string>
  /** Scale factor householdSize / servings is applied by the shopping list, not here. */
  servings: number | null
}

interface PantryEntry {
  name: string
  /** Day number of the last good day, or null. */
  expiresDay: number | null
}

export function normalizeTag(tag: unknown): string {
  return typeof tag === 'string' ? tag.trim().toLowerCase() : ''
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

  const lineCache = new Map<string, AnalyzedLine | null>()

  function parseLine(raw: string): ParsedLine | null {
    const cached = parseCache.get(raw)
    if (cached !== undefined) return cached
    let result: ParsedLine | null = null
    if (raw.trim() !== '') {
      const parsed: ParsedIngredient = parseIngredientLine(raw)
      const key = normalizeIngredientName(parsed.item)
      const unparseable = parsed.item === '' || key === ''
      result = {
        line: raw,
        parsed,
        key,
        optional: parsed.optional === true,
        unparseable,
        keyWords: key === '' ? [] : key.split(' '),
        storageWords: unparseable ? [] : ingredientStorageKey(parsed.item).split(' '),
      }
    }
    parseCache.set(raw, result)
    return result
  }

  function analyzeLine(raw: string): AnalyzedLine | null {
    const cached = lineCache.get(raw)
    if (cached !== undefined) return cached
    const base = parseLine(raw)
    let result: AnalyzedLine | null = null
    if (base) {
      const coverers: number[] = []
      if (!base.unparseable) {
        // A pantry item can only cover a line when they share a word of the storage key
        // (equal keys, "ground cumin" vs "cumin", "fresh parsley" vs "parsley" and the
        // match-key rule all do), so only those items are asked.
        const candidates = new Set<number>()
        for (const w of base.storageWords) {
          const list = byWord.get(w)
          if (list) for (const i of list) candidates.add(i)
        }
        for (const i of candidates) if (pantryCoversIngredient(entries[i].name, raw)) coverers.push(i)
        coverers.sort((a, b) => {
          const ea = entries[a].expiresDay
          const eb = entries[b].expiresDay
          if (ea === eb) return a - b
          if (ea === null) return 1
          if (eb === null) return -1
          return ea - eb
        })
      }
      result = { ...base, coverers }
    }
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
    if (Array.isArray(recipe.tags)) for (const t of recipe.tags) {
      const n = normalizeTag(t)
      if (n) tags.add(n)
    }
    const servings =
      typeof recipe.servings === 'number' && Number.isFinite(recipe.servings) && recipe.servings > 0 ? recipe.servings : null
    const out: AnalyzedRecipe = { recipe, lines, unparseable, mainKey, tags, servings }
    recipeCache.set(recipe, out)
    return out
  }

  /** The soonest-expiring pantry item that is still good on `day`, or -1. */
  function usableCoverer(line: AnalyzedLine, day: number): number {
    for (const i of line.coverers) {
      const e = entries[i].expiresDay
      if (e === null || e >= day) return i
    }
    return -1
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
      const i = usableCoverer(l, day)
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

  /** Full coverage details of a recipe on a day, plus the pantry items that were used. */
  function coverageAt(a: AnalyzedRecipe, day: number): { coverage: RecipeCoverage; usedPantry: number[] } {
    const covered: CoveredLine[] = []
    const missing: CoverageLine[] = []
    const optional: Array<CoverageLine & { covered: boolean }> = []
    const usedPantry: number[] = []
    for (const l of a.lines) {
      if (l.unparseable) continue
      const base: CoverageLine = { line: l.line, parsed: l.parsed, key: l.key }
      const i = usableCoverer(l, day)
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
  function nameOf(index: number): string {
    return entries[index].name
  }

  return { analyzeRecipe, measure, coverageAt, expiresDayOf, nameOf }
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
