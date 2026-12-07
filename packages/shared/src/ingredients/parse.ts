/**
 * Parse one free-text ingredient line ("2 (14 oz) cans diced tomatoes,
 * drained") into an amount, a canonical unit, a clean name and a note.
 *
 * Rules worth knowing:
 *
 * - Quantities: integers, decimals (1.5, .5, 1,5), fractions (1/2), mixed
 *   numbers (1 1/2, 1-1/2), unicode fractions (½, 1½), number words (one to
 *   twelve, a, an, half, a couple of) and "dozen".
 * - Ranges ("2-3", "2 to 3", "2 or 3"): quantity is the LOWER bound, the
 *   upper bound is in quantityMax and the range text is kept in the note.
 *   The lower bound is what a recipe minimally needs, so it is the one used
 *   when checking whether the pantry already covers a line.
 * - Packs: "2 (14 oz) cans", "2 14-oz cans", "1 can (14 oz)" and
 *   "2 x 400g tins" multiply out to 28 oz / 800 g; the pack text goes to the
 *   note.
 * - "1 cup plus 2 tbsp" adds up within a unit family.
 * - Everything after the first comma (outside parentheses), the contents of
 *   parentheses, prep and size words (chopped, fresh, large...), and phrases
 *   such as "to taste", "for serving" and "or margarine" go to the note.
 * - optional is true when the line says "optional" anywhere.
 * - It never throws. A line with no recognisable quantity keeps its whole
 *   cleaned text as the item with quantity null; a line with nothing usable
 *   is returned with the raw text as the item.
 *
 * All regexes are sticky or anchored and have no nested quantifiers, so the
 * work is linear in the line length (see the adversarial tests).
 */
import { normalizeIngredientName, singularizeWord, splitDescriptors, trimConnectives, DESCRIPTORS } from './normalize'
import type { CanonicalUnit, ParseOptions, ParsedIngredient } from './types'
import { canonicalUnit, convertQuantity, formatQuantity, unitFamily } from './units'

const VULGAR_FRACTION = /[¼-¾⅐-⅞]/g

function prepare(line: string): string {
  return line
    .replace(VULGAR_FRACTION, (f) => ` ${f.normalize('NFKC').replace('⁄', '/')} `)
    .replace(/⁄/g, '/')
    .replace(/[‐-―−]/g, '-')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^(?:[^\p{L}\p{N}(.]|\.(?!\d))+/u, '')
}

/** Repair OCR misreads of the leading quantity (see ParseOptions.ocrRepair). */
function ocrRepair(s: string): string {
  let out = s
  // "l/2 cup" -> "1/2 cup"; "l 1/2 cups" / "I cup" -> "1 ..." when a number or unit follows.
  const lead = /^[lI|](?=\/\d)/.exec(out)
  if (lead) out = `1${out.slice(1)}`
  else {
    const m = /^[lI|] (\S+)/.exec(out)
    if (m && (/^\d/.test(m[1]) || canonicalUnit(m[1]) !== null)) out = `1${out.slice(1)}`
  }
  // "1O oz" -> "10 oz": a letter O inside the first numeric token.
  const first = /^\d[\dOo]*(?=\s|$)/.exec(out)
  if (first) out = first[0].replace(/[Oo]/g, '0') + out.slice(first[0].length)
  return out
}

// ---------------------------------------------------------------------------
// Amounts

interface Amount {
  value: number
  max?: number
  start: number
  end: number
}

const NUMBER_WORDS: Record<string, number> = {
  a: 1, an: 1, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7,
  eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12, half: 0.5,
}

const WORD_RE = /(a couple of|a couple|couple of|[a-z]+)\b/iy
const NUM_RE = /(\d+)(?: (\d+)\/(\d+)|-(\d+)\/(\d+)|\/(\d+)|([.,])(\d+))?|\.(\d+)/y
const RANGE_SEP_RE = / ?(?:-|to|or) ?/iy
const SPACE_RE = / */y

