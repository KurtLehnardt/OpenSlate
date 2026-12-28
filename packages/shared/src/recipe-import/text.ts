/**
 * Pure recipe text parser.
 *
 * Turns free text (pasted text, a text file, or the output of on-device OCR)
 * into a title, an ingredient list and a list of steps, plus optional servings,
 * prep time and cook time. No DOM, no Node, no React imports, so the web app and
 * the iOS app can share it.
 *
 * Design notes:
 * - Headings win. When an Ingredients or Instructions heading exists, every line
 *   under it belongs to that section.
 * - Without headings it falls back to heuristics: a line that starts with a
 *   quantity or a unit is an ingredient, everything else is a step.
 * - OCR noise is cleaned up before parsing: stray symbols, hyphenated line
 *   breaks, lines wrapped mid ingredient or mid sentence, "l cup" for "1 cup".
 * - It never throws. Anything it could not find is reported in `warnings`.
 * - Input is capped at MAX_INPUT_CHARS (100 KB of text) and every pass is linear.
 * - Each ingredient line is also split by the shared `parseIngredientLine`
 *   (`parsedIngredients`, same order and length as `ingredients`). The original
 *   line stays in `ParsedIngredient.raw`, so a line that does not parse is never lost.
 */

import { parseIngredientLine, type ParsedIngredient } from '../ingredients'

export interface ParsedRecipeText {
  title: string
  /** Cleaned ingredient lines as written (quantity, unit and item still joined). */
  ingredients: string[]
  /**
   * The same lines split by the shared ingredient parser, one entry per entry
   * of `ingredients`. `raw` holds the line; `item` is empty when parsing found no name.
   */
  parsedIngredients: ParsedIngredient[]
  steps: string[]
  servings?: string
  prepTime?: string
  cookTime?: string
  /** Extra, optional: only present when the text states a total time. */
  totalTime?: string
  warnings: string[]
  /**
   * True when part of the text was never read (input over the length or line limit,
   * or more than MAX_LIST_ITEMS ingredients or steps). Pass it on to `suggestTags`,
   * which then suggests no diet tag.
   */
  truncated: boolean
}

// ---------------------------------------------------------------------------
// Character level helpers
// ---------------------------------------------------------------------------

const UNICODE_FRACTIONS: Record<string, string> = {
  '\u00BC': '1/4',
  '\u00BD': '1/2',
  '\u00BE': '3/4',
  '\u2150': '1/7',
  '\u2151': '1/9',
  '\u2152': '1/10',
  '\u2153': '1/3',
  '\u2154': '2/3',
  '\u2155': '1/5',
  '\u2156': '2/5',
  '\u2157': '3/5',
  '\u2158': '4/5',
  '\u2159': '1/6',
  '\u215A': '5/6',
  '\u215B': '1/8',
  '\u215C': '3/8',
  '\u215D': '5/8',
  '\u215E': '7/8',
}

const FRACTION_CHARS = Object.keys(UNICODE_FRACTIONS).join('')
const FRACTION_CLASS = `[${FRACTION_CHARS}]`

const MIXED_FRACTION_RE = new RegExp(`(\\d)\\s?(${FRACTION_CLASS})`, 'g')
const ANY_FRACTION_RE = new RegExp(FRACTION_CLASS, 'g')

/** "1½" -> "1 1/2", "½" -> "1/2", "1⁄2" -> "1/2". */
function normalizeFractions(s: string): string {
  let out = s.replace(/\u2044/g, '/')
  out = out.replace(MIXED_FRACTION_RE, (_m, d: string, f: string) => `${d} ${UNICODE_FRACTIONS[f]}`)
  out = out.replace(ANY_FRACTION_RE, (f) => UNICODE_FRACTIONS[f])
  return out
}

function normalizePunctuation(s: string): string {
  return s
    // Direction marks and embeddings OCR and web copy leave around right-to-left text.
    .replace(/[\u200E\u200F\u202A-\u202E\u2066-\u2069]/g, '')
    .replace(/[\u00A0\u2000-\u200B\u202F\u205F\u3000\uFEFF]/g, ' ')
    .replace(/[\u2018\u2019\u201B\u2032]/g, "'")
    .replace(/[\u201C\u201D\u201F\u2033]/g, '"')
    .replace(/[\u2013\u2014\u2212]/g, '-')
    .replace(/\u2026/g, '...')
    .replace(/[\u00B7\u2022\u25CF\u25CB\u25AA\u25A0\u25A1\u25E6\u2023\u2043]/g, '\u2022')
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '')
}

/**
 * A letter or digit in any script the importer meets: Latin (with accents),
 * Greek, Cyrillic, Hebrew, Arabic, Indic, Thai, CJK and Hangul. Written as
 * ranges, not \p{L}, so it also compiles on engines without Unicode property escapes.
 */
const WORD_CHAR = 'A-Za-z0-9\\u00C0-\\u024F\\u0370-\\u1FFF\\u3040-\\uD7FF\\uF900-\\uFDFF\\uFE70-\\uFEFF'
const WORD_CHAR_RE = new RegExp(`[${WORD_CHAR}]`)
const WORD_CHARS_RE = new RegExp(`[${WORD_CHAR}]`, 'g')
const hasLetterOrDigit = (s: string) => WORD_CHAR_RE.test(s)

/**
 * Regex safety: every pattern in this file is linear (no nested or adjacent
 * overlapping quantifiers) except where noted, and end-anchored "trim a run of
 * characters" patterns are done with these loops instead, because `[chars]+$`
 * is quadratic on a long run of those characters followed by something else.
 * Lines and inputs are also capped (see MAX_*), and a test feeds adversarial
 * input to keep it honest.
 */
