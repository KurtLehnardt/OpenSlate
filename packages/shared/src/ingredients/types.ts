/** Units that convert to each other through millilitres. */
export type VolumeUnit = 'tsp' | 'tbsp' | 'fl oz' | 'cup' | 'pint' | 'quart' | 'gallon' | 'ml' | 'l'

/** Units that convert to each other through grams. */
export type WeightUnit = 'oz' | 'lb' | 'g' | 'kg'

/** Containers and counted pieces. They never convert to anything else. */
export type CountUnit =
  | 'can'
  | 'jar'
  | 'package'
  | 'bag'
  | 'box'
  | 'bottle'
  | 'clove'
  | 'slice'
  | 'stick'
  | 'bunch'
  | 'head'
  | 'sprig'
  | 'stalk'
  | 'handful'
  | 'pinch'
  | 'dash'
  | 'piece'

export type CanonicalUnit = VolumeUnit | WeightUnit | CountUnit

export type UnitFamily = 'volume' | 'weight' | 'count'

/**
 * An amount. quantity null means "unspecified" (salt to taste); unit null
 * means a bare count ("2 eggs").
 */
export interface Measure {
  quantity: number | null
  unit: CanonicalUnit | null
}

export interface ParsedIngredient extends Measure {
  /**
   * Cleaned, lowercase ingredient name ("cherry tomatoes"). Empty only when
   * raw is blank or the line is an amount with no name ("1 lb and 4 oz").
   */
  item: string
  /** Prep words, sizes, parenthetical text, ranges and anything after the first comma. */
  note?: string
  /** The line exactly as given. */
  raw: string
  /** True when the line says "optional". */
  optional?: boolean
  /** Upper bound of a range ("2-3 cloves": quantity 2, quantityMax 3). */
  quantityMax?: number
}

export interface ParseOptions {
  /**
   * Repair common OCR misreads of a leading quantity: "l cup" and "I cup"
   * become "1 cup", "l/2" becomes "1/2", and a letter O between digits
   * ("1O oz") becomes 0. Off by default because "l" is also the litre unit.
   */
  ocrRepair?: boolean
}