function skipSpaces(s: string, pos: number): number {
  SPACE_RE.lastIndex = pos
  SPACE_RE.exec(s)
  return SPACE_RE.lastIndex
}

function finite(n: number): number | null {
  return Number.isFinite(n) && n >= 0 ? n : null
}

/** One number at pos (no range, no lookahead check). */
function readNumber(s: string, pos: number): { value: number; end: number } | null {
  NUM_RE.lastIndex = pos
  const m = NUM_RE.exec(s)
  if (!m) return null
  let value: number | null
  if (m[9] !== undefined) value = finite(Number(`0.${m[9]}`))
  else {
    const whole = Number(m[1])
    if (m[2] !== undefined) value = finite(whole + Number(m[2]) / Number(m[3]))
    else if (m[4] !== undefined) {
      const n = Number(m[4])
      const d = Number(m[5])
      // "1-1/2" is a mixed number; "1-3/2" is not, so stop after the 1 (a range follows).
      if (n < d) value = finite(whole + n / d)
      else return { value: whole, end: pos + m[1].length }
    } else if (m[6] !== undefined) value = finite(whole / Number(m[6]))
    else if (m[7] !== undefined) {
      // "1,5" decimal comma; "1,000" thousands separator.
      if (m[7] === ',' && m[8].length === 3) value = finite(Number(`${m[1]}${m[8]}`))
      else value = finite(Number(`${m[1]}.${m[8]}`))
    } else value = finite(whole)
  }
  if (value === null) return null
  return { value, end: NUM_RE.lastIndex }
}

/** True when what follows an amount at pos lets it be a quantity. */
function amountBoundary(s: string, pos: number): boolean {
  if (pos >= s.length) return true
  const c = s[pos]
  if (c === ' ' || c === '(' || c === '-') return true
  if (/\p{L}/u.test(c)) {
    // Glued unit ("400g", "2tbsp") or multiplier ("2x").
    const w = /\p{L}+/uy
    w.lastIndex = pos
    const word = w.exec(s)![0]
    return canonicalUnit(word) !== null || word === 'x' || word === 'X'
  }
  return false
}

function readAmount(s: string, pos: number): Amount | null {
  const start = skipSpaces(s, pos)
  let first: { value: number; end: number } | null = null
  WORD_RE.lastIndex = start
  const wm = WORD_RE.exec(s)
  // A number word must stand alone: "half-and-half" is not half of anything.
  if (wm && (s[WORD_RE.lastIndex] === undefined || s[WORD_RE.lastIndex] === ' ')) {
    const word = wm[1].toLowerCase()
    if (word.startsWith('a couple') || word === 'couple of') first = { value: 2, end: WORD_RE.lastIndex }
    else if (word in NUMBER_WORDS) {
      first = { value: NUMBER_WORDS[word], end: WORD_RE.lastIndex }
      // "half a cup", "half an onion"
      if (word === 'half') {
        const art = / (?:a|an)\b/iy
        art.lastIndex = first.end
        if (art.exec(s)) first.end = art.lastIndex
      }
      // A bare article must be followed by more text to count as "1".
      if ((word === 'a' || word === 'an') && first.end >= s.length) return null
      // "a few" is not an amount.
      if (word === 'a' && /^ few\b/i.test(s.slice(first.end, first.end + 5))) return null
    } else return null
  } else {
    first = readNumber(s, start)
    if (!first || !amountBoundary(s, first.end)) return null
  }
  let end = first.end
  let max: number | undefined
  RANGE_SEP_RE.lastIndex = end
  if (RANGE_SEP_RE.exec(s)) {
    const second = readNumber(s, RANGE_SEP_RE.lastIndex)
    if (second && amountBoundary(s, second.end) && second.value > first.value) {
      max = second.value
      end = second.end
    }
  }
  let value = first.value
  // "1 dozen eggs", "a dozen"
  const dozen = / ?dozen\b/iy
  dozen.lastIndex = end
  if (dozen.exec(s)) {
    value *= 12
    if (max !== undefined) max *= 12
    end = dozen.lastIndex
  }
  return { value, max, start, end }
}