function trimEndChars(s: string, chars: string): string {
  let end = s.length
  while (end > 0 && chars.indexOf(s.charAt(end - 1)) >= 0) end--
  return s.slice(0, end)
}
const WS = ' \t\n\r\f\v'

/** Longest input parsed (100 KB of text); anything beyond is ignored with a warning. */
export const MAX_INPUT_CHARS = 100_000
/** Most non-blank lines read; a recipe has a few dozen, so this only stops pathological input. */
export const MAX_INPUT_LINES = 2000
/** Most ingredient lines and most steps kept; a real recipe has far fewer. */
export const MAX_LIST_ITEMS = 300
/** Lines longer than this skip the noise-line pattern checks. */
const MAX_NOISE_CHECK_LINE = 300
/** Longest duration text durationToMinutes will look at. */
const MAX_DURATION_CHARS = 200

// ---------------------------------------------------------------------------
// Patterns
// ---------------------------------------------------------------------------

/** A single amount: "2", "1.5", "1/2", "1 1/2". Unicode fractions are normalized first. */
const NUM = '(?:\\d+\\s+\\d+\\/\\d+|\\d+\\/\\d+|\\d+(?:[.,]\\d+)?)'
const RANGE = `${NUM}(?:\\s*(?:-|to)\\s*${NUM})?`

const UNIT_WORDS = [
  'cups?', 'c', 'tbsps?', 'tbs', 'tbl', 'tablespoons?', 'tsps?', 'teaspoons?', 'T', 't',
  'oz', 'ounces?', 'fl\\.?\\s*oz', 'lbs?', 'pounds?', 'g', 'grams?', 'kgs?', 'kilograms?', 'mg',
  'ml', 'mls', 'l', 'liters?', 'litres?', 'dl', 'cl', 'pints?', 'pt', 'quarts?', 'qts?', 'gallons?', 'gal',
  'sticks?', 'cans?', 'tins?', 'jars?', 'packages?', 'pkgs?', 'packets?', 'bags?', 'boxes', 'box',
  'bottles?', 'cloves?', 'pinch(?:es)?', 'dash(?:es)?', 'slices?', 'pieces?', 'pcs?', 'bunch(?:es)?',
  'sprigs?', 'heads?', 'stalks?', 'handfuls?', 'dozen', 'inch(?:es)?', 'in', 'cubes?', 'fillets?',
  'drops?', 'splash(?:es)?', 'knobs?', 'sheets?', 'leaves', 'leaf', 'rounds?', 'strips?',
]
const UNIT_RE = new RegExp(`^(?:${UNIT_WORDS.join('|')})\\b\\.?`, 'i')

const NUMBER_WORDS = 'one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|half|a|an'

/** Leading quantity: number or range, possibly in parentheses ("(14 oz) can"). */
const QTY_START = new RegExp(`^\\(?${RANGE}(?![\\d/])`)
const QTY_WORD_START = new RegExp(`^(?:${NUMBER_WORDS})\\s+(?:and\\s+(?:a\\s+)?half\\s+)?(?:${UNIT_WORDS.join('|')})\\b`, 'i')
const UNIT_FIRST = /^(?:a\s+)?(?:pinch|dash|splash|handful|knob|sprig|drizzle|squeeze|bunch|glug)\b/i
const TASTE_LINE = /\b(?:to taste|as needed|for serving|for garnish|for frying|for dusting|for greasing|for the pan|optional)\b/i

const BULLET_RE = /^(?:[\u2022*>+\u00BB\u00AB\u00A2\u00A9@\u00B0~]|-(?=\s)|[eo](?=\s+\S)|\[\s?[xX]?\s?\]|\u2610|\u2611|\u2612)\s*/
export const NUMBERED_RE = /^(?:\(?(\d{1,2})\)|(\d{1,2})[.)]|#\s?(\d{1,2})[.):]?|step\s*(\d{1,2})\s*[:.)-]?)(?:\s+|$)/i

const DURATION_ITEM = `(?:${NUM}|\\d+\\s*${FRACTION_CLASS}|${FRACTION_CLASS})(?:\\s*(?:-|to)\\s*(?:${NUM}))?\\s*(?:hours?|hrs?\\b\\.?|minutes?|mins?\\b\\.?)`
// Separator is either (spaces, a joiner, spaces) or plain spaces: never two adjacent optional space runs.
const DURATION = `${DURATION_ITEM}(?:(?:\\s*(?:and|,|&)\\s*|\\s+)${DURATION_ITEM})*`

const TIME_LABEL = '(prep(?:aration)?|cook(?:ing)?|bake|baking|total|ready in|active)(?:\\s+time)?'
const SERVE_LABEL = '(serves|servings?|yields?|makes|portions?|serving size)'

// Headings in a few other languages (Spanish, French, German, Italian, Portuguese,
// Russian, Arabic, Japanese) so a foreign recipe still splits into sections. Only
// the headings are translated; ingredient and step lines are language independent.
const INGREDIENT_HEADING =
  /^(?:ingredients?|ingredient list|what you(?:'ll| will)? need|you(?:'ll| will) need|shopping list|for the (?:recipe|dish)|ingredientes|ingr[e\u00E9]dients|zutaten|ingredienti|\u0438\u043D\u0433\u0440\u0435\u0434\u0438\u0435\u043D\u0442\u044B|\u0627\u0644\u0645\u0643\u0648\u0646\u0627\u062A|\u6750\u6599)\s*[:\uFF1A]?\s*$/i
