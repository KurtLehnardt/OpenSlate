/**
 * Parse one free-text ingredient line ("2 (14 oz) cans diced tomatoes,
 * drained") into an amount, a canonical unit, a clean name and a note.
 * See README.md in this folder for the full rules; the main ones:
 *
 * - Quantities: integers, decimals (1.5, .5, 1,5), fractions (1/2), mixed
 *   numbers (1 1/2, 1-1/2), unicode fractions (½, 1½), number words (one to
 *   twelve, a, an, half, a couple of) and "dozen". Number words count only
 *   at the start of a line and not in a protected name ("half and half",
 *   "five spice powder", "seven grain bread"). A comma followed by exactly
 *   three digits is a thousands separator (1,250 g = 1250 g); followed by
 *   one or two digits it is a decimal comma (1,5 kg = 1.5 kg).
 * - Ranges ("2-3", "2 to 3", "2 or 3"): quantity is the LOWER bound, the
 *   upper bound is in quantityMax and the range text is kept in the note.
 *   The lower bound is what a recipe minimally needs, so it is the one used
 *   when checking whether the pantry already covers a line.
 * - Packs: "2 (14 oz) cans", "2 14-oz cans", "1 can (14 oz)" and
 *   "2 x 400g tins" multiply out to 28 oz / 800 g; the pack text goes to the
 *   note.
 * - Compound amounts add up within a unit family: "1 cup plus 2 tbsp",
 *   "1 lb 4 oz", "1 cup + 1 tbsp + 1 tsp".
 * - Dual units ("200g/7oz", "1 cup (240ml)"): the first amount is used and
 *   the alternative goes to the note.
 * - Vague amounts ("a little", "a splash of", "a knob of", "some", "a few
 *   sprigs of") give quantity null and go to the note.
 * - Multipliers: "2x eggs" and "eggs x2" are 2 eggs.
 * - Everything after the first comma (outside parentheses), the contents of
 *   parentheses, prep and size words (chopped, large, melted...), and phrases
 *   such as "to taste", "for serving" and "or margarine" go to the note.
 *   Words that change the product (ground, crushed, diced, shredded, dried,
 *   fresh before a herb...) stay in the item.
 * - optional is true when the line says "optional" anywhere.
 * - Only the first MAX_LINE_LENGTH (1000) characters are parsed; raw always
 *   keeps the whole line.
 * - It never throws. A line with no recognisable quantity keeps its whole
 *   cleaned text as the item with quantity null; a line with nothing usable
 *   is returned with the (capped, trimmed) raw text as the item.
 *
 * Linear time: every regex is sticky or anchored at the start, none has a
 * quantified class anchored only at the end or a nested quantifier, and
 * trimming, parentheses and commas are handled with character loops (see
 * the adversarial tests, run at 10 KB and 100 KB).
 */
import {
  CONNECTIVES,
  FRESH_HERBS,
  GROUND_DEFAULT_SPICES,
  ingredientStorageKey,
  isPrepCompound,
  normalizeIngredientName,
  singularizeWord,
  splitPrepWords,
  trimConnectives,
} from './normalize'
import type { CanonicalUnit, ParseOptions, ParsedIngredient } from './types'
import { canonicalUnit, convertQuantity, formatQuantity, unitFamily } from './units'

export const MAX_LINE_LENGTH = 1000

const VULGAR_FRACTION = /[\u00BC-\u00BE\u2150-\u215E]/g

function isWordChar(c: string | undefined): boolean {
  return c !== undefined && /[\p{L}\p{N}]/u.test(c)
}

function prepare(line: string): string {
  return line
    .slice(0, MAX_LINE_LENGTH)
    .replace(VULGAR_FRACTION, (f) => ` ${f.normalize('NFKC').replace('\u2044', '/')} `)
    .replace(/\u2044/g, '/')
    .replace(/[\u2010-\u2015\u2212]/g, '-')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^(?:[^\p{L}\p{N}(.]|\.(?!\d))+/u, '')
}

