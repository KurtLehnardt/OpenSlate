import { addMeasure, formatQuantity, unitFamily, type Measure } from '../ingredients'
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

/**
 * Merge the missing lines of several recipes into one shopping list, grouped
 * by ingredient match key. Quantities of the same unit family add up through
 * `addMeasure` (which uses `mergeQuantities`); amounts that cannot be added
 * stay as separate measures. Unparseable and optional lines never appear.
 * The item is named by its match key, not by the first raw line that mentioned
 * it. A range uses its upper bound, and counts and containers are rounded up to
 * whole units after merging. The result is sorted by key, so it does not depend
 * on the order of `sources`.
 */
export function buildShoppingList(sources: readonly ShoppingSource[]): ShoppingItem[] {
  const groups = new Map<string, { measures: Measure[]; recipeIds: Set<string> }>()
  for (const { coverage, scale } of sources) {
    const s = Number.isFinite(scale) && scale > 0 ? scale : 1
    for (const m of coverage.missing) {
      let g = groups.get(m.key)
      if (!g) {
        g = { measures: [], recipeIds: new Set() }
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
      name: key,
      measures,
      lines: measures.map((m) => [formatQuantity(m.quantity, m.unit), key].filter(Boolean).join(' ')),
      recipeIds: [...g.recipeIds].sort(compare),
    })
  }
  return items.sort((a, b) => compare(a.key, b.key))
}