const STEPS_HEADING =
  /^(?:instructions?|directions?|method|preparation|procedure|steps?|how to make(?: it)?|cooking instructions|cooking directions|to make|to prepare|preparation steps|instructions? and directions?|preparaci[o\u00F3]n|elaboraci[o\u00F3]n|instrucciones|procedimiento|modo de preparo|modo de preparaci[o\u00F3]n|pr[e\u00E9]paration|zubereitung|anleitung|preparazione|procedimento|\u043F\u0440\u0438\u0433\u043E\u0442\u043E\u0432\u043B\u0435\u043D\u0438\u0435|\u0627\u0644\u0637\u0631\u064A\u0642\u0629|\u0637\u0631\u064A\u0642\u0629 \u0627\u0644\u062A\u062D\u0636\u064A\u0631|\u4F5C\u308A\u65B9)\s*[:\uFF1A]?\s*$/i
const OTHER_HEADING =
  /^(?:notes?|chef'?s notes?|cook'?s notes?|tips?|hints?|nutrition(?: facts| information| info)?|nutritional information|storage|storing|variations?|substitutions?|equipment|source|about|description|history|comments?|reviews?|related|you may also like|serving suggestions?)\s*:?\s*$/i

const NOISE_LINE =
  /^(?:print(?: recipe)?|jump to recipe|save recipe|pin(?: it| recipe)?|share|rate this recipe|advertisement|page\s*\d+(?:\s*(?:of|\/)\s*\d+)?|\d+\s*\/\s*\d+|copyright.*|\u00A9.*|all rights reserved.*|photo(?:graph)? by.*|https?:\/\/\S+|www\.\S+|[^\s@]+@[^\s@]+\.[^\s@]+|\d+(?:\.\d+)?\s+from\s+\d+\s+(?:votes?|reviews?|ratings?).*)$/i

const SKIP_TITLE_LINE = /^(?:recipe\s+)?(?:from|by|source|adapted|courtesy|submitted|posted|contributed|serves?|yields?|makes|prep|cook|total|ingredients?|directions?|instructions?|method)\b/i

// ---------------------------------------------------------------------------
// Time helpers (also used by tags.ts)
// ---------------------------------------------------------------------------

function fractionToNumber(raw: string): number {
  const s = normalizeFractions(raw).trim()
  const mixed = s.match(/^(\d+)\s+(\d+)\/(\d+)$/)
  if (mixed) return Number(mixed[1]) + Number(mixed[2]) / Number(mixed[3])
  const frac = s.match(/^(\d+)\/(\d+)$/)
  if (frac) return Number(frac[1]) / Number(frac[2])
  const n = Number(s.replace(',', '.'))
  return Number.isFinite(n) ? n : NaN
}

/**
 * Convert a duration such as "1 hour 15 minutes", "15-20 mins", "1½ hrs" to
 * minutes. A range uses its upper bound. Returns undefined when nothing parses.
 */
export function durationToMinutes(input: string | number | null | undefined): number | undefined {
  if (typeof input === 'number') return Number.isFinite(input) ? input : undefined
  if (!input) return undefined
  const text = normalizeFractions(normalizePunctuation(String(input).slice(0, MAX_DURATION_CHARS))).toLowerCase()
  const re = new RegExp(`(${NUM})(?:\\s*(?:-|to)\\s*(${NUM}))?\\s*(hours?|hrs?|minutes?|mins?)\\b`, 'g')
  let total = 0
  let found = false
  let m: RegExpExecArray | null
  while ((m = re.exec(text)) !== null) {
    const value = fractionToNumber(m[2] ?? m[1])
    if (Number.isNaN(value)) continue
    found = true
    total += m[3].startsWith('h') ? value * 60 : value
  }
  return found ? Math.round(total) : undefined
}

function cleanValue(v: string): string {
  return trimEndChars(normalizeFractions(v).replace(/\s+/g, ' '), WS + '.,;:|-').trim()
}

// ---------------------------------------------------------------------------
// Line preparation
// ---------------------------------------------------------------------------

/** Fragments that keep their hyphen when a line break splits them ("all-\npurpose"). */
const KEEP_HYPHEN_PREFIX = new Set([
  'all', 'semi', 'sun', 'extra', 'low', 'full', 'bite', 'well', 'store', 'non', 'double', 'half',
  'quick', 'self', 'bone', 'skin', 'mid', 'ready', 'make', 'hand', 'cold', 'hot', 'fire', 'old',
  'one', 'two', 'three', 'four', 'five', 'half', 'pre', 'ice', 'oven', 'stone', 'cut', 'free',
  'gluten', 'dairy', 'sugar', 'fat', 'sea', 'long', 'short', 'thin', 'thick', 'high', 'day', 'air',
])

export function cleanLine(raw: string): string {
  let s = normalizePunctuation(raw)
  // Markdown bold: "**Prep time:** 5 minutes" -> "Prep time: 5 minutes"
  if (s.indexOf('**') >= 0) s = s.replace(/\*\*([^*]{1,200})\*\*/g, '$1')
  s = s.replace(/\t+/g, ' ')
  // Stray separators OCR invents between columns: " | ", "~~", "__", "=="
  s = s.replace(/(^|\s)[|~_=\\^]+(?=\s|$)/g, ' ')
  s = s.replace(/[|~_]{2,}/g, ' ')
  // Stray characters glued to the start ("| 2 cups", "¦ 1 tbsp")
  s = s.replace(/^[|\u00A6\\^_=~]+\s*/, '')
  s = s.replace(/\s+/g, ' ').trim()
  return s
}

export function isNoise(line: string): boolean {
  if (!line) return false
  if (!hasLetterOrDigit(line)) return true
  // Real noise lines (page numbers, URLs, ratings) are short; skip the patterns on long text.
  if (line.length > MAX_NOISE_CHECK_LINE) return false
  if (NOISE_LINE.test(line)) return true
  // A lone one or two letter token that is not a number ("a", "e", "ll")
  // (Not for other scripts: "塩" is a word, and "材料" is a heading.)
  if (line.length <= 2 && /^[\x20-\x7E]+$/.test(line) && !/\d/.test(line)) return true
  return false
}