/** Repair OCR misreads of the leading quantity (see ParseOptions.ocrRepair). */
function ocrRepair(s: string): string {
  let out = s
  // "l/2 cup" -> "1/2 cup"; "l 1/2 cups" / "I cup" -> "1 ..." when a number or unit follows.
  if (/^[lI|](?=\/\d)/.test(out)) out = `1${out.slice(1)}`
  else {
    const m = /^[lI|] ([^ ]{1,20})/.exec(out)
    if (m && (/^\d/.test(m[1]) || canonicalUnit(m[1]) !== null)) out = `1${out.slice(1)}`
  }
  // "1O oz" -> "10 oz": a letter O inside the first numeric token (short tokens only).
  const first = /^\d[\dOo]{0,6}(?= |$)/.exec(out)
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

const WORD_RE = /(a couple of|a couple|couple of|[a-z]{1,12})\b/iy

/**
 * Names that start with a number word but are not amounts. A number word is
 * an amount only at the start of the line and not before one of these, nor
 * before "and", "or" or "of" ("half and half").
 */
const PROTECTED_LEADS = [
  'half and half', 'half-and-half', 'half & half', 'five spice', 'five-spice',
  'seven grain', 'seven-grain', 'three bean', 'four cheese', 'three cheese',
  'one pot', 'seven up', 'half moon', 'twelve grain', 'nine grain',
]
const NUM_RE = /(\d+)(?: (\d+)\/(\d+)|-(\d+)\/(\d+)|\/(\d+)|([.,])(\d+))?|\.(\d+)/y
const RANGE_SEP_RE = / ?(?:-|to|or) ?/iy
const SPACE_RE = / */y

function skipSpaces(s: string, pos: number): number {
  SPACE_RE.lastIndex = pos
  SPACE_RE.exec(s)
  return SPACE_RE.lastIndex
}

/** Largest quantity accepted; anything bigger is not an amount (and could print in exponent form). */
const MAX_QUANTITY = 1e9

function finite(n: number): number | null {
  return Number.isFinite(n) && n >= 0 && n < MAX_QUANTITY ? n : null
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
    // Glued "9fl oz"
    FL_OZ_RE.lastIndex = pos
    if (FL_OZ_RE.exec(s)) return true
    // Glued unit ("400g", "2tbsp") or multiplier ("2x").
    const w = /\p{L}{1,20}/uy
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
    else if (Object.prototype.hasOwnProperty.call(NUMBER_WORDS, word)) {
      const ahead = s.slice(start, start + 16).toLowerCase()
      for (const p of PROTECTED_LEADS) if (ahead.startsWith(p) && !isWordChar(ahead[p.length])) return null
      if (word !== 'a' && word !== 'an' && /^ (?:and|or|of|&)(?: |$)/i.test(s.slice(WORD_RE.lastIndex, WORD_RE.lastIndex + 5))) return null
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
const UNIT_WORD_RE = /(\p{L}{1,20})(\.)?(?!\p{L})/uy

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
const INCH_RE = /^\d{1,3}(?:[./]\d{1,3})?-?(?:inch|inches|in|cm)$/

function isInchToken(t: string): boolean {
  return t.length <= 16 && INCH_RE.test(t)
}

function readModifiedUnit(s: string, pos: number): { unit: UnitMatch; modifiers: string[] } | null {
  const direct = readUnit(s, pos, true)
  if (direct) return { unit: direct, modifiers: [] }
  const modifiers: string[] = []
  let p = pos
  for (let k = 0; k < 2; k++) {
    const w = / ?([^ ]{1,20})(?= |$)/y
    w.lastIndex = p
    const m = w.exec(s)
    if (!m) return null
    const word = m[1].toLowerCase()
    if (!PRE_UNIT.has(word) && !isInchToken(word)) return null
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

/**
 * More amounts in the same unit family after pos ("plus 2 tbsp", "4 oz",
 * "+ 1 tsp"), up to four: the total in `unit` and where they end.
 */
function readCompound(s: string, pos: number, unit: CanonicalUnit): { added: number; end: number } {
  let added = 0
  let end = pos
  for (let k = 0; k < 4; k++) {
    const sep = / ?(?:(?:plus|\+|and) ?)?/iy
    sep.lastIndex = end
    sep.exec(s)
    const p2 = skipSpaces(s, sep.lastIndex)
    if (!/[\d.]/.test(s[p2] ?? '')) break
    const amt2 = readAmount(s, p2)
    const u2 = amt2 ? readUnit(s, amt2.end) : null
    const add = amt2 && u2 ? convertQuantity(amt2.value, u2.unit, unit) : null
    if (!amt2 || !u2 || add === null) break
    added += add
    end = u2.end
  }
  return { added, end }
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
  if (!amt || !/[\d.]/.test(s[amt.start] ?? '')) return null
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

const TOKEN_EXTRA = "'’&%./-"

/**
 * One name word with stray symbols removed; '' when it has no letter or
 * digit. Character loops, not trim regexes: a regex like /[^a-z]+$/ is
 * quadratic on a long run of symbols.
 */
function cleanToken(t: string): string {
  let c = ''
  let hasWord = false
  for (const ch of t) {
    if (isWordChar(ch)) {
      c += ch
      hasWord = true
    } else if (TOKEN_EXTRA.includes(ch)) c += ch
  }
  if (!hasWord) return ''
  let a = 0
  let b = c.length
  while (a < b && !isWordChar(c[a])) a++
  while (b > a && !isWordChar(c[b - 1]) && c[b - 1] !== '%') b--
  return c.slice(a, b)
}

/** Lowercase name text made of cleaned words. */
function cleanName(text: string): string {
  const out: string[] = []
  for (const t of text.toLowerCase().split(' ')) {
    const c = cleanToken(t)
    if (c) out.push(c)
  }
  return out.join(' ')
}

/**
 * Name words with prep and size words split off (see PREP_WORDS). words is
 * empty when nothing but prep words and connectives remain.
 */
function processName(text: string, keepForms = false): { words: string[]; dropped: string[] } {
  const tokens = cleanName(text).split(' ').filter(Boolean)
  const compoundDropped: string[] = []
  const rest: string[] = []
  for (const t of tokens) (isInchToken(t) || isPrepCompound(t) ? compoundDropped : rest).push(t)
  const { kept, dropped } = splitPrepWords(rest, keepForms)
  const words = trimConnectives(kept)
  if (words.length === 0 || words.every((w) => CONNECTIVES.has(w))) return { words: [], dropped: [] }
  return { words, dropped: [...compoundDropped, ...dropped] }
}

/** "Eggs x2", "eggs × 2": a trailing multiplier. Character scan from the end. */
function trailingMultiplier(head: string): { count: number; rest: string } | null {
  let i = head.length
  while (i > 0 && head[i - 1] === ' ') i--
  const digitsEnd = i
  while (i > 0 && i > digitsEnd - 4 && head[i - 1] >= '0' && head[i - 1] <= '9') i--
  if (i === digitsEnd || (i > 0 && head[i - 1] >= '0' && head[i - 1] <= '9')) return null
  const count = Number(head.slice(i, digitsEnd))
  if (i > 0 && head[i - 1] === ' ') i--
  const x = head[i - 1]
  if (x !== 'x' && x !== 'X' && x !== '×') return null
  i--
  if (i === 0 || head[i - 1] !== ' ' || count <= 0) return null
  return { count, rest: head.slice(0, i).trim() }
}

/** Vague amounts: no quantity, the phrase goes to the note. */
const VAGUE_RE =
  /(a little bit of|a little|a splash of|a splash|a knob of|a knob|a drizzle of|a drizzle|a squeeze of|a squeeze|a sprinkle of|a sprinkling of|a bit of|a few|some|several|a good amount of)(?= |$)/iy

/** Count units that mean "one" with no amount before them: "Pinch of salt" (but not "can of beans"). */
const LONE_UNITS = new Set<CanonicalUnit>(['pinch', 'dash', 'handful', 'sprig', 'bunch'])

/** Trailing words that are really the unit ("3 garlic cloves"). */
const TRAILING_UNITS = new Set<CanonicalUnit>(['clove', 'stalk', 'sprig'])

// ---------------------------------------------------------------------------

function blank(raw: string): ParsedIngredient {
  return { quantity: null, unit: null, item: raw.slice(0, MAX_LINE_LENGTH).trim(), raw }
}

/** Words and phrases that are never food, so they are a heading with or without markup or a colon. */
const HEADING_PHRASES: ReadonlySet<string> = new Set([
  'ingredients', 'optional', 'assembly', 'to serve', 'to garnish', 'to finish', 'to decorate', 'optional toppings', 'optional garnish',
  'dry ingredients', 'wet ingredients', 'sauce ingredients', 'for serving', 'for garnish',
])

const HEADING_MARK_START = /^\s*(?:#{1,6}(?=\s|$)|\*\*|__|-{2,}|={2,}|~~)/
const HEADING_MARK_END = /(?:\*\*|__|-{2,}|={2,}|~~)\s*$/

/**
 * True for a recipe's section heading that was typed in the ingredient list:
 * "For the sauce:", "**Sauce**", "## Dough", "-- Topping --", "To serve". Such a
 * line names a group of ingredients, not an ingredient, so it is never bought.
 *
 * It is deliberately narrow, because a real ingredient wrongly taken for a
 * heading would silently go missing from the shopping list. A line (with no
 * digit, and at least one letter) is a heading only when:
 *  - it has heading markup: `**x**`, `__x__`, `~~x~~`, `# x`, `-- x --`, `=== x ===`
 *    (a single bullet, `- Sauce` or `* Sauce`, is not markup); or
 *  - it starts with the word "for" and the rest is plain words ("For the
 *    sauce:", "For frying", "for the pan"), with or without a colon; or
 *  - it is a phrase that is never food: `to serve`, `to garnish`, `for serving`,
 *    `optional`, `ingredients`, `dry ingredients`, `assembly`...
 * So bare `Sauce`, `Dressing`, `Frosting`, `Dough`, `Glaze`, `Icing`, `Crust`,
 * `Batter`, `Marinade`, and `Sauce:`, `Salt:`, `Eggs:`, `Butter:`, `Water:`,
 * `Cheese:` are ingredients (a trailing colon is dropped from the item). A
 * line with an amount is never a heading ("1 cup sauce", "for the crust: 2
 * cups flour"). Never throws.
 */
export function isSectionHeader(line: unknown): boolean {
  if (typeof line !== 'string' || line.length > MAX_LINE_LENGTH) return false
  const core = line.replace(/^[\s#*\-=_~]+|[\s#*\-=_~]+$/g, '').replace(/[\s:]+$/, '')
  if (core === '' || /\d/.test(core) || !/\p{L}/u.test(core)) return false
  if (HEADING_MARK_START.test(line) || HEADING_MARK_END.test(line)) return true
  const lower = core.toLowerCase()
  return HEADING_PHRASES.has(lower) || /^for\s[\p{L}' -]+$/u.test(lower)
}

/** Parse one ingredient line. Never throws. */
export function parseIngredientLine(line: unknown, options: ParseOptions = {}): ParsedIngredient {
  let raw: string
  try {
    raw = typeof line === 'string' ? line : line === null || line === undefined ? '' : String(line)
  } catch {
    raw = ''
  }
  let out: ParsedIngredient
  try {
    out = parse(raw, options)
  } catch {
    out = blank(raw)
  }
  // "Salt:" and "Eggs:" are ingredients, not headings: the colon is not part of the name.
  if (out.item.endsWith(':')) {
    let end = out.item.length
    while (end > 0 && (out.item[end - 1] === ':' || out.item[end - 1] === ' ')) end--
    out = { ...out, item: out.item.slice(0, end) }
  }
  return out
}

function parse(raw: string, options: ParseOptions): ParsedIngredient {
  let s = prepare(raw)
  if (options.ocrRepair) s = ocrRepair(s)
  if (!s) return blank(raw)

  const lead: string[] = []
  let pos = 0

  // "1. 2 cups rice", "3) 1 onion", "2. Salt": a list number before the line.
  const numbering = /\d{1,2}[.)] /y
  if (numbering.exec(s) && (readAmount(s, numbering.lastIndex) || /[\p{L}(]/u.test(s[numbering.lastIndex] ?? ''))) {
    pos = numbering.lastIndex
  }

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
  let dualNote = ''
  const modifierNotes: string[] = []

  VAGUE_RE.lastIndex = pos
  const vague = VAGUE_RE.exec(s)
  const amount = vague ? null : readAmount(s, pos)
  if (vague) {
    // "a few sprigs of thyme": the unit belongs to the vague phrase.
    let end = VAGUE_RE.lastIndex
    const u = readUnit(s, end)
    if (u) end = u.end
    lead.push(s.slice(pos, end).replace(/ of$/i, '').trim().toLowerCase())
    pos = end
    const of = / of(?= )/iy
    of.lastIndex = pos
    if (of.exec(s)) pos = of.lastIndex
  } else if (amount) {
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
      // "2x eggs", "2 x eggs"
      const times = / ?[x×](?= )/iy
      times.lastIndex = pos
      if (times.exec(s)) pos = times.lastIndex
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
        // "1 cup plus 2 tbsp", "1 lb 4 oz", "1 cup + 1 tbsp + 1 tsp"
        if (isMeasure(unit)) {
          const more = readCompound(s, pos, unit)
          quantity += more.added
          if (quantityMax !== undefined) quantityMax += more.added
          pos = more.end
        }
        // "200g/7oz", "1kg/2lb 4oz": keep the first, note the alternative.
        const slash = / ?\/ ?/y
        slash.lastIndex = pos
        if (slash.exec(s)) {
          const alt = readAmount(s, slash.lastIndex)
          const altUnit = alt ? readUnit(s, alt.end, true) : null
          if (alt && altUnit) {
            const altEnd = isMeasure(altUnit.unit) ? readCompound(s, altUnit.end, altUnit.unit).end : altUnit.end
            dualNote = s.slice(alt.start, altEnd).trim()
            pos = altEnd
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
    if (u && LONE_UNITS.has(u.unit)) {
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
  if (quantity !== null && !vague) {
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

  // "Eggs x2"
  if (quantity === null) {
    const mult = trailingMultiplier(head)
    if (mult && mult.rest) {
      quantity = mult.count
      head = mult.rest
    }
  }

  // Canned goods: "1 (14 oz) can chopped tomatoes", "1 can sliced peaches" keep their form word.
  // The pack may also be in the comma tail, as formatIngredient writes it ("28 oz ..., 2 (14 oz) cans").
  const canned = unit === 'can' || /\b(?:cans?|tins?)\b/i.test(packNote) || /\b(?:cans?|tins?)\b/i.test(tail)
  const name = processName(head, canned)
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
      const n = processName(text, canned)
      if (!n.words.length) return false
      item = n.words.join(' ')
      if (n.dropped.length) descriptorNote = [descriptorNote, ...n.dropped].filter(Boolean).join(' ')
      return true
    }
    if (borrow(tail)) tailNote = ''
    else if (borrow(parenNote)) parenNote = ''
    else if ((item = descriptorNote)) descriptorNote = ''
    else if (borrow(cutNote)) cutNote = ''
    // "2 cloves" alone is the spice; "1 lb and 4 oz" alone has no name.
    else if (unit !== null && !isMeasure(unit) && (item = cleanName(unitText))) unit = null
  }
  // An amount with no name ("1 lb and 4 oz") keeps the amount and an empty item.
  if (!item && (quantity === null || unit === null)) return blank(raw)

  const note = [...lead, packNote, packNote ? '' : rangeNote, dualNote, descriptorNote, parenNote, cutNote, tailNote]
    .map((n) => n.trim())
    .filter((n) => /[\p{L}\p{N}]/u.test(n))
    .join(', ')

  const out: ParsedIngredient = { quantity, unit, item, raw }
  if (note) out.note = note
  if (/\boptional\b/i.test(s)) out.optional = true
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
 * The MATCH key of a recipe ingredient (line or stored object): the line is
 * parsed, then its item passed to normalizeIngredientName. For matching and
 * grocery merging only; never store it (see normalize.ts). Versioned by
 * INGREDIENT_KEY_VERSION.match.
 *
 * For a plain name that does not start with an amount or unit and has no
 * comma, parentheses, "or" alternative or trailing phrase such as "to
 * taste", this equals normalizeIngredientName(name) (the tests check it on
 * a fixture list, including "half and half" and "five spice powder").
 *
 *   ingredientMatchKey('3 scallions, thinly sliced') === 'green onion'
 *   ingredientMatchKey({ item: 'Tomatoes', quantity: '2', unit: '' }) === 'tomato'
 */
export function ingredientMatchKey(input: IngredientInput | string | null | undefined): string {
  return normalizeIngredientName(parseRecipeIngredient(input).item)
}

/** Alias of ingredientMatchKey. */
export const ingredientKey = ingredientMatchKey

/**
 * The pantry coverage rule (see normalize.ts): true when the pantry item
 * named pantryName covers the recipe ingredient.
 *
 *   pantryCoversIngredient('Large eggs', '2 eggs') === true
 *   pantryCoversIngredient('Kosher salt', 'salt') === true
 *   pantryCoversIngredient('Salt', '1 tsp kosher salt') === false
 *   pantryCoversIngredient('Tomatoes', '1 can diced tomatoes') === false
 */
export function pantryCoversIngredient(pantryName: string, recipe: IngredientInput | string | null | undefined): boolean {
  return keysCover(ingredientKeys(pantryName), ingredientKeys(parseRecipeIngredient(recipe).item))
}

/** The two keys of one name. */
export interface IngredientKeys {
  readonly storage: string
  /** Worked out when it is first read: most comparisons end before it is needed. */
  readonly match: string
}

export function ingredientKeys(name: string): IngredientKeys {
  let match: string | undefined
  return {
    storage: ingredientStorageKey(name),
    get match() {
      return (match ??= normalizeIngredientName(name))
    },
  }
}

/** `pantryCoversIngredient` on keys that the caller keeps, for comparing many pantry items with many lines. */
export function keysCover(pantry: IngredientKeys, recipe: IngredientKeys): boolean {
  const pantryStorage = pantry.storage
  const recipeStorage = recipe.storage
  if (!pantryStorage || !recipeStorage) return false
  if (pantryStorage === recipeStorage) return true
  // Safe direction: a bare spice covers its ground form, a bare herb its fresh form.
  if (GROUND_DEFAULT_SPICES.has(pantryStorage) && recipeStorage === `ground ${pantryStorage}`) return true
  if (FRESH_HERBS.has(pantryStorage) && recipeStorage === `fresh ${pantryStorage}`) return true
  const pantryWords = ` ${pantryStorage} `
  return recipeStorage.split(' ').every((w) => pantryWords.includes(` ${w} `)) && pantry.match === recipe.match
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
