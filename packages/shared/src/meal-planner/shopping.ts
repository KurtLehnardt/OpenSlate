import { addMeasure, formatQuantity, ingredientMatchKey, singularizeWord, unitFamily, type Measure } from '../ingredients'
import type { RecipeCoverage, ShoppingItem } from './types'

export interface ShoppingSource {
  coverage: RecipeCoverage
  /** Multiplier for the quantities (householdSize / recipe servings). 1 leaves them as written. */
  scale: number
}

function scaled(quantity: number | null, scale: number): number | null {
  if (quantity === null) return null
  return Number((quantity * scale).toPrecision(12))
}

function compare(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0
}

/** The amount to buy for a line: the top of a range ("2-3 cloves" buys 3), never less than the lower bound. */
function shoppingQuantity(line: { quantity: number | null; quantityMax?: number }): number | null {
  const { quantity, quantityMax } = line
  if (typeof quantityMax === 'number' && Number.isFinite(quantityMax) && (quantity === null || quantityMax > quantity)) return quantityMax
  return quantity
}

/** Counts and containers (bare counts, cans, cloves, bunches...) cannot be bought in fractions: round up. Measured amounts keep their fraction. */
function wholeUnits(m: Measure): Measure {
  if (m.quantity === null) return m
  if (m.unit !== null && unitFamily(m.unit) !== 'count') return m
  return { quantity: Math.max(1, Math.ceil(m.quantity - 1e-9)), unit: m.unit }
}

const IRREGULAR_PLURAL: Readonly<Record<string, string>> = { leaf: 'leaves', loaf: 'loaves', half: 'halves', tomato: 'tomatoes', potato: 'potatoes', child: 'children' }

/** Naive English plural of the last word of an ingredient name. A word that already ends in s is left alone (eggs, asparagus, couscous). */
function pluralizeName(name: string): string {
  const i = name.lastIndexOf(' ')
  const head = name.slice(0, i + 1)
  const w = name.slice(i + 1)
  if (w === '' || w.endsWith('s')) return name
  const irregular = Object.prototype.hasOwnProperty.call(IRREGULAR_PLURAL, w) ? IRREGULAR_PLURAL[w] : undefined
  if (irregular) return head + irregular
  if (w.length > 1 && w.endsWith('y') && !'aeiou'.includes(w[w.length - 2])) return `${head}${w.slice(0, -1)}ies`
  if (w.endsWith('x') || w.endsWith('z') || w.endsWith('ch') || w.endsWith('sh')) return `${head}${w}es`
  return `${head}${w}s`
}

function singularizeName(name: string): string {
  const i = name.lastIndexOf(' ')
  return name.slice(0, i + 1) + singularizeWord(name.slice(i + 1))
}

/** The noun as it reads after an amount: "3 eggs", "1 egg", "2 avocados". Measured amounts and containers keep the name as written ("1 can diced tomatoes", "2 cups rice"). */
function nounFor(name: string, m: Measure): string {
  if (m.unit !== null || m.quantity === null) return name
  return m.quantity > 1 ? pluralizeName(name) : singularizeName(name)
}

/**
 * The list line of a measure: "3 eggs", "1 1/8 cups flour". The name is
 * pluralised or singularised for a bare count, but only when the line still
 * reads back as the same ingredient (`ingredientMatchKey(line) === key`).
 * "2 tofus" does not (the key of "tofus" is "tofus", not "tofu"), so such a name
 * is written the way the recipe wrote it ("2 tofu"). A list line that read back
 * as another ingredient would make a second run add it again (P6 relies on the
 * key of a line to find it on the list).
 */
function lineFor(name: string, key: string, m: Measure): string {
  const amount = formatQuantity(m.quantity, m.unit)
  const adjusted = [amount, nounFor(name, m)].filter(Boolean).join(' ')
  if (adjusted === `${amount} ${name}`.trim() || ingredientMatchKey(adjusted) === key) return adjusted
  return [amount, name].filter(Boolean).join(' ')
}

/**
 * Merge the missing lines of several recipes into one shopping list, grouped
 * by ingredient match key. Quantities of the same unit family add up through
 * `addMeasure` (which uses `mergeQuantities`); amounts that cannot be added
 * stay as separate measures. Unparseable and optional lines never appear.
 * The match key is for grouping only. The display name is the parsed ingredient
 * name of the first line (in `sources` order) that mentioned the item, and it is
 * pluralised for bare counts above 1 ("3 eggs", "2 avocados"). A range uses its
 * upper bound, and counts and containers are rounded up to whole units after
 * merging. The items are sorted by key.
 */
export function buildShoppingList(sources: readonly ShoppingSource[]): ShoppingItem[] {
  const groups = new Map<string, { name: string; measures: Measure[]; recipeIds: Set<string> }>()
  for (const { coverage, scale } of sources) {
    const s = Number.isFinite(scale) && scale > 0 ? scale : 1
    for (const m of coverage.missing) {
      let g = groups.get(m.key)
      if (!g) {
        g = { name: m.parsed.item || m.key, measures: [], recipeIds: new Set() }
        groups.set(m.key, g)
      }
      g.measures = addMeasure(g.measures, { quantity: scaled(shoppingQuantity(m.parsed), s), unit: m.parsed.unit })
      g.recipeIds.add(coverage.recipeId)
    }
  }
  const items: ShoppingItem[] = []
  for (const [key, g] of groups) {
    const measures = g.measures.map(wholeUnits)
    items.push({
      key,
      name: g.name,
      measures,
      lines: measures.map((m) => lineFor(g.name, key, m)),
      recipeIds: [...g.recipeIds].sort(compare),
    })
  }
  return items.sort((a, b) => compare(a.key, b.key))
}