/**
 * A cookbook page's running head, kept apart from its page number by a wide gap
 * ("THE FAMILY KITCHEN          142"). Only the very first or last line of the text
 * can be one, only ALL CAPS text counts, and never a line that starts with a
 * quantity or unit ("2    LB GROUND BEEF") or is a label such as "MAKES    24".
 */
function isRunningHead(raw: string, atEdge: boolean): boolean {
  if (!atEdge || raw.length > 120) return false
  const m = raw.match(/^\s*(?:(\d{1,4})\s{3,}([^\d\s][^\d]*)|([^\d\s][^\d]*?)\s{3,}(\d{1,4}))\s*$/)
  if (!m) return false
  const text = (m[2] ?? m[3] ?? '').trim()
  if (text.length < 3 || !/[A-Z]/.test(text) || /[a-z]/.test(text)) return false
  if (UNIT_RE.test(text) || UNIT_FIRST.test(text) || QTY_WORD_START.test(text)) return false
  return !LABEL_START_RE.test(text)
}

interface Line {
  text: string
  /** A blank line preceded this one. */
  afterBlank: boolean
}

function prepareLines(text: string): { lines: Line[]; truncated: boolean } {
  const rawLines = text.replace(/\r\n?/g, '\n').split('\n')
  const lines: Line[] = []
  let blank = false
  let read = 0
  let truncated = false
  let first = 0
  while (first < rawLines.length && rawLines[first].trim() === '') first++
  let last = rawLines.length - 1
  while (last > first && rawLines[last].trim() === '') last--
  for (let r = 0; r < rawLines.length; r++) {
    const raw = rawLines[r]
    if (isRunningHead(raw, r === first || r === last)) continue
    const cleaned = cleanLine(raw)
    if (!cleaned) {
      blank = true
      continue
    }
    if (++read > MAX_INPUT_LINES) {
      truncated = true
      break
    }
    if (isNoise(cleaned)) continue
    lines.push({ text: cleaned, afterBlank: blank })
    blank = false
  }

  // Join hyphenated line breaks: "tomato-" + "es" -> "tomatoes"
  const joined: Line[] = []
  for (const line of lines) {
    const prev = joined[joined.length - 1]
    // Look only at the tail of the previous line: a regex over a long run of letters is quadratic.
    const tail = prev ? prev.text.slice(-40) : ''
    if (
      prev &&
      !line.afterBlank &&
      tail.endsWith('-') &&
      /[A-Za-z]{2,}-$/.test(tail) &&
      !/\s-$/.test(tail) &&
      /^[a-z]/.test(line.text)
    ) {
      const frag = tail.match(/([A-Za-z]+)-$/)?.[1].toLowerCase() ?? ''
      if (KEEP_HYPHEN_PREFIX.has(frag)) {
        prev.text = prev.text + line.text
      } else {
        prev.text = prev.text.slice(0, -1) + line.text
      }
      continue
    }
    joined.push({ ...line })
  }
  return { lines: joined, truncated }
}

// ---------------------------------------------------------------------------
// Line classification
// ---------------------------------------------------------------------------

export function stripBullet(line: string): string {
  let s = line
  // A letter "e" or "o" as an OCR bullet needs a following word; BULLET_RE guards that.
  const m = s.match(BULLET_RE)
  if (m && m[0].length > 0) {
    // Do not eat a real word that starts with e/o ("eggs", "oil"): require the
    // bullet token to be a lone character followed by whitespace.
    const token = m[0].trim()
    if (token.length <= 3) s = s.slice(m[0].length)
  }
  return s.trim()
}

function stripNumbering(line: string): { text: string; numbered: boolean } {
  const m = line.match(NUMBERED_RE)
  if (!m) return { text: line, numbered: false }
  const rest = line.slice(m[0].length).trim()
  const isStepWord = /^step/i.test(line)
  if (!isStepWord && rest) {
    // "2 cups" is a quantity, not a step number: NUMBERED_RE only matches "2." / "2)",
    // but "1. 2 cups flour" style lists must keep working, and "1.5" never matches.
    return { text: rest, numbered: true }
  }
  return { text: rest, numbered: true }
}

function fixOcrQuantity(line: string): string {
  let s = line
  // "l cup", "I tbsp", "| tsp" -> "1 cup"
  s = s.replace(
    /^[lI|]\s+(?=(?:cups?|c\b|tbsps?|tablespoons?|tsps?|teaspoons?|oz\b|ounces?|lbs?\b|pounds?|cloves?|cans?|pinch|large|medium|small|egg|eggs|stick|sticks|slices?)\b)/i,
    '1 '
  )
  // "l/2 cup", "I/2 cup" -> "1/2 cup"
  s = s.replace(/^[lI|]\/(\d)/, '1/$1')
  // "1l2 cups" is too ambiguous to fix; leave it.
  return s
}

function hasLeadingQuantity(line: string): boolean {
  const s = normalizeFractions(fixOcrQuantity(line))
  return QTY_START.test(s) || QTY_WORD_START.test(s)
}

/** True when the text after a leading number starts with a unit word. */
function quantityThenUnit(line: string): boolean {
  const s = normalizeFractions(fixOcrQuantity(line))
  const m = s.match(QTY_START)
  if (!m) return QTY_WORD_START.test(s)
  const rest = s.slice(m[0].length).replace(/^\)?\s*/, '')
  return UNIT_RE.test(rest) || /^\(\d/.test(rest)
}

export function wordCount(s: string): number {
  return s.split(/\s+/).filter(Boolean).length
}