// ---------------------------------------------------------------------------
// Units

interface UnitMatch {
  unit: CanonicalUnit
  end: number
  text: string
}

const FL_OZ_RE = /(?:fl\.? ?oz\.?|fluid ounces?|fl\.? ounces?)(?!\p{L})/iuy
const UNIT_WORD_RE = /(\p{L}+)(\.)?/uy

function readUnit(s: string, pos: number, allowHyphen = false): UnitMatch | null {
  let p = skipSpaces(s, pos)
  if (allowHyphen && s[p] === '-') p = skipSpaces(s, p + 1)
  FL_OZ_RE.lastIndex = p
  const fl = FL_OZ_RE.exec(s)
  if (fl) return { unit: 'fl oz', end: FL_OZ_RE.lastIndex, text: fl[0] }
  UNIT_WORD_RE.lastIndex = p
  const m = UNIT_WORD_RE.exec(s)
  if (!m) return null
  const unit = canonicalUnit(m[1])
  if (!unit) return null
  return { unit, end: m[2] ? UNIT_WORD_RE.lastIndex : p + m[1].length, text: m[1] }
}

/** Words allowed between an amount and its unit ("1 heaping tbsp", "1 large can"). */
const PRE_UNIT = new Set([
  'large', 'small', 'medium', 'heaping', 'heaped', 'scant', 'level', 'generous',
  'rounded', 'good', 'big', 'full', 'extra-large', 'thick', 'thin', 'extra',
])
const INCH_RE = /^\d+(?:[./]\d+)?-?(?:inch|inches|in|cm)$/

function readModifiedUnit(s: string, pos: number): { unit: UnitMatch; modifiers: string[] } | null {
  const direct = readUnit(s, pos, true)
  if (direct) return { unit: direct, modifiers: [] }
  const modifiers: string[] = []
  let p = pos
  for (let k = 0; k < 2; k++) {
    const w = /\s*(\S+)/y
    w.lastIndex = p
    const m = w.exec(s)
    if (!m) return null
    const word = m[1].toLowerCase()
    if (!PRE_UNIT.has(word) && !INCH_RE.test(word)) return null
    modifiers.push(word)
    p = w.lastIndex
    const u = readUnit(s, p)
    if (u) return { unit: u, modifiers }
  }
  return null
}

function isMeasure(unit: CanonicalUnit): boolean {
  const f = unitFamily(unit)
  return f === 'volume' || f === 'weight'
}

/** "(14 oz)" / "(14-ounce)" / "(400g)" at pos: a pack size. */
function readParenSize(s: string, pos: number): { value: number; unit: CanonicalUnit; end: number } | null {
  const p = skipSpaces(s, pos)
  if (s[p] !== '(') return null
  const close = s.indexOf(')', p)
  if (close < 0 || close - p > 40) return null
  const inner = s.slice(p + 1, close).trim()
  const amt = readAmount(inner, 0)
  if (!amt) return null
  const u = readUnit(inner, amt.end, true)
  if (!u || !isMeasure(u.unit)) return null
  const rest = inner.slice(u.end).trim().toLowerCase()
  if (rest && !/^(?:each|ea\.?|can|jar|package|pkg\.?|tin|bag|box|bottle|size)$/.test(rest)) return null
  return { value: amt.value, unit: u.unit, end: close + 1 }
}

/** A count unit that is a container a size can apply to. */
const CONTAINERS = new Set<CanonicalUnit>(['can', 'jar', 'package', 'bag', 'box', 'bottle', 'stick'])

