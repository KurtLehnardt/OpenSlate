/**
 * Unit aliases, families, conversion, merging and display.
 *
 * Volumes convert through millilitres and weights through grams; US volumes
 * are defined as exact multiples of the teaspoon (and ounces of the gram) so
 * that "1 cup + 2 tbsp" is exactly 1.125 cups. Count units (can, clove,
 * pinch...) never convert: "oz" is always a weight, "fl oz" always a volume.
 */
import type { CanonicalUnit, CountUnit, Measure, UnitFamily } from './types'

const TSP_ML = 4.92892159375
const OZ_G = 28.349523125

/** Size of one unit in the family's base (ml for volume, g for weight). */
const BASE: Partial<Record<CanonicalUnit, { family: 'volume' | 'weight'; size: number }>> = {
  tsp: { family: 'volume', size: TSP_ML },
  tbsp: { family: 'volume', size: TSP_ML * 3 },
  'fl oz': { family: 'volume', size: TSP_ML * 6 },
  cup: { family: 'volume', size: TSP_ML * 48 },
  pint: { family: 'volume', size: TSP_ML * 96 },
  quart: { family: 'volume', size: TSP_ML * 192 },
  gallon: { family: 'volume', size: TSP_ML * 768 },
  ml: { family: 'volume', size: 1 },
  l: { family: 'volume', size: 1000 },
  oz: { family: 'weight', size: OZ_G },
  lb: { family: 'weight', size: OZ_G * 16 },
  g: { family: 'weight', size: 1 },
  kg: { family: 'weight', size: 1000 },
}

const COUNT_UNITS: readonly CountUnit[] = [
  'can', 'jar', 'package', 'bag', 'box', 'bottle', 'clove', 'slice', 'stick',
  'bunch', 'head', 'sprig', 'stalk', 'handful', 'pinch', 'dash', 'piece',
]

/** Lowercase alias (trailing dot removed) -> canonical unit. */
const ALIASES = new Map<string, CanonicalUnit>()
function alias(unit: CanonicalUnit, ...names: string[]): void {
  ALIASES.set(unit, unit)
  for (const n of names) ALIASES.set(n, unit)
}
alias('tsp', 'tsps', 'tspn', 'teaspoon', 'teaspoons')
alias('tbsp', 'tbsps', 'tbs', 'tbl', 'tbls', 'tblsp', 'tablespoon', 'tablespoons')
alias('fl oz', 'floz', 'fluid ounce', 'fluid ounces', 'fl ounce', 'fl ounces')
alias('cup', 'cups', 'c')
alias('pint', 'pints', 'pt', 'pts')
alias('quart', 'quarts', 'qt', 'qts')
alias('gallon', 'gallons', 'gal', 'gals')
alias('ml', 'mls', 'milliliter', 'milliliters', 'millilitre', 'millilitres')
alias('l', 'ltr', 'ltrs', 'liter', 'liters', 'litre', 'litres')
alias('oz', 'ozs', 'ounce', 'ounces')
alias('lb', 'lbs', 'pound', 'pounds')
alias('g', 'gr', 'gm', 'gms', 'gram', 'grams', 'gramme', 'grammes')
alias('kg', 'kgs', 'kilo', 'kilos', 'kilogram', 'kilograms')
alias('can', 'cans', 'tin', 'tins')
alias('jar', 'jars')
alias('package', 'packages', 'pkg', 'pkgs', 'packet', 'packets', 'pack', 'packs')
alias('bag', 'bags')
alias('box', 'boxes')
alias('bottle', 'bottles')
alias('clove', 'cloves')
alias('slice', 'slices')
alias('stick', 'sticks')
alias('bunch', 'bunches')
alias('head', 'heads')
alias('sprig', 'sprigs')
alias('stalk', 'stalks')
alias('handful', 'handfuls')
alias('pinch', 'pinches')
alias('dash', 'dashes')
alias('piece', 'pieces', 'pc', 'pcs')

/**
 * The canonical unit for a unit word, or null. Case-insensitive except for
 * the cookbook shorthand "T" (tablespoon) versus "t" (teaspoon). A trailing
 * dot is ignored ("tbsp.", "oz.") and "fl. oz." is accepted.
 */