export function looksLikeIngredient(line: string): boolean {
  const s = normalizeFractions(fixOcrQuantity(line))
  if (/^\d{1,2}[.)]\s+[A-Za-z]/.test(s) && !quantityThenUnit(s.replace(/^\d{1,2}[.)]\s+/, ''))) {
    // "1. Preheat the oven": a numbered step unless a quantity follows the number.
    const rest = s.replace(/^\d{1,2}[.)]\s+/, '')
    return hasLeadingQuantity(rest) && wordCount(rest) <= 10
  }
  if (hasLeadingQuantity(s)) {
    if (quantityThenUnit(s)) return true
    const long = s.length > 70 || wordCount(s) > 12
    const sentence = /[.!?]$/.test(s) && wordCount(s) > 7
    return !(long && sentence) && !sentence
  }
  if (UNIT_FIRST.test(s)) return true
  if (TASTE_LINE.test(s) && s.length <= 60 && !/[.!?]$/.test(s)) return true
  return false
}

/** First words of a method step. A line that starts with one is never a bare ingredient. */
export const STEP_VERBS = new Set(
  ('add bake beat blend boil bring broil brown brush chill chop combine cook cool cover cream cube cut dice dissolve divide drain drizzle ' +
    'drop enjoy fill finish flip fold freeze fry garnish grate grease grill heat knead let line marinate mash melt microwave mince mix peel ' +
    'pierce place pour preheat press prick put reduce refrigerate remove repeat rest rinse roast roll rub saute sear season serve set shape ' +
    'sift simmer slice soak spread sprinkle squeeze steam stir store strain stuff take taste thread toss top transfer turn wash whisk wrap ' +
    // connectives that open a step
    'then next once now after afterwards meanwhile finally first second third lastly later also when while before until continue keep').split(' ')
)

/**
 * A short line with no verb and no end punctuation ("salt", "olive oil", "fresh basil")
 * that sits right after the ingredient lines of a recipe without headings.
 */
function looksLikeBareIngredient(line: string): boolean {
  if (line.length > 40 || wordCount(line) > 4) return false
  if (/[.!?:;]$/.test(line) || NUMBERED_RE.test(line)) return false
  const first = line.split(/\s+/, 1)[0].toLowerCase()
  return !STEP_VERBS.has(first) && hasLetterOrDigit(line)
}

export function looksLikeStepSentence(line: string): boolean {
  const s = line
  if (hasLeadingQuantity(s) && quantityThenUnit(s)) return false
  const num = s.match(NUMBERED_RE)
  if (num && /^step/i.test(s)) return true
  if (num) {
    const rest = s.slice(num[0].length)
    if (!hasLeadingQuantity(rest) && wordCount(rest) >= 5) return true
  }
  return wordCount(s) >= 7 && /[.!]$/.test(s) && !hasLeadingQuantity(s)
}