/** After the amount: a pack size ("(14 oz) cans", "14-oz cans", "x 400g tins"). */
function readPack(s: string, pos: number): { value: number; unit: CanonicalUnit; end: number } | null {
  const paren = readParenSize(s, pos)
  if (paren) {
    const c = readUnit(s, paren.end)
    const end = c && CONTAINERS.has(c.unit) ? c.end : paren.end
    return { ...paren, end }
  }
  let p = skipSpaces(s, pos)
  const x = /[x×] ?/iy
  x.lastIndex = p
  const multiplied = x.exec(s) !== null
  if (multiplied) p = x.lastIndex
  const amt = readAmount(s, p)
  if (!amt || /^(?:a|an|one|half)\b/i.test(s.slice(amt.start, amt.start + 4))) return null
  const u = readUnit(s, amt.end, true)
  if (!u || !isMeasure(u.unit)) return null
  const c = readUnit(s, u.end)
  if (c && CONTAINERS.has(c.unit)) return { value: amt.value, unit: u.unit, end: c.end }
  return multiplied ? { value: amt.value, unit: u.unit, end: u.end } : null
}

// ---------------------------------------------------------------------------
// Name

/** Split at the first comma outside parentheses; linear. */
function splitComma(s: string): [string, string] {
  let depth = 0
  for (let i = 0; i < s.length; i++) {
    const c = s[i]
    if (c === '(' || c === '[') depth++
    else if ((c === ')' || c === ']') && depth > 0) depth--
    else if (c === ',' && depth === 0) return [s.slice(0, i), s.slice(i + 1).trim()]
  }
  return [s, '']
}

/** Remove parenthesised text (nesting-aware, unclosed runs to the end); linear. */
function extractParens(s: string): { text: string; notes: string[] } {
  let depth = 0
  let text = ''
  let buf = ''
  const notes: string[] = []
  for (let i = 0; i < s.length; i++) {
    const c = s[i]
    if (c === '(' || c === '[') {
      if (depth > 0) buf += ' '
      depth++
    } else if ((c === ')' || c === ']') && depth > 0) {
      depth--
      if (depth === 0) {
        if (buf.trim()) notes.push(buf.trim().replace(/\s+/g, ' '))
        buf = ''
        text += ' '
      } else buf += ' '
    } else if (depth > 0) buf += c
    else text += c
  }
  if (buf.trim()) notes.push(buf.trim().replace(/\s+/g, ' '))
  return { text, notes }
}

/** Phrases that end the name; the phrase and the rest go to the note. */
const CUT_PHRASES = [
  ' to taste', ' for serving', ' to serve', ' for garnish', ' to garnish',
  ' for decoration', ' for dusting', ' for frying', ' for greasing', ' for brushing',
  ' for drizzling', ' plus more', ' plus extra', ' as needed', ' if needed',
  ' at room temperature', ' cut into', ' cut in ', ' such as', ' or more',
  ' or to taste', ' or as needed', ' or ', ' - ',
]

