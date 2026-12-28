/**
 * Splits text that clearly holds several recipes (issue #532). Pure, like the parser in text.ts.
 *
 * A recipe that is wrongly cut in two is worse than two recipes that arrive as one. So there are two
 * levels: `certain` when the structure alone proves separate recipes, and otherwise a guess that the
 * caller may offer but not act on. Every doubt gives `null`.
 *
 * Three things can say that a new recipe starts, tried in this order:
 *   1. a label on each recipe ("Recipe: Pancakes", "Title: Pancakes"),
 *   2. headings (Markdown "#", or a line underlined with === or ---),
 *   3. separator lines (---, ***, ===, a form feed), and after that a title in front of each
 *      Ingredients heading.
 * Each needs at least two parts that have their own ingredients and their own steps. A part named like
 * a piece of a dish ("For the sauce", "Frosting") never starts a recipe.
 *
 * No text is lost: every line is in a recipe or in `other`. Every pass is linear.
 */
import {
  LABEL_START_RE,
  NUMBERED_RE,
  STEP_VERBS,
  cleanLine,
  cleanTitle,
  endsTerminal,
  headingOf,
  isNoise,
  looksLikeIngredient,
  looksLikeStepSentence,
  looksLikeTitle,
  stripBullet,
  wordCount,
  type Heading,
} from './text'

export interface SplitRecipe {
  title: string
  /** The recipe's own lines as written, without the line that gave the title. */
  body: string
}

export interface RecipeSplit {
  /** Two or more, in the order of the text. */
  recipes: SplitRecipe[]
  /** Text that belongs to no recipe (a table of contents, an introduction), or ''. */
  other: string
  /**
   * The structure alone proves that these are separate recipes (see `isCertain`). When false, the text only
   * looks like several recipes: read it as one, and offer the split.
   */
  certain: boolean
}

/** Text longer than this is not split (the largest file that can be imported is 256 KB). */
export const MAX_SPLIT_CHARS = 256 * 1024

// ---------------------------------------------------------------------------
// Rows
// ---------------------------------------------------------------------------

interface Row {
  raw: string
  /** The cleaned line, without Markdown heading marks. */
  text: string
  blank: boolean
  /** The character of a separator line ("-", "*", "=", "_", "~", "#", "+", "\f"), else null. */
  sep: string | null
  /** 1 to 6 for a heading, else 0. */
  level: number
  /** Set when the line is a section heading such as Ingredients or Method. */
  section: Heading | null
  /** The section heading carries its own text ("Ingredients: 2 eggs"). */
  inline: boolean
}

/** The separator character of a line made only of three or more of it ("---", "* * *"), else null. */
function separatorOf(raw: string): string | null {
  if (raw.indexOf('\f') >= 0 && raw.trim() === '') return '\f'
  const s = raw.trim()
  if (s.length < 3) return null
  const c = s.charAt(0)
  if ('-*=_~#+\u2013\u2014'.indexOf(c) < 0) return null
  let n = 0
  for (let i = 0; i < s.length; i++) {
    const x = s.charAt(i)
    if (x === c) n++
    else if (x !== ' ') return null
  }
  return n >= 3 ? c : null
}

