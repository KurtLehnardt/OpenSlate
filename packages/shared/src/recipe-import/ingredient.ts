/**
 * Split one ingredient line into quantity, unit and item.
 *
 * Deliberately small and forgiving: it never drops text. When no quantity is
 * found the whole line becomes the item, so an unparseable line is stored as
 * written. This does not depend on any other ingredient parser.
 *
 * Units are mapped to the vocabulary of the web recipe form's unit list
 * (cups, tbsp, tsp, oz, lbs, pieces, whole, cloves, cans, ml, liters, grams, kg,
 * slices, pinch) when the line uses a recognisable synonym; any other unit word
 * is kept as the unit text (for example "bunch").
 */

export interface SplitIngredient {
  quantity: string
  unit: string
  item: string
}

const FRACTION_MAP: Record<string, string> = {
  '¼': '1/4', '½': '1/2', '¾': '3/4', '⅓': '1/3', '⅔': '2/3',
  '⅛': '1/8', '⅜': '3/8', '⅝': '5/8', '⅞': '7/8',
}

const UNIT_MAP: Array<[RegExp, string]> = [
  [/^(?:cups?|c)$/i, 'cups'],
  [/^(?:tbsps?|tbs|tbl|tablespoons?|T)$/, 'tbsp'],
  [/^(?:tablespoons?|tbsps?|tbs|tbl)$/i, 'tbsp'],
  [/^(?:tsps?|teaspoons?|t)$/i, 'tsp'],
  [/^(?:oz|ounces?)$/i, 'oz'],
  [/^(?:lbs?|pounds?)$/i, 'lbs'],
  [/^(?:g|grams?)$/i, 'grams'],
  [/^(?:kgs?|kilograms?)$/i, 'kg'],
  [/^(?:ml|mls|milliliters?|millilitres?)$/i, 'ml'],
  [/^(?:l|liters?|litres?)$/i, 'liters'],
  [/^(?:cloves?)$/i, 'cloves'],
  [/^(?:cans?|tins?)$/i, 'cans'],
  [/^(?:slices?)$/i, 'slices'],
  [/^(?:pieces?|pcs?)$/i, 'pieces'],
  [/^(?:pinch(?:es)?)$/i, 'pinch'],
]

const OTHER_UNITS =
  /^(?:sticks?|jars?|packages?|pkgs?|packets?|bags?|boxes|box|bottles?|dash(?:es)?|bunch(?:es)?|sprigs?|heads?|stalks?|handfuls?|dozen|pints?|quarts?|gallons?|fillets?|sheets?)$/i

const QTY = /^(\d+\s+\d+\/\d+|\d+\/\d+|\d+(?:\.\d+)?)(?:\s*(?:-|to)\s*(\d+\s+\d+\/\d+|\d+\/\d+|\d+(?:\.\d+)?))?(?=\s|\(|$)/

function normalizeFractions(s: string): string {
  return s
    .replace(/⁄/g, '/')
    .replace(/(\d)\s?([¼½¾⅓⅔⅛-⅞])/g, (_m, d: string, f: string) => `${d} ${FRACTION_MAP[f]}`)
    .replace(/[¼½¾⅓⅔⅛-⅞]/g, (f) => FRACTION_MAP[f])
}

function mapUnit(word: string): string | undefined {
  const bare = word.replace(/\.$/, '')
  for (const [re, unit] of UNIT_MAP) if (re.test(bare)) return unit
  if (OTHER_UNITS.test(bare)) return bare.toLowerCase()
  return undefined
}

export function splitIngredientLine(line: string): SplitIngredient {
  const text = normalizeFractions((line ?? '').toString()).replace(/\s+/g, ' ').trim()
  const q = text.match(QTY)
  if (!q) return { quantity: '', unit: '', item: text }

  const quantity = q[2] ? `${q[1]}-${q[2]}` : q[1]
  let rest = text.slice(q[0].length).trim()

  // "2 (14 oz) cans tomatoes": keep the can size in the item text.
  let sizeNote = ''
  const paren = rest.match(/^\(([^)]*)\)\s*/)
  if (paren) {
    sizeNote = `(${paren[1]})`
    rest = rest.slice(paren[0].length)
  }

  let unit = ''
  const word = rest.match(/^([A-Za-z]+\.?)(?=\s|$)/)
  if (word) {
    const mapped = mapUnit(word[1])
    // A lone "c", "t" or "T" or "g" is only a unit when more text follows.
    if (mapped && rest.slice(word[0].length).trim()) {
      unit = mapped
      rest = rest.slice(word[0].length).trim()
    }
  }
  rest = rest.replace(/^of\s+/i, '')
  const item = [sizeNote, rest].filter(Boolean).join(' ').trim()
  if (!item) return { quantity: '', unit: '', item: text }
  return { quantity, unit, item }
}