export function canonicalUnit(word: string | null | undefined): CanonicalUnit | null {
  if (typeof word !== 'string') return null
  const w = word.trim().replace(/\.$/, '').replace(/\s+/g, ' ')
  if (w === 'T') return 'tbsp'
  if (w === 't') return 'tsp'
  if (w.length > 20) return null
  const lower = w.toLowerCase().replace(/^fl\. ?/, 'fl ')
  return ALIASES.get(lower) ?? null
}

export function unitFamily(unit: CanonicalUnit | null): UnitFamily | null {
  if (unit === null) return null
  const b = BASE[unit]
  if (b) return b.family
  return (COUNT_UNITS as readonly string[]).includes(unit) ? 'count' : null
}

/** Drop float noise (1.1250000000000002 -> 1.125) while keeping 12 significant digits. */
function clean(n: number): number {
  return Number(n.toPrecision(12))
}

/**
 * Convert within a family (volume via ml, weight via g). Same unit returns
 * the quantity unchanged; anything else (count units, volume to weight)
 * returns null.
 */
export function convertQuantity(quantity: number, from: CanonicalUnit, to: CanonicalUnit): number | null {
  if (!Number.isFinite(quantity)) return null
  if (from === to) return quantity
  const a = BASE[from]
  const b = BASE[to]
  if (!a || !b || a.family !== b.family) return null
  return clean((quantity * a.size) / b.size)
}

/** Largest quantity handled; bigger values are treated as unspecified. */
const MAX_QUANTITY = 1e12

/** A quantity that is not a finite number above 0 (and below MAX_QUANTITY) counts as unspecified. */
function validQuantity(q: number | null): number | null {
  return typeof q === 'number' && Number.isFinite(q) && q > 0 && q < MAX_QUANTITY ? q : null
}

function sanitize(m: Measure): Measure {
  return { quantity: validQuantity(m.quantity), unit: m.unit }
}

/**
 * Merge two amounts of the same ingredient.
 *
 * - Same unit (or both bare counts): quantities add.
 * - Same family (volume or weight): converted and added, expressed in the
 *   LARGER of the two units, so 1 cup + 2 tbsp = 1.125 cup (shown 1 1/8 cups)
 *   and 500 g + 1 kg = 1.5 kg.
 * - An unspecified amount (quantity null, "salt to taste") adds nothing: it is
 *   absorbed by the other amount. Two unspecified amounts give one.
 * - Anything else (cups + cans, oz + cloves) cannot be added: both are
 *   returned, as separate lines.
 * - A quantity that is not a finite number above 0 (NaN, Infinity, 0,
 *   negative, 1e12 or more) is treated as unspecified (null).
 *
 * Returns one measure when merged, two otherwise.
 */
export function mergeQuantities(first: Measure, second: Measure): Measure[] {
  const a = sanitize(first)
  const b = sanitize(second)
  if (a.quantity === null && b.quantity === null) {
    return a.unit === b.unit || b.unit === null ? [{ ...a }] : a.unit === null ? [{ ...b }] : [{ ...a }, { ...b }]
  }
  if (a.quantity === null) return [{ ...b }]
  if (b.quantity === null) return [{ ...a }]
  if (a.unit === b.unit) return [{ quantity: clean(a.quantity + b.quantity), unit: a.unit }]
  if (a.unit === null || b.unit === null) return [{ ...a }, { ...b }]
  const fa = BASE[a.unit]
  const fb = BASE[b.unit]
  if (!fa || !fb || fa.family !== fb.family) return [{ ...a }, { ...b }]
  const target = fa.size >= fb.size ? a.unit : b.unit
  const total = a.quantity * fa.size + b.quantity * fb.size
  return [{ quantity: clean(total / BASE[target]!.size), unit: target }]
}

/**
 * Add one amount to a list of amounts of the same ingredient, merging into
 * the first entry it can merge with (see mergeQuantities). Use it to fold
 * any number of recipe lines into a grocery line. Does not mutate `list`.
 */
export function addMeasure(list: readonly Measure[], m: Measure): Measure[] {
  for (let i = 0; i < list.length; i++) {
    const merged = mergeQuantities(list[i], m)
    if (merged.length === 1) {
      const out = list.slice()
      out[i] = merged[0]
      return out
    }
  }
  return [...list, { ...m }]
}

// ---------------------------------------------------------------------------
// Display

