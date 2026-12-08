import { addMeasure, formatQuantity, type Measure } from '../ingredients'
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

/**
 * Merge the missing lines of several recipes into one shopping list, grouped
 * by ingredient match key. Quantities of the same unit family add up through
 * `addMeasure` (which uses `mergeQuantities`); amounts that cannot be added
 * stay as separate measures. Unparseable and optional lines never appear.
 * The result is sorted by key, so it does not depend on the order of `sources`.
 */
export function buildShoppingList(sources: readonly ShoppingSource[]): ShoppingItem[] {
  const groups = new Map<string, { name: string; measures: Measure[]; recipeIds: Set<string> }>()
  for (const { coverage, scale } of sources) {
    const s = Number.isFinite(scale) && scale > 0 ? scale : 1
    for (const m of coverage.missing) {
      let g = groups.get(m.key)
      if (!g) {
        g = { name: m.parsed.item, measures: [], recipeIds: new Set() }
        groups.set(m.key, g)
      }
      g.measures = addMeasure(g.measures, { quantity: scaled(m.parsed.quantity, s), unit: m.parsed.unit })
      g.recipeIds.add(coverage.recipeId)
    }
  }
  const items: ShoppingItem[] = []
  for (const [key, g] of groups) {
    items.push({
      key,
      name: g.name,
      measures: g.measures,
      lines: g.measures.map((m) => [formatQuantity(m.quantity, m.unit), g.name].filter(Boolean).join(' ')),
      recipeIds: [...g.recipeIds].sort(compare),
    })
  }
  return items.sort((a, b) => compare(a.key, b.key))
}