/** One name word with stray symbols removed; '' when it has no letter or digit. */
function cleanToken(t: string): string {
  const c = t
    .replace(/[^\p{L}\p{N}'’&%./-]/gu, '')
    .replace(/^[^\p{L}\p{N}]+/u, '')
    .replace(/[^\p{L}\p{N}%]+$/u, '')
  return /[\p{L}\p{N}]/u.test(c) ? c : ''
}

/** Lowercase name text made of cleaned words. */
function cleanName(text: string): string {
  return text.toLowerCase().split(' ').map(cleanToken).filter(Boolean).join(' ')
}

function isDescriptorToken(t: string): boolean {
  if (INCH_RE.test(t)) return true
  if (!t.includes('-')) return false
  const parts = t.split('-').filter(Boolean)
  return parts.length > 0 && parts.every((p) => DESCRIPTORS.has(p))
}

/**
 * Name words with prep and size words split off. words is empty when
 * nothing but descriptors and connectives remain.
 */
function processName(text: string): { words: string[]; dropped: string[] } {
  const tokens = cleanName(text).split(' ').filter(Boolean)
  const hyphenDropped: string[] = []
  const rest: string[] = []
  for (const t of tokens) (isDescriptorToken(t) ? hyphenDropped : rest).push(t)
  const { kept, dropped } = splitDescriptors(rest)
  const words = trimConnectives(kept)
  if (words.length === 0 || words.every((w) => CONNECTIVES.has(w))) return { words: [], dropped: [] }
  return { words, dropped: [...hyphenDropped, ...dropped] }
}

const CONNECTIVES = new Set(['and', 'or', 'of', 'plus', 'with', '&', 'a', 'an', 'the'])

/** Trailing words that are really the unit ("3 garlic cloves"). */
const TRAILING_UNITS = new Set<CanonicalUnit>(['clove', 'stalk', 'sprig'])

// ---------------------------------------------------------------------------

function blank(raw: string): ParsedIngredient {
  return { quantity: null, unit: null, item: raw.trim(), raw }
}

/** Parse one ingredient line. Never throws. */
export function parseIngredientLine(line: unknown, options: ParseOptions = {}): ParsedIngredient {
  let raw: string
  try {
    raw = typeof line === 'string' ? line : line === null || line === undefined ? '' : String(line)
  } catch {
    raw = ''
  }
  try {
    return parse(raw, options)
  } catch {
    return blank(raw)
  }
}

function parse(raw: string, options: ParseOptions): ParsedIngredient {
  let s = prepare(raw)
  if (options.ocrRepair) s = ocrRepair(s)
  if (!s) return blank(raw)

  const lead: string[] = []
  let pos = 0

  // "Juice of 1 lemon", "zest of 2 limes": the fruit is the ingredient.
  const juice = /(?:the )?((?:finely )?(?:grated )?(?:juice and zest|zest and juice|juice|zest)) of /iy
  const jm = juice.exec(s)
  if (jm) {
    lead.push(jm[1].toLowerCase())
    pos = juice.lastIndex
  }
  // "Optional: 1 tsp chili flakes", "For the sauce: 2 tbsp miso": a leading label.
  const label = /([\p{L} ]{1,30}): ?/uy
  const lm = label.exec(s)
  if (lm) {
    lead.push(lm[1].trim().toLowerCase())
    pos = label.lastIndex
  }
  const about = /(?:about|approx\.?|approximately|around|roughly|~) ?(?=[\d.])/iy
  about.lastIndex = pos
  if (about.exec(s)) {
    lead.push('about')
    pos = about.lastIndex
  }

  let quantity: number | null = null
  let quantityMax: number | undefined
  let unit: CanonicalUnit | null = null
  let unitText = ''
  let packNote = ''
  let rangeNote = ''
  const modifierNotes: string[] = []

  const amount = readAmount(s, pos)
  if (amount) {
    quantity = amount.value
    quantityMax = amount.max
    if (amount.max !== undefined) rangeNote = s.slice(amount.start, amount.end).trim()
    pos = amount.end
    const pack = readPack(s, pos)
    if (pack) {
      quantity = amount.value * pack.value
      if (quantityMax !== undefined) quantityMax *= pack.value
      unit = pack.unit
      packNote = s.slice(amount.start, pack.end).trim()
      pos = pack.end
    } else {
      let mu = readModifiedUnit(s, pos)
      // "1 (2-inch) piece ginger": a non-size parenthesis between amount and unit.
      if (!mu) {
        const p = skipSpaces(s, pos)
        const close = s[p] === '(' ? s.indexOf(')', p) : -1
        if (close > p && close - p <= 40) {
          const after = readModifiedUnit(s, close + 1)
          if (after) {
            mu = { unit: after.unit, modifiers: [s.slice(p + 1, close).trim(), ...after.modifiers].filter(Boolean) }
          }
        }
      }
      if (mu) {
        unit = mu.unit.unit
        unitText = mu.unit.text
        modifierNotes.push(...mu.modifiers)
        pos = mu.unit.end
        // "14 oz can tomatoes": the container word belongs to the size.
        if (isMeasure(unit) && mu.modifiers.length === 0) {
          const c = readUnit(s, pos)
          if (c && CONTAINERS.has(c.unit)) {
            packNote = s.slice(amount.start, c.end).trim()
            pos = c.end
          }
        }
        // "1 can (14 oz) tomatoes"
        if (CONTAINERS.has(unit)) {
          const size = readParenSize(s, pos)
          if (size) {
            quantity = amount.value * size.value
            if (quantityMax !== undefined) quantityMax *= size.value
            unit = size.unit
            unitText = ''
            packNote = s.slice(amount.start, size.end).trim()
            pos = size.end
          }
        }
        // "1 cup plus 2 tbsp"
        const plus = / ?(?:plus|\+) ?/iy
        plus.lastIndex = pos
        if (unit !== null && isMeasure(unit) && plus.exec(s)) {
          const amt2 = readAmount(s, plus.lastIndex)
          const u2 = amt2 ? readUnit(s, amt2.end) : null
          const add = amt2 && u2 ? convertQuantity(amt2.value, u2.unit, unit) : null
          if (amt2 && u2 && add !== null) {
            quantity += add
            if (quantityMax !== undefined) quantityMax += add
            pos = u2.end
          }
        }
      }
    }
  } else if (readParenSize(s, pos)) {
    // "(14 oz) can tomatoes": one pack.
    const size = readParenSize(s, pos)!
    const c = readUnit(s, size.end)
    quantity = size.value
    unit = size.unit
    packNote = s.slice(skipSpaces(s, pos), c && CONTAINERS.has(c.unit) ? c.end : size.end).trim()
    pos = c && CONTAINERS.has(c.unit) ? c.end : size.end
  } else {
    // "Pinch of salt", "Handful of spinach": the unit word alone means one.
    const u = readUnit(s, pos)
    const of = / of /iy
    if (u && unitFamily(u.unit) === 'count') {
      of.lastIndex = u.end
      if (of.exec(s)) {
        quantity = 1
        unit = u.unit
        unitText = u.text
        pos = u.end
      }
    }
  }

  // Skip "of" and an article after the amount ("2 cups of flour", "1/2 a lemon").
  if (quantity !== null) {
    const of = / ?(?:of|a|an)(?= )/iy
    of.lastIndex = pos
    if (of.exec(s)) pos = of.lastIndex
  }

  // --- Name and note
  const [headRaw, tail] = splitComma(s.slice(pos))
  const { text: headText, notes: parenNotes } = extractParens(headRaw)
  let head = headText.replace(/\s+/g, ' ').trim()

  let cutNote = ''
  const lowerHead = ` ${head.toLowerCase()} `
  let cut = -1
  for (const phrase of CUT_PHRASES) {
    const i = lowerHead.indexOf(phrase)
    if (i >= 0 && (cut < 0 || i < cut)) cut = i
  }
  if (cut >= 0) {
    // lowerHead has a leading space, so index i in it is i - 1 in head.
    const at = Math.max(0, cut - 1)
    cutNote = head.slice(at).trim().replace(/^-\s*/, '')
    head = head.slice(0, at).trim()
  }

  const name = processName(head)
  let nameWords = name.words
  let descriptorNote = [...modifierNotes, ...name.dropped].join(' ')

  // "3 garlic cloves" -> 3 clove garlic
  if (quantity !== null && unit === null && nameWords.length >= 2) {
    const last = canonicalUnit(singularizeWord(nameWords[nameWords.length - 1]))
    // ...but "whole cloves" and "ground cloves" are the spice.
    const before = nameWords[nameWords.length - 2]
    if (last !== null && TRAILING_UNITS.has(last) && !(nameWords.length === 2 && (before === 'whole' || before === 'ground'))) {
      unit = last
      nameWords = nameWords.slice(0, -1)
    }
  }

  let item = nameWords.join(' ')
  let tailNote = tail
  let parenNote = parenNotes.join(', ')
  if (!item) {
    // Nothing left for a name: borrow from what would have been the note.
    const borrow = (text: string): boolean => {
      const n = processName(text)
      if (!n.words.length) return false
      item = n.words.join(' ')
      if (n.dropped.length) descriptorNote = [descriptorNote, ...n.dropped].filter(Boolean).join(' ')
      return true
    }
    if (borrow(tail)) tailNote = ''
    else if (borrow(parenNote)) parenNote = ''
    else if ((item = descriptorNote)) descriptorNote = ''
    else if (borrow(cutNote)) cutNote = ''
    else if ((item = cleanName(unitText))) unit = null
  }
  if (!item) return blank(raw)

  const note = [...lead, packNote, packNote ? '' : rangeNote, descriptorNote, parenNote, cutNote, tailNote]
    .map((n) => n.trim())
    .filter((n) => /[\p{L}\p{N}]/u.test(n))
    .join(', ')

  const out: ParsedIngredient = { quantity, unit, item, raw }
  if (note) out.note = note
  if (/\boptional\b/i.test(raw)) out.optional = true
  if (quantityMax !== undefined) out.quantityMax = quantityMax
  return out
}

/** A stored recipe ingredient: free text in item (mobile) or structured fields (web, imports). */
export interface IngredientInput {
  item?: unknown
  quantity?: unknown
  unit?: unknown
}

/** Unit field values that mean "a count" rather than a unit. */
const COUNT_WORDS = new Set(['whole', 'each', 'ea', 'ea.', 'count', 'item', 'items', 'x'])

/**
 * Parse a stored ingredient. Strings are parsed as lines; objects have their
 * quantity, unit and item joined into one line first, so the mobile shape
 * ({item: '2 cups flour', quantity: '', unit: ''}) and the structured web
 * shape ({item: 'flour', quantity: '2', unit: 'cups'}) parse the same.
 * raw is the joined line.
 */
export function parseRecipeIngredient(input: IngredientInput | string | null | undefined, options?: ParseOptions): ParsedIngredient {
  if (typeof input === 'string' || input === null || input === undefined || typeof input !== 'object') {
    return parseIngredientLine(input, options)
  }
  const str = (v: unknown) => (typeof v === 'string' ? v.trim() : typeof v === 'number' && Number.isFinite(v) ? String(v) : '')
  const quantity = str(input.quantity)
  let unit = str(input.unit)
  if (COUNT_WORDS.has(unit.toLowerCase())) unit = ''
  const line = [quantity, unit, str(input.item)].filter(Boolean).join(' ')
  return parseIngredientLine(line, options)
}

/**
 * The stable key of an ingredient for pantry matching and grocery merging:
 * the line is parsed, then its item normalised (singular, synonyms, no prep
 * words). For a plain name with no amount, commas or parentheses this equals
 * normalizeIngredientName(name), which is also the pantry name_key.
 *
 *   ingredientKey('3 scallions, thinly sliced') === 'green onion'
 *   ingredientKey({ item: 'Tomatoes', quantity: '2', unit: '' }) === 'tomato'
 */
export function ingredientKey(input: IngredientInput | string | null | undefined): string {
  return normalizeIngredientName(parseRecipeIngredient(input).item)
}

/**
 * The parsed line written back as text: "1 1/8 cups flour, sifted". Ranges
 * print their lower bound (the range text stays in the note). Parsing the
 * result gives the same item and unit and, after one round, a stable line.
 */
export function formatIngredient(p: Pick<ParsedIngredient, 'quantity' | 'unit' | 'item' | 'note'>): string {
  const head = [formatQuantity(p.quantity, p.unit), p.item].filter(Boolean).join(' ')
  return p.note ? `${head}, ${p.note}` : head
}