function toRow(raw: string): Row {
  const sep = separatorOf(raw)
  if (sep) return { raw, text: '', blank: false, sep, level: 0, section: null, inline: false }
  const marks = raw.match(/^ {0,3}(#{1,6})(?=[^#])\s*/)
  const text = cleanLine(marks ? raw.slice(marks[0].length) : raw)
  if (!text) return { raw, text: '', blank: true, sep: null, level: 0, section: null, inline: false }
  const heading = headingOf(text)
  return {
    raw,
    text,
    blank: false,
    sep: null,
    // "#tag" at the start of a line is not a heading, but "#Pancakes" is common in notes: any mark counts.
    level: marks ? marks[1].length : 0,
    section: heading ? heading.kind : null,
    inline: heading !== null && heading.rest !== '',
  }
}

function readRows(text: string): Row[] {
  const rows = text.replace(/\r\n?/g, '\n').split('\n').map(toRow)
  // A title or a section heading underlined with === or --- is a heading, and its underline is no separator.
  for (let i = 1; i < rows.length; i++) {
    const line = rows[i]
    const above = rows[i - 1]
    if ((line.sep !== '=' && line.sep !== '-') || !above.text || above.level > 0) continue
    const starts = i < 2 || rows[i - 2].blank || rows[i - 2].sep !== null
    const title = starts && isTitleRow(above) && !(line.sep === '-' && startsLikeStep(above.text))
    if (!above.section && !title) continue
    if (title) above.level = line.sep === '=' ? 1 : 2
    rows[i] = { ...line, sep: null, blank: true }
  }
  return rows
}

// ---------------------------------------------------------------------------
// What a line looks like
// ---------------------------------------------------------------------------

/** "Serve warm" starts like a step; "Roast Chicken" does not, because a second word has a capital. */
function startsLikeStep(text: string): boolean {
  const words = text.split(' ')
  return STEP_VERBS.has(words[0].toLowerCase()) && !words.slice(1).some((w) => /^[A-Z]/.test(w))
}

/** A short line without end punctuation that can be the name of a dish. */
function isTitleRow(row: Row): boolean {
  if (!row.text || row.section || !looksLikeTitle(row.text) || looksLikeIngredient(stripBullet(row.text))) return false
  return wordCount(row.text) <= 10 && !/[.!?,;:]$/.test(row.text) && stripBullet(row.text) === row.text
}

/** The name on a heading or label: no list number, no link address. */
function nameOf(text: string): string {
  const plain = text.replace(/\[([^\][]{1,200})\]\([^()]{0,500}\)/g, '$1').replace(/^\d{1,3}[.)]\s+/, '')
  return cleanTitle(plain.replace(/^recipe\s*#?\d{1,3}\s*[:.)-]?\s+(?=\S)/i, ''))
}

/** Words that name a piece of a dish and never a dish. */
const PIECE = 'sauce|dressing|dough|crust|pastry|batter|filling|toppings?|frosting|icing|glaze|marinade|rub|garnish|stuffing|base|assembly'
/** The same in the other languages whose section headings are read. Compared as a whole name only. */
const FOREIGN_PIECE =
  '(?:der |die |das )?(?:so(?:\u00DF|ss)e|(?:hefe|m\u00FCrbe)?teig|boden|f\u00FCllung|belag|glasur|guss|streusel)|' +
  '(?:la |le |les )?(?:p\u00E2te|garniture|cr\u00E8me|gla\u00E7age|farce|nappage|montage)|' +
  '(?:la |el )?(?:masa|relleno|cobertura|glaseado|aderezo)|(?:il |la |l[\'\u2019])?(?:impasto|ripieno|sugo|condimento|glassa|farcitura)|' +
  '(?:het |de )?(?:deeg|vulling|saus|bodem|beslag|glazuur)|(?:a |o )?(?:massa|recheio|molho)'
/** "Für die Soße", "Pour la pâte", but not "Pour over coffee". */
const FOREIGN_FOR = '(?:f\u00FCr|fuer|pour(?![\\s-]+over\\b)|para|per|voor)\\s.*'
/** Always a piece of the recipe before it. */
const PIECE_ONLY = new RegExp(
  `^(?:for\\b.*|${FOREIGN_FOR}|${FOREIGN_PIECE}|(?:variation|variant)s?\\b.*|.*\\(optional\\)|` +
    '(?:the )?(?:night|day|evening|morning) before|(?:the )?(?:baking|next|following|same) (?:day|morning)|' +
    `to (?:make|assemble|serve|finish|prepare|decorate)\\b.*|assembl(?:e|ing)\\b.*|(?:the\\s+)?(?:${PIECE})|` +
    '(?:step|part|day|stage|phase)\\s*(?:\\d+|one|two|three|four)\\b.*|.*\\b(?:variations?|variants?|version|options?|alternatives?))$',
  'i'
)
/** Can be a piece or a dish: "Tomato sauce", "Pizza dough", "Gravy". */
const PIECE_MAYBE = new RegExp(
  `(?:^|\\s)(?:${PIECE}|layers?|gravy|syrup|buttercream|ganache|broth|stock|streusel|sponge)$|` +
    '^(?:the\\s+)?(?:cake|meat|vegetables?|pasta|rice|noodles|salad|chicken|beef|pork|fish|caramel)$',
  'i'
)
/** A name for a group of recipes. */
const COLLECTION =
  /\b(?:recipes|cook\s?book|collection|favou?rites|menu|meals?|dinners?|lunch(?:es)?|breakfasts?|brunch|desserts?|sweets|soups|salads|mains|starters|sides|snacks|drinks|baking|bakes|cakes|breads|kitchen|rezepte|recettes|recetas)\b/i
const CONTENTS = /^(?:table of contents|contents|index|toc|in this (?:book|file|document))$/i

const SMALL_WORDS = new Set(['with', 'from', 'recipe', 'easy', 'best', 'quick', 'simple', 'homemade', 'style'])

function nameWords(name: string): string[] {
  return name
    .toLowerCase()
    .split(/[^a-z\u00C0-\u024F]+/)
    .filter((w) => w.length >= 4 && !SMALL_WORDS.has(w))
    .map((w) => w.replace(/e?s$/, ''))
}

/** Words of a title that do not tell one dish from another. */
const FILLER = new Set(
  'a an the my our your and with from in for of recipe card printable easy best quick simple homemade style perfect ultimate favorite favourite delicious amazing foolproof weeknight ever'.split(' ')
)

/** The words of a name in one order: the same for "Chicken Curry" and "The Best Chicken Curry Recipe". */
function dishKey(name: string): string {
  const words = name
    .toLowerCase()
    .replace(/\b\d{1,3}[\s-]*min(?:ute)?s?\b/g, ' ')
    .split(/[^a-z0-9\u00C0-\uFFFF]+/)
    .filter((w) => w !== '' && !FILLER.has(w))
    .map((w) => (w.length >= 4 ? w.replace(/e?s$/, '') : w))
  return [...new Set(words)].sort().join(' ')
}

/** Two parts for the same dish: a blog post and its recipe card, or "Pancakes" and "Pancakes (large batch)". */
function sameDishTwice(titles: readonly string[]): boolean {
  const keys = titles.map(dishKey).filter((k) => k !== '')
  const seen = new Set(keys)
  if (seen.size < keys.length) return true
  return titles.some((t) => {
    const plain = t.replace(/\s*\([^()]*\)\s*$/, '')
    return plain !== t && dishKey(plain) !== dishKey(t) && seen.has(dishKey(plain))
  })
}

function shareAWord(a: string, b: string): boolean {
  const words = new Set(nameWords(a))
  return nameWords(b).some((w) => words.has(w))
}

// ---------------------------------------------------------------------------
// Evidence: does a part have its own ingredients and its own steps?
// ---------------------------------------------------------------------------

interface Evidence {
  ingredients: boolean
  steps: boolean
  /** The ingredients stand under their own Ingredients heading. */
  headed: boolean
  /** The steps stand under their own heading. A sentence alone can also be an introduction. */
  method: boolean
  /** An ingredient has an amount. A blog post often lists its ingredients without any. */
  amounts: boolean
  /** A servings or time line. */
  meta: boolean
}

const AMOUNT = /[\d\u00BC-\u00BE\u2150-\u215E]|^(?:an?|one|two|three|four|half)\s/i

function evidenceOf(rows: readonly Row[]): Evidence {
  let section: Heading | 'pre' = 'pre'
  let headedIngredients = 0
  let headedSteps = 0
  let looseIngredients = 0
  let looseSteps = 0
  let amounts = false
  let meta = false
  for (const row of rows) {
    if (row.section) {
      section = row.section
      if (section === 'ingredients' && AMOUNT.test(row.text)) amounts = true
      if (row.inline && section === 'ingredients') headedIngredients++
      if (row.inline && section === 'steps') headedSteps++
      continue
    }
    if (!row.text || row.level > 0 || section === 'other' || isNoise(row.text)) continue
    const text = stripBullet(row.text)
    if (LABEL_START_RE.test(text) && /\d/.test(text) && text.length <= 90) {
      meta = true
      continue
    }
    const ingredient = looksLikeIngredient(text)
    const step = !ingredient && isStep(text)
    if ((ingredient && section !== 'steps') || section === 'ingredients') amounts = amounts || AMOUNT.test(text)
    if (section === 'steps') headedSteps++
    else if (step) looseSteps++
    else if (section === 'ingredients') headedIngredients++
    else if (ingredient) looseIngredients++
  }
  return {
    ingredients: headedIngredients > 0 || looseIngredients >= 2,
    steps: headedSteps > 0 || looseSteps > 0,
    headed: headedIngredients > 0,
    method: headedSteps > 0,
    amounts,
    meta,
  }
}

function isStep(text: string): boolean {
  if (looksLikeStepSentence(text)) return true
  const words = text.replace(NUMBERED_RE, '')
  return wordCount(words) >= 4 && endsTerminal(words) && STEP_VERBS.has(words.split(' ', 1)[0].toLowerCase())
}

const isComplete = (e: Evidence) => e.ingredients && e.steps
/** Text outside every part that is more than an introduction. */
const isRecipeText = (e: Evidence) => e.ingredients || e.method

// ---------------------------------------------------------------------------
// Putting the parts together
// ---------------------------------------------------------------------------

interface Part {
  title: string
  /** The row that gave the title; it is left out of the body. */
  titleRow: Row
  rows: Row[]
}

/** `none`: this way of splitting does not apply. `doubt`: it does, but the text may be one recipe. */
type Outcome = 'none' | 'doubt' | { parts: Part[]; other: Row[] }
/** Certain only counts when the parts are exactly the pieces that the labels, headings or separators cut. */
type Way = { split: (rows: Row[]) => Outcome; cuts: (rows: Row[], parts: Part[]) => boolean }

/** A blog post without amounts in front of its recipe card: the post has every word of the card's title. */
function isPostOf(post: Part, card: Part): boolean {
  if (evidenceOf(post.rows).amounts || !evidenceOf(card.rows).amounts) return false
  const title = nameWords(card.title)
  const words = new Set(nameWords(post.rows.map((r) => r.text).join(' ')))
  return title.length > 0 && title.every((w) => words.has(w))
}

/** The last check of every way to split: enough whole recipes that are not pieces of one dish. */
function decide(parts: Part[], other: Row[]): Outcome {
  const complete = parts.filter((p) => isComplete(evidenceOf(p.rows)))
  if (complete.length < 2) return 'none'
  if (sameDishTwice(complete.map((p) => p.title))) return 'doubt'
  if (complete.some((p, i) => i > 0 && isPostOf(complete[i - 1], p))) return 'doubt'
  const dishes = complete.filter((p) => !PIECE_MAYBE.test(p.title))
  return dishes.length >= 2 && complete.length * 2 >= parts.length ? { parts, other } : 'doubt'
}

const trimmed = (rows: readonly Row[]) =>
  rows
    .map((r) => r.raw)
    .join('\n')
    .replace(/^(?:[ \t]*\n)+/, '')
    .trimEnd()

const hasText = (rows: readonly Row[]) => rows.some((r) => r.text !== '')

/** Adds a part that is no recipe of its own to the recipe before it. False when there is none. */
function attach(parts: Part[], rows: Row[]): boolean {
  const last = parts[parts.length - 1]
  if (!last) return false
  for (const r of rows) last.rows.push(r)
  return true
}

// ---------------------------------------------------------------------------
// 1. Labels
// ---------------------------------------------------------------------------

const TITLE_LABEL = /^(?:title|recipe(?:\s+name)?(?:\s*#?\d{1,3})?)\s*:\s*(\S.*)$/i

function byLabels(rows: Row[]): Outcome {
  const starts: number[] = []
  rows.forEach((r, i) => {
    if (r.text.length <= 200 && TITLE_LABEL.test(r.text)) starts.push(i)
  })
  if (starts.length < 2) return 'none'
  const parts = starts.map((start, n) => {
    const label = rows[start].text.match(TITLE_LABEL)
    return { title: nameOf(label ? label[1] : ''), titleRow: rows[start], rows: rows.slice(start, starts[n + 1] ?? rows.length) }
  })
  // "Title:" once per recipe is a format, so a part without a recipe means that this is not that format.
  if (!parts.every((p) => p.title !== '' && isComplete(evidenceOf(p.rows)))) return 'none'
  const before = rows.slice(0, starts[0])
  return isRecipeText(evidenceOf(before)) ? 'doubt' : decide(parts, before)
}

// ---------------------------------------------------------------------------
// 2. Headings
// ---------------------------------------------------------------------------

interface Node {
  title: string
  row: Row
  level: number
  start: number
  end: number
  children: Node[]
}

function headingTree(rows: Row[]): Node[] {
  const top: Node[] = []
  const open: Node[] = []
  rows.forEach((row, i) => {
    if (row.level === 0) return
    if (row.section) {
      // "## Method" ends the "### Rice" above it and belongs to the dish that holds both.
      while (open.length > 1 && open[open.length - 1].level > row.level) open.pop()!.end = i
      return
    }
    const title = nameOf(row.text)
    if (!title) return
    while (open.length > 0 && open[open.length - 1].level >= row.level) open.pop()!.end = i
    const node: Node = { title, row, level: row.level, start: i, end: rows.length, children: [] }
    ;(open.length > 0 ? open[open.length - 1].children : top).push(node)
    open.push(node)
  })
  return top
}

function byHeadings(rows: Row[]): Outcome {
  const top = headingTree(rows)
  if (top.length === 0) return 'none'
  const part = (n: Node) => rows.slice(n.start, n.end)
  /** The rows of a heading that are in none of the headings below it. */
  const directOf = (n: Node) => {
    const own: Row[] = []
    let at = n.start
    for (const c of n.children) {
      for (; at < c.start; at++) own.push(rows[at])
      at = c.end
    }
    for (; at < n.end; at++) own.push(rows[at])
    return own
  }
  /** True when a heading holds recipes, false when it is one recipe with its pieces. */
  const holdsRecipes = (title: string, direct: Row[], children: Node[]): boolean => {
    if (children.length === 0) return false
    const own = evidenceOf(direct)
    if (isRecipeText(own) || own.meta) return false
    if (children.some((c) => PIECE_ONLY.test(c.title))) return false
    const evidence = children.map((c) => evidenceOf(part(c)))
    if (COLLECTION.test(title)) return evidence.some(isComplete)
    // Any other name can be the name of a dish. Its parts must then look like whole recipes of other dishes.
    if (evidence.some((e) => e.ingredients !== e.steps)) return false
    const whole = children.filter((c, i) => isComplete(evidence[i]) && evidence[i].headed)
    return whole.filter((c) => !PIECE_MAYBE.test(c.title)).length >= 2 && !children.some((c) => shareAWord(title, c.title))
  }

  const parts: Part[] = []
  const other: Row[] = []
  let unclear = false
  const visit = (nodes: Node[]) => {
    for (const n of nodes) {
      const own = part(n)
      if (PIECE_ONLY.test(n.title)) {
        if (!attach(parts, own)) unclear = true
        continue
      }
      const direct = directOf(n)
      if (holdsRecipes(n.title, direct, n.children)) {
        other.push(...direct)
        visit(n.children)
        continue
      }
      const e = evidenceOf(own)
      if (e.ingredients && !CONTENTS.test(n.title)) parts.push({ title: n.title, titleRow: n.row, rows: own })
      else other.push(...own)
    }
  }

  const before = rows.slice(0, top[0].start)
  if (isRecipeText(evidenceOf(before))) unclear = true
  // A single plain line above the headings can be the name of the dish that they are pieces of.
  const lines = before.filter((r) => r.text !== '')
  if (lines.length === 1 && isTitleRow(lines[0]) && !holdsRecipes(lines[0].text, before, top)) unclear = true
  other.push(...before)
  visit(top)

  const outcome = decide(parts, other)
  if (outcome !== 'none') return unclear ? 'doubt' : outcome
  // Several whole recipes below one heading that was taken as one dish: it stays one recipe.
  let whole = 0
  const count = (nodes: Node[]) => {
    for (const n of nodes) {
      if (n.children.length === 0 && isComplete(evidenceOf(part(n)))) whole++
      count(n.children)
    }
  }
  count(top)
  return whole >= 2 ? 'doubt' : 'none'
}

// ---------------------------------------------------------------------------
// 3. Separator lines
// ---------------------------------------------------------------------------

/** The row with the name of the recipe: the first title before the ingredients, and not the name of a collection. */
function titleRowOf(rows: Row[]): number {
  let first = -1
  for (let i = 0; i < rows.length; i++) {
    const row = rows[i]
    if (!row.text || isNoise(row.text)) continue
    if (row.section || looksLikeIngredient(stripBullet(row.text)) || NUMBERED_RE.test(row.text)) break
    if (!isTitleRow(row)) {
      if (first >= 0) break
      continue
    }
    if (first < 0 || COLLECTION.test(rows[first].text)) {
      const afterBlank = i === 0 || !rows[i - 1].text
      if (first < 0 || afterBlank) first = i
    }
    if (!COLLECTION.test(rows[first].text)) break
  }
  return first
}

function bySeparators(rows: Row[]): Outcome {
  const styles = [...new Set(rows.map((r) => r.sep).filter((s): s is string => s !== null))]
  let doubt = false
  for (const style of styles) {
    const outcome = bySeparator(rows, style)
    if (outcome === 'doubt') doubt = true
    else if (outcome !== 'none') return outcome
  }
  return doubt ? 'doubt' : 'none'
}

function bySeparator(rows: Row[], style: string): Outcome {
  const chunks: Row[][] = [[]]
  for (const row of rows) {
    if (row.sep === style) chunks.push([])
    else chunks[chunks.length - 1].push(row)
  }
  const parts: Part[] = []
  const other: Row[] = []
  // A chunk that is only a title ("=== / Pancakes / ===") belongs to the chunk below it.
  let carried: Row[] = []
  let doubleNames = 0
  for (const chunk of chunks) {
    if (!hasText(chunk)) continue
    const texts = chunk.filter((r) => r.text !== '')
    if (texts.length === 1 && isTitleRow(texts[0]) && carried.length === 0) {
      carried = chunk
      continue
    }
    const own = [...carried, ...chunk]
    const double = hasText(carried) && titleRowOf(chunk) >= 0 && titleRowOf(own) < carried.length
    carried = []
    const e = evidenceOf(own)
    const at = titleRowOf(own)
    const title = at >= 0 ? nameOf(own[at].text) : ''
    const opensWith = own.find((r) => r.text !== '')
    if (title === '' || opensWith?.section || PIECE_ONLY.test(title)) {
      // Tips, a second ingredient list or a sauce: part of the recipe above the separator.
      if (attach(parts, own)) continue
      if (isRecipeText(e)) return 'none'
      other.push(...own)
    } else if (e.ingredients && !own.some((r) => CONTENTS.test(r.text))) {
      other.push(...own.slice(0, at))
      parts.push({ title, titleRow: own[at], rows: own.slice(at) })
      if (double) doubleNames++
    } else {
      other.push(...own)
    }
  }
  other.push(...carried)
  // The name of a dish stands above the name of its first part, unless every recipe has a second line.
  if (doubleNames > 0 && doubleNames < parts.length) return 'doubt'
  return decide(parts, other)
}

// ---------------------------------------------------------------------------
// 4. A title in front of each Ingredients heading
// ---------------------------------------------------------------------------

function byIngredientHeadings(rows: Row[]): Outcome {
  const lists: number[] = []
  rows.forEach((r, i) => {
    if (r.section === 'ingredients') lists.push(i)
  })
  if (lists.length < 2) return 'none'
  const canStart = (i: number) => (i === 0 || !rows[i - 1].text) && isTitleRow(rows[i]) && !startsLikeStep(rows[i].text)

  const starts: number[] = []
  /** How many separate title lines stand above each list. */
  const names: number[] = []
  lists.forEach((list, n) => {
    const floor = n === 0 ? 0 : lists[n - 1] + 1
    let found = -1
    let titles = 0
    for (let i = list - 1; i >= floor; i--) {
      const row = rows[i]
      if (!row.text) continue
      if (row.section || NUMBERED_RE.test(row.text)) break
      if (canStart(i)) {
        // The topmost of several short lines in a row is the title; the others describe the dish.
        if (found >= 0 && COLLECTION.test(row.text)) break
        found = i
        titles++
      } else if (found >= 0) break
    }
    if (found < 0) return
    starts.push(found)
    names.push(titles)
  })
  // The first recipe must have a name too, and a list without one belongs to the recipe before it.
  if (starts.length < 2 || starts[0] > lists[0]) return 'none'
  // "The Ultimate Burger / Burger Patties / Ingredients": the first name is the dish and the others are its parts.
  // Where every recipe has a second line, that line only describes it.
  if (names.some((count) => count < names[0])) return 'doubt'

  const parts: Part[] = []
  starts.forEach((start, n) => {
    const own = rows.slice(start, starts[n + 1] ?? rows.length)
    const title = nameOf(rows[start].text)
    if (PIECE_ONLY.test(title) && attach(parts, own)) return
    parts.push({ title, titleRow: rows[start], rows: own })
  })
  const before = rows.slice(0, starts[0])
  if (isRecipeText(evidenceOf(before))) return 'doubt'
  // Without a heading or a separator, one part that is no whole recipe is reason enough for doubt.
  return parts.every((p) => isComplete(evidenceOf(p.rows))) ? decide(parts, before) : 'doubt'
}

// ---------------------------------------------------------------------------
// Certain or not
// ---------------------------------------------------------------------------

const titleLevel = (row: Row) => (row.section ? 0 : row.level)

const WAYS: Way[] = [
  { split: byLabels, cuts: () => true },
  {
    split: byHeadings,
    // Every heading of the highest level starts a part, and nothing else does.
    cuts: (rows, parts) => {
      const levels = rows.map(titleLevel).filter((l) => l > 0)
      const top = levels.reduce((a, b) => Math.min(a, b), 6)
      return parts.every((p) => titleLevel(p.titleRow) === top) && levels.filter((l) => l === top).length === parts.length
    },
  },
  {
    split: bySeparators,
    // Every stretch between separators is a part that begins with its title.
    cuts: (rows, parts) => {
      const titles = new Set(parts.map((p) => p.titleRow))
      let starts = 0
      let atStart = true
      for (const row of rows) {
        if (row.sep) atStart = true
        else if (row.text && atStart) {
          if (!titles.has(row)) return false
          starts++
          atStart = false
        }
      }
      return starts === parts.length
    },
  },
  // Titles without any mark are a guess about the words on a line.
  { split: byIngredientHeadings, cuts: () => false },
]

/** Text between the title and the ingredients, other than servings and times. */
function hasPreamble(part: Part): boolean {
  for (const row of part.rows) {
    if (row.section === 'ingredients') return false
    if (row === part.titleRow || !row.text || (LABEL_START_RE.test(row.text) && /\d/.test(row.text))) continue
    return true
  }
  return false
}

/** One part names another in its text: "serve with the garlic yogurt". Then they can belong to one dish. */
function referToEachOther(parts: readonly Part[]): boolean {
  const titles = parts.map((p) => nameWords(p.title))
  return parts.some((p, i) => {
    const own = new Set(titles[i])
    const words = new Set(nameWords(p.rows.filter((r) => r !== p.titleRow).map((r) => r.text).join(' ')))
    return titles.some((title, k) => {
      if (k === i || title.length === 0) return false
      const last = title[title.length - 1]
      return (!own.has(last) && words.has(last)) || title.every((w) => words.has(w))
    })
  })
}

/**
 * True when the structure alone proves separate recipes. No list of dish or piece names is used here: names
 * can never be complete, and a single recipe that opens as a list is worse than a list that is one tap away.
 *   - the text numbers its recipes ("Recipe 1", "Recipe 2"), or there are three or more: two whole recipes can always
 *     be a dish and the sauce or salad that goes with it, and no structure tells that from two dishes,
 *   - labels, headings of one level or separators cut the text, and every piece is a recipe,
 *   - every recipe has one Ingredients heading with amounts and its own heading for the steps,
 *   - nothing stands outside the recipes, and the first one has no text of its own kind above its ingredients:
 *     that can be the title or the introduction of a dish that the others are parts of,
 *   - no recipe names another one.
 */
function isCertain(way: Way, rows: Row[], parts: Part[], other: Row[]): boolean {
  const numbered = parts.every((p) => NUMBERED_LABEL.test(p.titleRow.text))
  if (parts.length < 3 && !numbered) return false
  if (hasText(other) || !way.cuts(rows, parts)) return false
  const whole = parts.every((p) => {
    const e = evidenceOf(p.rows)
    return e.headed && e.method && e.amounts && p.rows.filter((r) => r.section === 'ingredients').length === 1
  })
  if (!whole || (hasPreamble(parts[0]) && !parts.every(hasPreamble))) return false
  return parts.length <= MAX_CERTAIN && !referToEachOther(parts)
}

const NUMBERED_LABEL = /^recipe\s*#?\d{1,3}\s*:/i
/** More parts than this are not compared with each other. */
const MAX_CERTAIN = 200

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------

/**
 * The recipes in a text that looks like several, or null when it holds one, or when that is not clear.
 * Only `certain` may change what a person sees first. Read each one with `parseRecipeText(splitRecipeAsText(recipe))`. Never throws.
 */
export function splitRecipeText(text: string): RecipeSplit | null {
  if (typeof text !== 'string' || text.length > MAX_SPLIT_CHARS) return null
  try {
    const rows = readRows(text)
    for (const way of WAYS) {
      const outcome = way.split(rows)
      if (outcome === 'none') continue
      if (outcome === 'doubt') return null
      return {
        recipes: outcome.parts.map((p) => ({ title: p.title, body: trimmed(p.rows.filter((r) => r !== p.titleRow)) })),
        other: trimmed(outcome.other.filter((r) => r.sep === null)),
        certain: isCertain(way, rows, outcome.parts, outcome.other),
      }
    }
    return null
  } catch {
    return null
  }
}

/** One recipe of a split as text for `parseRecipeText`: the title is stated, so the parser does not guess it. */
export function splitRecipeAsText(recipe: SplitRecipe): string {
  return `Title: ${recipe.title}\n${recipe.body}`
}