function isGroupLabel(line: string): boolean {
  return /^[A-Za-z][A-Za-z '&/-]{0,40}:$/.test(line) && wordCount(line) <= 6 && !hasLeadingQuantity(line)
}

export type Heading = 'ingredients' | 'steps' | 'other'

/** A short bracketed group at the end of a heading, in ASCII, fullwidth or CJK brackets. */
const HEADING_SUFFIX = /[(\uFF08[\u3010\u300C][^()\uFF08\uFF09[\]\u3010\u3011\u300C\u300D]{0,40}[)\uFF09\]\u3011\u300D]\s*$/

export function headingOf(line: string): { kind: Heading; rest: string } | null {
  const bare = trimEndChars(
    line
      .replace(/^[#*_=\-~\s]+/, '')
      .replace(/^\d{1,2}[.)]\s+(?=[A-Za-z])/, (m) => (/^\d{1,2}[.)]\s+(?:ingredients?|directions?|instructions?|method)/i.test(line) ? '' : m)),
    WS + '#*_=-~'
  )
  if (!bare) return null
  // A bracketed suffix does not change the heading: "Ingredients (serves 4)", "材料（2人分）".
  const bracket = bare.length <= 80 ? bare.match(HEADING_SUFFIX) : null
  const head = bracket ? trimEndChars(bare.slice(0, bracket.index), WS) : bare
  if (INGREDIENT_HEADING.test(head)) return { kind: 'ingredients', rest: '' }
  if (STEPS_HEADING.test(head)) return { kind: 'steps', rest: '' }
  if (OTHER_HEADING.test(head)) return { kind: 'other', rest: '' }
  // "Ingredients: 2 cups flour, 1 egg" style: heading words then a colon and content.
  const inline = bare.match(/^(ingredients?|directions?|instructions?|method|preparation)\s*:\s*(\S.*)$/i)
  if (inline) {
    const kind: Heading = /^ingredient/i.test(inline[1]) ? 'ingredients' : 'steps'
    return { kind, rest: inline[2] }
  }
  return null
}

// ---------------------------------------------------------------------------
// Metadata (servings, prep, cook, total) and title
// ---------------------------------------------------------------------------

interface Meta {
  servings?: string
  prepTime?: string
  cookTime?: string
  totalTime?: string
}

export const LABEL_START_RE = new RegExp(`^(?:${TIME_LABEL}|${SERVE_LABEL})\\b`, 'i')
const TIME_FIELD_RE = new RegExp(`\\b${TIME_LABEL}\\s*(?:[:\\-]\\s*)?(${DURATION})`, 'gi')
const SERVE_FIELD_RE = new RegExp(
  `\\b${SERVE_LABEL}\\s*(?:[:\\-]\\s*)?(\\d+(?:\\s*(?:-|to)\\s*\\d+)?(?:\\s+(?!(?:prep|cook|total|bake)\\b)[A-Za-z][A-Za-z-]*(?:\\s+[A-Za-z-]+)?)?|(?:a|one|two|three|four|five|six|eight|ten|twelve)\\s+dozen(?:\\s+[A-Za-z]+)?)`,
  'gi'
)
const BARE_SERVINGS_RE = /^(\d+(?:\s*(?:-|to)\s*\d+)?)\s+(?:servings?|portions?|people)$/i

function assignTime(meta: Meta, label: string, value: string) {
  const l = label.toLowerCase()
  const v = cleanValue(value)
  if (!v) return
  if (l.startsWith('prep') || l.startsWith('active')) {
    if (meta.prepTime === undefined) meta.prepTime = v
  } else if (l.startsWith('cook') || l.startsWith('bak')) {
    if (meta.cookTime === undefined) meta.cookTime = v
  } else if (meta.totalTime === undefined) {
    meta.totalTime = v
  }
}

/**
 * Pull metadata out of one line. Returns true when the line is metadata only
 * (so the caller removes it from the body), false when it merely mentions it.
 */
function extractMeta(rawLine: string, meta: Meta): boolean {
  const line = normalizeFractions(stripBullet(rawLine))
  if (line.length > 90) return false

  let rest = line
  let matched = false
  const found: { label: string; value: string }[] = []

  rest = rest.replace(TIME_FIELD_RE, (_m, label: string, value: string) => {
    found.push({ label, value })
    matched = true
    return ' '
  })
  let serves: string | undefined
  rest = rest.replace(SERVE_FIELD_RE, (_m, _label: string, value: string) => {
    if (serves === undefined) serves = cleanValue(value)
    matched = true
    return ' '
  })

  let bareServings: string | undefined
  if (!matched) {
    const bare = line.match(BARE_SERVINGS_RE)
    if (bare) {
      bareServings = bare[1].replace(/\s+/g, '')
      matched = true
      rest = ''
    }
  }
  if (!matched) return false

  const leftover = rest.replace(/[\s|,;:&\u2022/()-]+/g, ' ').trim()
  const startsWithLabel = LABEL_START_RE.test(line)
  const metaOnly = leftover.replace(/\b(?:and|time)\b/gi, '').trim().length < 3
  if (!metaOnly && !(startsWithLabel && /:/.test(line))) return false

  for (const f of found) assignTime(meta, f.label, f.value)
  if (serves && meta.servings === undefined) meta.servings = serves
  if (bareServings && meta.servings === undefined) meta.servings = bareServings
  return metaOnly || startsWithLabel
}

function titleCaseIfShouting(title: string): string {
  const letters = title.replace(/[^A-Za-z]/g, '')
  if (letters.length < 3 || /[a-z]/.test(letters)) return title
  const small = new Set(['a', 'an', 'and', 'the', 'of', 'in', 'on', 'with', 'for', 'to', 'or', 'n'])
  return title
    .toLowerCase()
    .split(/(\s+)/)
    .map((part, i) => {
      if (/^\s+$/.test(part) || !part) return part
      if (i > 0 && small.has(part)) return part
      return part.charAt(0).toUpperCase() + part.slice(1)
    })
    .join('')
}

export function cleanTitle(raw: string): string {
  let t = raw.replace(/^(?:title|recipe(?: name)?|name)\s*:\s*/i, '')
  t = trimEndChars(t.replace(/^[\s"'*#_=~\u2022-]+/, ''), WS + '"\'*#_=~:.,;\u2022-')
  t = t.replace(/\s+/g, ' ').trim()
  return titleCaseIfShouting(t)
}

export function looksLikeTitle(line: string): boolean {
  if (line.length < 3 || line.length > 100) return false
  if ((line.match(WORD_CHARS_RE) ?? []).length < 3) return false
  if (SKIP_TITLE_LINE.test(line)) return false
  if (headingOf(line)) return false
  if (hasLeadingQuantity(line) && (quantityThenUnit(line) || /^\d/.test(line))) return false
  if (NUMBERED_RE.test(line)) return false
  if (/[.!?]$/.test(line) && wordCount(line) > 8) return false
  return true
}

// ---------------------------------------------------------------------------
// Joining wrapped lines
// ---------------------------------------------------------------------------

const ING_CONTINUATION_START = /^(?:[,;)\]]|and\b|or\b|plus\b|divided\b|to taste\b|optional\b|about\b|for\b|cut\b|sliced\b|chopped\b|diced\b|minced\b|melted\b|softened\b|at room\b|cooked\b|drained\b|rinsed\b|peeled\b|beaten\b|crushed\b|grated\b|finely\b|thinly\b|roughly\b|\()/i
const ING_OPEN_END = /(?:[,(\-/]|\b(?:and|or|plus|with|of|for|cut|into|about|at|to)\b|\d[-\s]?(?:inch(?:es)?|cm|mm))$/i

/**
 * Merging wrapped lines. Every check below reads only the end of the item built so
 * far (`TAIL` characters), and an item stops growing at `SOFT_JOIN` characters (at
 * the next sentence end) or `HARD_JOIN` characters (anywhere); the next line starts a new one. Without both, a long run of wrapped lines costs
 * quadratic time: each new line would rescan, and copy, everything before it.
 */
const TAIL = 200
/** An item this long is split at the next sentence end. */
const SOFT_JOIN = 1500
/** An item this long is split wherever the line break falls. */
const HARD_JOIN = 3000

/** True when a merged item has grown enough that the next wrapped line should start a new one. */
function joinFull(prev: string): boolean {
  return prev.length >= HARD_JOIN || (prev.length >= SOFT_JOIN && endsTerminal(prev))
}

function tailOf(s: string): string {
  return s.length > TAIL ? s.slice(-TAIL) : s
}

function unbalancedParen(s: string): boolean {
  let depth = 0
  const t = tailOf(s)
  for (let i = 0; i < t.length; i++) {
    const c = t.charAt(i)
    if (c === '(') depth++
    else if (c === ')' && depth > 0) depth--
  }
  return depth > 0
}

function joinText(a: string, b: string): string {
  const last = a.charAt(a.length - 1)
  const before = a.charAt(a.length - 2)
  return (last === '-' || last === '/') && !/\s/.test(before) ? a + b : `${a} ${b}`
}

function ingredientContinues(prev: string, line: string): boolean {
  if (joinFull(prev)) return false
  if (hasLeadingQuantity(line) || UNIT_FIRST.test(line)) return false
  if (unbalancedParen(prev)) return true
  if (/^[a-z(]/.test(line) && ING_OPEN_END.test(prev.length > 40 ? prev.slice(-40) : prev)) return true
  if (ING_CONTINUATION_START.test(line) && /^[a-z,;)(\]]/.test(line)) return true
  return false
}

/** True when the text ends a sentence: . ! ? : or a closing quote or bracket. */
export function endsTerminal(s: string): boolean {
  return '.!?:"\')]'.indexOf(s.charAt(s.length - 1)) >= 0
}

// ---------------------------------------------------------------------------
// Section builders
// ---------------------------------------------------------------------------

function buildIngredients(lines: Line[]): string[] {
  const out: string[] = []
  for (const l of lines) {
    let text = stripBullet(l.text)
    const numbered = stripNumbering(text)
    if (numbered.numbered && numbered.text && (hasLeadingQuantity(numbered.text) || !hasLeadingQuantity(text))) {
      text = numbered.text
    }
    text = normalizeFractions(fixOcrQuantity(text)).replace(/\s+/g, ' ').trim()
    if (!text || !hasLetterOrDigit(text)) continue
    if (isGroupLabel(text)) continue
    const prev = out[out.length - 1]
    if (prev && !l.afterBlank && ingredientContinues(prev, text)) {
      out[out.length - 1] = joinText(prev, text)
      continue
    }
    out.push(text)
  }
  return out
}

function buildSteps(lines: Line[]): string[] {
  const anyMarked = lines.some((l) => NUMBERED_RE.test(l.text) || BULLET_RE.test(l.text) && stripBullet(l.text) !== l.text)
  const anyBlank = lines.some((l, i) => i > 0 && l.afterBlank)
  const out: string[] = []

  for (let i = 0; i < lines.length; i++) {
    const l = lines[i]
    let text = l.text
    const bulleted = stripBullet(text) !== text
    if (bulleted) text = stripBullet(text)
    const num = stripNumbering(text)
    const marked = num.numbered || bulleted
    if (num.numbered) text = num.text
    text = text.replace(/\s+/g, ' ').trim()

    const prev = out[out.length - 1]
    // "Step 1" on its own line: the text follows on the next lines.
    if (num.numbered && !text) {
      out.push('')
      continue
    }
    if (!text) continue
    if (isGroupLabel(text) && !marked) continue

    if (marked || prev === undefined || prev === '') {
      if (prev === '') out[out.length - 1] = text
      else out.push(text)
      continue
    }

    let continues: boolean
    if (anyMarked) {
      // Numbered or bulleted text: an unmarked line continues the step, unless a
      // blank line and a finished sentence say a new unmarked step starts.
      continues = !(l.afterBlank && endsTerminal(prev) && /^[A-Z0-9]/.test(text))
    } else if (anyBlank) {
      // Paragraph per step: a blank line starts a step, a plain line break does not.
      continues = !l.afterBlank
    } else {
      // No markers, no blank lines: a step ends where the sentence ends.
      continues = !endsTerminal(prev) || /^[a-z]/.test(text)
    }

    if (continues && !joinFull(prev)) out[out.length - 1] = joinText(prev, text)
    else out.push(text)
  }
  return out.filter(Boolean)
}

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------

export interface ParseRecipeTextOptions {
  /**
   * The text came from OCR. Ingredient lines are split with the shared parser's
   * OCR repair on ("l cup" read as "1 cup", "1O oz" as "10 oz"). Off by default
   * because `l` is also the litre unit.
   */
  ocr?: boolean
}

/** Never throws: any failure returns an empty recipe with a warning. */
export function parseRecipeText(text: string, options: ParseRecipeTextOptions = {}): ParsedRecipeText {
  try {
    return parseRecipeTextUnsafe(text, options)
  } catch {
    return {
      title: '',
      ingredients: [],
      parsedIngredients: [],
      steps: [],
      warnings: ['The text could not be read.'],
      truncated: true,
    }
  }
}

function parseRecipeTextUnsafe(text: string, options: ParseRecipeTextOptions): ParsedRecipeText {
  const warnings: string[] = []
  const result: ParsedRecipeText = { title: '', ingredients: [], parsedIngredients: [], steps: [], warnings, truncated: false }
  let source = typeof text === 'string' ? text : ''
  if (source.length > MAX_INPUT_CHARS) {
    source = source.slice(0, MAX_INPUT_CHARS)
    result.truncated = true
    warnings.push('The text is very long; only the first part was read.')
  }

  if (!source.trim()) {
    warnings.push('The text is empty.')
    return result
  }

  const { lines, truncated: linesCut } = prepareLines(source)
  if (linesCut && !warnings.some((w) => w.includes('very long'))) {
    warnings.push('The text is very long; only the first part was read.')
  }
  if (linesCut) result.truncated = true
  if (lines.length === 0) {
    warnings.push('No readable text was found.')
    return result
  }

  // 1. Metadata and explicit title; build the list of body lines.
  const meta: Meta = {}
  let explicitTitle: string | undefined
  const body: Line[] = []
  for (const line of lines) {
    const titleMatch = line.text.match(/^(?:title|recipe(?: name)?)\s*:\s*(\S.*)$/i)
    if (titleMatch && explicitTitle === undefined) {
      explicitTitle = cleanTitle(titleMatch[1])
      continue
    }
    if (extractMeta(line.text, meta)) continue
    body.push(line)
  }

  // 2. Split into sections by heading.
  type Section = { kind: Heading | 'pre'; lines: Line[] }
  const sections: Section[] = [{ kind: 'pre', lines: [] }]
  for (const line of body) {
    const heading = headingOf(line.text)
    if (heading) {
      sections.push({ kind: heading.kind, lines: [] })
      if (heading.rest) sections[sections.length - 1].lines.push({ text: heading.rest, afterBlank: false })
      continue
    }
    sections[sections.length - 1].lines.push(line)
  }
  const pre = sections[0].lines
  const ingSections = sections.filter((s) => s.kind === 'ingredients')
  const stepSections = sections.filter((s) => s.kind === 'steps')
  const hasIngHeading = ingSections.length > 0
  const hasStepHeading = stepSections.length > 0

  // 3. Title: explicit, else the first meaningful line of the preamble (or the body).
  let titleLine: string | undefined = explicitTitle
  let preRest = pre
  if (!titleLine) {
    const idx = pre.findIndex((l) => looksLikeTitle(l.text))
    if (idx >= 0) {
      titleLine = cleanTitle(pre[idx].text)
      preRest = pre.filter((_, i) => i !== idx)
    }
  }
  result.title = titleLine ?? ''
  if (!result.title) warnings.push('Could not find a title.')

  // 4. Ingredients and steps.
  const ingLines: Line[] = []
  const stepLines: Line[] = []

  if (hasIngHeading || hasStepHeading) {
    for (const s of sections.slice(1)) {
      if (s.kind === 'ingredients') {
        // Without a steps heading, a sentence-like line ends the ingredients.
        let inSteps = false
        for (const l of s.lines) {
          const t = stripBullet(l.text)
          if (!inSteps && !hasStepHeading && !looksLikeIngredient(t) && looksLikeStepSentence(t)) {
            inSteps = true
            warnings.push('No instructions heading found; the steps start where the text turns into sentences.')
          }
          ;(inSteps ? stepLines : ingLines).push(l)
        }
      } else if (s.kind === 'steps') {
        stepLines.push(...s.lines)
      }
      // 'other' sections (notes, nutrition, ...) are dropped on purpose.
    }
    if (!hasIngHeading) {
      // Only a steps heading: ingredient-looking lines before it are ingredients.
      for (const l of preRest) {
        if (looksLikeIngredient(stripBullet(l.text))) ingLines.push(l)
      }
      if (ingLines.length > 0) warnings.push('No ingredients heading found; guessed ingredients from quantities.')
    }
    if (!hasStepHeading && stepLines.length === 0) {
      // Only an ingredients heading and no sentence found: steps may sit in the preamble tail.
      const tail = preRest.filter((l) => !looksLikeIngredient(stripBullet(l.text)) && looksLikeStepSentence(l.text))
      stepLines.push(...tail)
    }
  } else {
    // No headings at all: classify line by line.
    warnings.push('No Ingredients or Instructions headings found; sorted lines by their look.')
    let firstIngredient = -1
    const classified: Array<{ l: Line; ing: boolean }> = []
    // True while the previous line is an ingredient or the wrapped end of one.
    let inRun = false
    preRest.forEach((l, i) => {
      const t = stripBullet(l.text)
      let ing = looksLikeIngredient(t)
      let continuation = false
      if (!ing && inRun) {
        const prevText = normalizeFractions(stripBullet(preRest[i - 1].text))
        continuation = !l.afterBlank && ingredientContinues(prevText, t)
        // "salt" or "olive oil" on its own line, straight after the ingredient lines.
        if (!continuation && looksLikeBareIngredient(t)) ing = true
      }
      if (ing && firstIngredient < 0) firstIngredient = i
      inRun = ing || continuation
      classified.push({ l, ing })
    })
    let skipped = 0
    classified.forEach(({ l, ing }, i) => {
      if (ing) {
        ingLines.push(l)
        return
      }
      const prev = classified[i - 1]
      const t = stripBullet(l.text)
      if (
        prev?.ing &&
        !l.afterBlank &&
        ingLines.length > 0 &&
        ingredientContinues(normalizeFractions(stripBullet(prev.l.text)), t)
      ) {
        ingLines.push(l)
        return
      }
      if (firstIngredient > 0 && i < firstIngredient && !NUMBERED_RE.test(l.text)) {
        skipped++
        return
      }
      stepLines.push(l)
    })
    if (skipped > 0) warnings.push('Ignored text before the ingredients (probably a description).')
  }

  result.ingredients = buildIngredients(ingLines)
  result.steps = buildSteps(stepLines)
  if (result.ingredients.length > MAX_LIST_ITEMS || result.steps.length > MAX_LIST_ITEMS) {
    result.truncated = true
    warnings.push(`A recipe has at most ${MAX_LIST_ITEMS} ingredients and ${MAX_LIST_ITEMS} steps; the rest was dropped.`)
    result.ingredients = result.ingredients.slice(0, MAX_LIST_ITEMS)
    result.steps = result.steps.slice(0, MAX_LIST_ITEMS)
  }
  result.parsedIngredients = result.ingredients.map((line) => parseIngredientLine(line, options.ocr ? { ocrRepair: true } : undefined))

  if (result.ingredients.length === 0) warnings.push('No ingredients were found.')
  if (result.steps.length === 0) warnings.push('No instructions were found.')

  if (meta.servings) result.servings = meta.servings
  if (meta.prepTime) result.prepTime = meta.prepTime
  if (meta.cookTime) result.cookTime = meta.cookTime
  if (meta.totalTime) result.totalTime = meta.totalTime
  return result
}