const PLURAL: Partial<Record<CanonicalUnit, string>> = {
  cup: 'cups', pint: 'pints', quart: 'quarts', gallon: 'gallons',
  can: 'cans', jar: 'jars', package: 'packages', bag: 'bags', box: 'boxes',
  bottle: 'bottles', clove: 'cloves', slice: 'slices', stick: 'sticks',
  bunch: 'bunches', head: 'heads', sprig: 'sprigs', stalk: 'stalks',
  handful: 'handfuls', pinch: 'pinches', dash: 'dashes', piece: 'pieces',
}

const METRIC = new Set<CanonicalUnit>(['g', 'kg', 'ml', 'l'])

/** [value, text] for the fractions a cook can measure. */
const FRACTIONS: ReadonlyArray<[number, string]> = [
  [0, ''], [1 / 8, '1/8'], [1 / 4, '1/4'], [1 / 3, '1/3'], [3 / 8, '3/8'], [1 / 2, '1/2'],
  [5 / 8, '5/8'], [2 / 3, '2/3'], [3 / 4, '3/4'], [7 / 8, '7/8'], [1, ''],
]

/** toFixed without trailing zeros, using a character loop (no end-anchored regex). */
function trimDecimal(n: number, places: number): string {
  const fixed = n.toFixed(places)
  if (places === 0) return fixed
  let end = fixed.length
  while (end > 0 && fixed[end - 1] === '0') end--
  if (end > 0 && fixed[end - 1] === '.') end--
  return fixed.slice(0, end)
}

/**
 * The number as a cook would write it. Rounding rules:
 *
 * - g and ml: whole numbers from 10 up, otherwise one decimal (7.5 g).
 * - kg and l: up to two decimals (1.25 kg).
 * - Everything else (US measures, counts, bare numbers): below 10 the
 *   nearest of 1/8, 1/4, 1/3, 3/8, 1/2, 5/8, 2/3, 3/4, 7/8, as a mixed
 *   number (1 1/2); from 10 up, the nearest half (12 1/2). A positive amount
 *   never rounds to 0: the smallest shown is 1/8.
 */
function formatNumber(q: number, unit: CanonicalUnit | null): { text: string; value: number } {
  if (unit !== null && METRIC.has(unit)) {
    const big = unit === 'kg' || unit === 'l'
    const places = big ? 2 : q >= 10 ? 0 : 1
    let text = trimDecimal(q, places)
    if (text === '0' && q > 0) text = big ? '0.01' : '0.1'
    return { text, value: Number(text) }
  }
  let whole = Math.floor(q)
  let frac = q - whole
  let fracText = ''
  let fracValue = 0
  if (q >= 10) {
    const halves = Math.round(frac * 2)
    if (halves === 2) whole += 1
    else if (halves === 1) { fracText = '1/2'; fracValue = 0.5 }
  } else {
    let best = FRACTIONS[0]
    for (const f of FRACTIONS) if (Math.abs(f[0] - frac) < Math.abs(best[0] - frac)) best = f
    if (best[0] === 1) whole += 1
    else { fracText = best[1]; fracValue = best[0] }
    if (whole === 0 && fracValue === 0 && q > 0) { fracText = '1/8'; fracValue = 1 / 8 }
  }
  frac = fracValue
  const text = whole === 0 ? fracText || '0' : fracText ? `${whole} ${fracText}` : String(whole)
  return { text, value: whole + frac }
}

/** Unit as displayed: plural for amounts over 1 (or 0) where English pluralises. */
export function formatUnit(unit: CanonicalUnit, quantity: number | null = 1): string {
  const plural = quantity !== null && (quantity > 1 || quantity === 0)
  return plural ? (PLURAL[unit] ?? unit) : unit
}

/**
 * "1 1/8 cups", "2 cloves", "1/2", "250 g". A null, negative, non-finite or
 * huge (1e12 or more) quantity prints only the unit (or '' without one), so
 * the output never uses exponent notation.
 */
export function formatQuantity(quantity: number | null, unit: CanonicalUnit | null): string {
  // Below MAX_QUANTITY toFixed and String never use exponent notation.
  if (quantity === null || !Number.isFinite(quantity) || quantity < 0 || quantity >= MAX_QUANTITY) {
    return unit === null ? '' : formatUnit(unit, 1)
  }
  const { text, value } = formatNumber(quantity, unit)
  return unit === null ? text : `${text} ${formatUnit(unit, value)}`
}
