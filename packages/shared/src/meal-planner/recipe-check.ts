/**
 * The check of a recipe that a model wrote (docs/specs/recipe-ideas.md, section 8). Pure and
 * deterministic: no AI, no network, no clock. It decides whether a person sees the recipe at all, and
 * what they must read before they can save it.
 *
 * It fails closed. An error inside the check, a field nobody asked for, a letter or a line it cannot
 * read, a missing list: each of these rejects. "No problem" is only said about words it knows, and a
 * word it does not know is shown to the person.
 *
 * It asks `eligibility.ts`, the same rules as the planner, about the title and the ingredients as they
 * are, so it is never less strict than the planner. Then it asks the same rules about the description
 * and every step, where the planner does not look.
 *
 * WHAT IT CANNOT FIND, whatever is added to the lists: what is inside a bought product (a curry paste
 * with shrimp, a stock cube with wheat), a brand or a dish whose name does not tell, traces, and
 * whether a food was handled near an allergen. That is why mixtures are listed as "read the label",
 * and why every screen that shows a result must say so (`ALLERGY_DISCLAIMER` in the app). It is a
 * convenience filter, not an allergy guarantee.
 */
import { isSectionHeader, parseIngredientLine, singularizeWord } from '../ingredients'
import { ingredientStorageKey } from '../ingredients/normalize'
import { animalWords } from '../recipe-import/diet'
import { ALLERGEN_ALIASES, createAnalyzer, normalizeTag, readings, type Analyzer, type ExclusionTerm } from './analyze'
import { breaksVegDiet, dietaryRules, dietBreaker, isDietaryRestriction, scanWords, type DietaryRestriction, type GeneratedScan } from './dietary'
import { foodRules, whyLeftOut, type FoodConstraints, type FoodRules } from './eligibility'
import {
  ACTION_WORDS,
  BASICS,
  DISHES,
  FOODS,
  GENERAL_NAMES,
  IMITATIONS,
  KITCHEN_WORDS,
  MIXED_PRODUCTS,
  NOT_FOOD_PHRASES,
  PARTS,
  PRODUCT_SHAPES,
  QUALIFIERS,
  SOY_FATS,
  TASTES,
  VAGUE_IN_STEP,
  VAGUE_PARTS,
  wordsIn,
} from './foods'
import { withoutAdvice, type RemovedAdvice } from './recipe-advice'

/** A recipe as a model writes it: these four fields and no other. */
export interface AiRecipe {
  title: string
  description: string
  ingredients: string[]
  steps: string[]
}

export const MIN_GENERATED_INGREDIENTS = 2
export const MAX_GENERATED_INGREDIENTS = 40
export const MAX_GENERATED_STEPS = 40
export const MAX_GENERATED_LINE = 500
export const MAX_GENERATED_TITLE = 200

export type RecipeProblem =
  /** The form is wrong: a field is missing, unknown, empty, too long or too many, or there is a web address. */
  | { code: 'form'; what: 'fields' | 'title' | 'ingredients' | 'steps' | 'too_long' | 'too_many' | 'web_address'; text: string }
  /** Something the check cannot read: another alphabet, a picture, a word with a sign or a digit in it, a line without a name. */
  | { code: 'unreadable'; text: string }
  /** An ingredient the family leaves out. `what` is the family's own word for it ("peanut", "dairy"). */
  | { code: 'left_out'; what: string; text: string }
  /** A diet of the family. `what` is the diet ("vegetarian"). */
  | { code: 'diet'; what: string; text: string }
  /** A step uses a food that is not in the ingredient list. */
  | { code: 'not_listed'; what: string; text: string }
  /** The title promises something about allergies or safety that nobody checked. */
  | { code: 'claim'; text: string }
  /** The check itself did not finish, or the family's settings could not be read. */
  | { code: 'failed' }

export type ReviewItem =
  /** A bought mixture: only the label tells what is in it. */
  | { kind: 'label'; name: string }
  /** An ingredient that is in none of the app's lists. */
  | { kind: 'unknown'; name: string }
  /** Something a step uses that the list does not name: salt and pepper, or a sauce the recipe may make itself. */
  | { kind: 'unlisted'; name: string }
  /** Words outside the ingredient list that the app does not know. One of them can be a food. */
  | { kind: 'words'; words: string[] }

export type RecipeCheck =
  | { ok: false; problem: RecipeProblem }
  | {
      ok: true
      /** The recipe to show: without invisible characters, storage tips and safety advice. */
      recipe: AiRecipe
      /** What the person has to look at. */
      review: ReviewItem[]
      /** True when the household has food settings and there is something to look at: saving needs a tick. */
      mustConfirm: boolean
      /** Diets and tags the text cannot prove ("kosher"). The recipe is saved without them, so the planner leaves it out until somebody adds the tag. */
      unconfirmed: string[]
      /** What was taken out of the model's text. */
      removed: RemovedAdvice[]
      /** Meat, poultry, fish or egg is in it: show the fixed sentence about cooking it through. */
      cookThrough: boolean
    }

export interface RecipeCheckOptions {
  /**
   * The text was changed by a person in the form. Their own storage tip or title is their business;
   * the food rules and the form are checked in the same way.
   */
  edited?: boolean
}

/** What `reject` throws. No class: `instanceof` of a class that extends Error depends on how the app is compiled. */
interface Rejection {
  rejected: RecipeProblem
}
const reject = (problem: RecipeProblem): never => {
  const thrown: Rejection = { rejected: problem }
  throw thrown
}
const problemOf = (thrown: unknown): RecipeProblem =>
  typeof thrown === 'object' && thrown !== null && 'rejected' in thrown ? (thrown as Rejection).rejected : { code: 'failed' }

/**
 * Check a recipe that a model wrote against the family's food settings. `recipe` is whatever the model
 * answered. Never throws: whatever goes wrong is a rejection.
 */
export function checkGeneratedRecipe(recipe: unknown, rules: FoodConstraints, options: RecipeCheckOptions = {}): RecipeCheck {
  try {
    return check(recipe, familyRules(rules), options.edited === true)
  } catch (err) {
    return { ok: false, problem: problemOf(err) }
  }
}

// --- the family's settings ------------------------------------------------------------------------------------

interface Watch {
  problem: 'left_out' | 'diet'
  what: string
  /** The planner's test for one line. */
  hit: (line: string) => boolean
  /** Names of one word, to find them misspelled or run together, and the names of more words without the spaces. */
  single: ReadonlySet<string>
  joined: ReadonlySet<string>
}

interface FamilyRules {
  planner: FoodRules
  analyzer: Pick<Analyzer, 'findExcluded' | 'analyzeRecipe'>
  watches: Watch[]
  unconfirmed: string[]
  restricted: boolean
}

const ALLERGEN_DIETS: Partial<Record<DietaryRestriction, readonly string[]>> = {
  'dairy-free': ['dairy'],
  'nut-free': ['tree nut', 'peanut'],
  'gluten-free': ['gluten'],
  kosher: ['shellfish'],
  paleo: ['dairy', 'gluten', 'soy', 'peanut'],
}
const SCANNED_DIETS: readonly GeneratedScan[] = ['halal', 'kosher', 'keto', 'low-carb', 'paleo']

const isTextList = (v: unknown): v is string[] => Array.isArray(v) && Array.from(v as unknown[]).every((x) => typeof x === 'string')

/** One list of settings. A single text is a list of one, as in the planner. Anything else that is not a list of texts cannot be enforced. */
function settingsList(v: unknown): string[] {
  if (v === undefined || v === null) return []
  const list = typeof v === 'string' ? [v] : v
  return isTextList(list) ? list : reject({ code: 'failed' })
}

/** The last settings and what they compile to: "gluten" alone has more than 200 names, and the form checks after every change. */
let kept: { key: string; rules: FamilyRules } | null = null

function familyRules(given: FoodConstraints): FamilyRules {
  if (typeof given !== 'object' || given === null) return reject({ code: 'failed' })
  const wantedTags = settingsList(given.includeTags)
  const diets = settingsList(given.dietaryRestrictions)
  const leaveOut = settingsList(given.excludeIngredients)
  const key = JSON.stringify([wantedTags, diets, leaveOut])
  if (kept?.key !== key) kept = { key, rules: compileRules(wantedTags, diets, leaveOut) }
  return kept.rules
}

function compileRules(wantedTags: string[], givenDiets: string[], leaveOut: string[]): FamilyRules {
  // "Every recipe must carry the tag vegetarian" is the diet, for a recipe that comes without tags.
  const diet = dietaryRules([...givenDiets, ...wantedTags.filter((t) => isDietaryRestriction(normalizeTag(t)))])
  const planner = foodRules({ dietaryRestrictions: diet.restrictions, excludeIngredients: leaveOut })
  // The tag is missing on every generated recipe. That is said in `unconfirmed`, it does not reject.
  planner.includeTags = []
  const analyzer = createAnalyzer([])
  const termHit = (term: ExclusionTerm) => (line: string) => analyzer.findExcluded(analyzer.analyzeRecipe({ id: 'line', title: '', ingredients: [line] }), [term]) !== null
  const watches: Watch[] = []
  const watch = (problem: Watch['problem'], what: string, hit: Watch['hit'], names: Iterable<string>) => {
    const all = [...names]
    watches.push({ problem, what, hit, single: new Set(all.filter((n) => !n.includes(' '))), joined: new Set(all.map((n) => n.replace(/ /g, '')).filter((n) => n.length >= 5)) })
  }
  const watchTerm = (problem: Watch['problem'], what: string, name: string) => {
    const term = foodRules({ excludeIngredients: [name] }).excludeTerms[0]
    // A name without a single letter or digit cannot be looked for, so nothing can be said about any recipe.
    if (term === undefined) return reject({ code: 'failed' })
    return watch(problem, what, termHit(term), term.variants.map((v) => v.join(' ')))
  }
  for (const name of leaveOut) watchTerm('left_out', name.trim(), name)
  for (const name of diet.restrictions) {
    if (name === 'vegan' || name === 'vegetarian') watch('diet', name, (line) => breaksVegDiet(name, '', [line]), animalWords(name))
    const scan = SCANNED_DIETS.find((s) => s === name)
    if (scan !== undefined) watch('diet', name, (line) => dietBreaker(scan, '', [line]) !== null, scanWords(scan))
    for (const group of ALLERGEN_DIETS[name] ?? []) watchTerm('diet', name, group)
  }
  const proven = new Set<string>(['vegetarian', 'vegan', 'dairy-free', 'nut-free', 'gluten-free'])
  const unconfirmed = [...diet.restrictions.filter((r) => !proven.has(r)), ...diet.unknown, ...wantedTags.filter((t) => normalizeTag(t) !== '' && !isDietaryRestriction(normalizeTag(t)))]
  return { planner, analyzer, watches, unconfirmed: [...new Set(unconfirmed.map((t) => t.trim()))], restricted: watches.length > 0 || diet.unknown.length > 0 }
}

// --- reading a text ---------------------------------------------------------------------------------------------

/** Letters that do not come apart when accents are taken off, and look or sound like these. */
const LETTERS: Readonly<Record<string, string>> = { ß: 'ss', æ: 'ae', Æ: 'AE', œ: 'oe', Œ: 'OE', ø: 'o', Ø: 'O', ł: 'l', Ł: 'L', đ: 'd', Đ: 'D', ı: 'i', ð: 'd', þ: 'th' }
/** The dairy product, written with numbers. No other reading of a step would find a food in it. */
const HALF_AND_HALF = /\b1\/2 ?(?:&|\+|and|n) ?1\/2\b/gi
const TRADE_MARKS = /[\u2122\u00ae\u00a9]/g

/** The text with plain letters: "ﬂour" and "ｆｌｏｕｒ" are flour, "crème" is creme, "½" is 1/2. */
const fold = (text: string): string =>
  text.replace(TRADE_MARKS, ' ').normalize('NFKD').replace(/\p{M}/gu, '').replace(/[ßæÆœŒøØłŁđĐıðþ]/g, (c) => LETTERS[c]).replace(/\u2044/g, '/').replace(/[\u2018\u2019\u02bc]/g, "'").replace(HALF_AND_HALF, 'half and half')

const PICTURE = /\p{Extended_Pictographic}|\ufffd/u
const NO_TEXT = /[\p{Cc}\p{Cs}\p{Co}\p{Cn}]/u
/** A sign between two letters hides a word: "pea*nut", "nu_ts". A slash, a hyphen, a dot and an apostrophe are normal there. */
const SIGN_IN_WORD = /[a-z][*@#$^~|\\{}_=<>+][a-z]/i
const MARKUP = /<\s*[a-z/!]/i
const WEB_ADDRESS = /:\/\/|\bwww\.|[^\s@]@[^\s@]+\.[a-z]|\b[a-z0-9-]+\.(?:com|net|org|info|io|app|dev|edu|gov|shop|store|link|xyz|co\.uk|co|de|fr|es|it|ru|cn|me|tv|ly)(?=\/|\b(?!\.[a-z]))/i
/** What may follow a number without a space: "200g", "9x13", "1st". */
const AFTER_NUMBER = new Set('g gr kg mg ml l cl dl oz lb lbs cm mm in inch f c x h hr hrs min mins s sec st nd rd th tbsp tsp cup cups qt pt pcs ct deg'.split(' '))
const LETTER_BY_LETTER = /(?:^|[^a-z0-9'])[a-z](?:[^a-z0-9']{1,3}[a-z]){2,}(?![a-z0-9])/i

function mixesDigits(folded: string): boolean {
  for (const token of folded.toLowerCase().match(/[a-z0-9]+/g) ?? []) {
    if (!/[a-z]/.test(token) || !/[0-9]/.test(token)) continue
    const m = /^(?:\d+x)?\d+([a-z]+)$/.exec(token)
    if (!/^\d+x\d+$/.test(token) && !/^x\d+$/.test(token) && (m === null || !AFTER_NUMBER.has(m[1]))) return true
  }
  return false
}

/** The text a person will see, after everything that cannot be read was refused. Invisible characters are gone. */
function readable(text: string, max: number): string {
  const all = readings(text)
  const clean = all[all.length - 1].trim()
  const shown = clean.slice(0, 80)
  if (text.length > max) reject({ code: 'form', what: 'too_long', text: shown })
  if (NO_TEXT.test(clean) || PICTURE.test(clean.replace(TRADE_MARKS, ''))) reject({ code: 'unreadable', text: shown })
  if (WEB_ADDRESS.test(clean)) reject({ code: 'form', what: 'web_address', text: shown })
  const folded = fold(clean)
  const foreign = /[\p{L}\p{N}]/u.test(folded.replace(/[a-z0-9]/gi, ''))
  if (foreign || SIGN_IN_WORD.test(folded) || MARKUP.test(folded) || LETTER_BY_LETTER.test(folded) || mixesDigits(folded)) reject({ code: 'unreadable', text: shown })
  return clean
}

function readForm(input: unknown): AiRecipe {
  const bad = (what: 'fields' | 'title' | 'ingredients' | 'steps' | 'too_many') => reject({ code: 'form', what, text: '' })
  if (typeof input !== 'object' || input === null || Array.isArray(input)) return bad('fields')
  const { title, description, ingredients, steps, ...others } = input as Record<string, unknown>
  if (Reflect.ownKeys(others).length > 0 || typeof description !== 'string') return bad('fields')
  if (typeof title !== 'string') return bad('title')
  if (!isTextList(ingredients) || ingredients.some((l) => l.trim() === '')) return bad('ingredients')
  if (!isTextList(steps) || steps.some((l) => l.trim() === '')) return bad('steps')
  if (ingredients.length > MAX_GENERATED_INGREDIENTS || steps.length > MAX_GENERATED_STEPS) return bad('too_many')
  return { title, description, ingredients: [...ingredients], steps: [...steps] }
}

// --- words ------------------------------------------------------------------------------------------------------

/** Names of two to four words that must be read as one ("ice cream", "trail mix"), by their first word. */
const PHRASES = new Map<string, string[][]>()
/** Every single word any list knows. */
const KNOWN = new Set<string>([...KITCHEN_WORDS, ...QUALIFIERS, ...ACTION_WORDS, ...Object.keys(GENERAL_NAMES), 'water', 'ice'])
/** Those that say something without the rest of their name. "Manis" is known in "kecap manis", and alone it is a word nobody knows. */
const KNOWN_ALONE = new Set<string>([...KNOWN, ...Object.values(GENERAL_NAMES).flatMap((names) => [...names])])
/** The diet lists have made-up plurals too ("camarones" beside "camaron"): only a name whose singular is in the list is a name. */
const ANIMAL_NAMES = [...animalWords('vegan')].map((n) => wordsIn(n).join(' ')).filter((n) => animalWords('vegetarian').has(n) || animalWords('vegan').has(n))
for (const list of [FOODS, MIXED_PRODUCTS, DISHES, PARTS, Object.entries(ALLERGEN_ALIASES).flat(2), ANIMAL_NAMES, ...SCANNED_DIETS.map(scanWords)]) {
  for (const name of list) {
    const w = wordsIn(name)
    for (const one of w) KNOWN.add(one)
    if (w.length === 1) KNOWN_ALONE.add(w[0])
    else PHRASES.set(w[0], [...(PHRASES.get(w[0]) ?? []), w])
  }
}
for (const p of NOT_FOOD_PHRASES) for (const one of p) KNOWN.add(one)

const phraseAt = (w: readonly string[], i: number, phrase: readonly string[]): boolean => i + phrase.length <= w.length && phrase.every((p, j) => w[i + j] === p)

/** The words of a piece that no list knows, neither alone nor as a part of a longer name. */
function strangersIn(w: readonly string[]): string[] {
  const inName = new Array<boolean>(w.length).fill(false)
  for (let i = 0; i < w.length; i++) {
    for (const p of [...(PHRASES.get(w[i]) ?? []), ...NOT_FOOD_PHRASES]) if (phraseAt(w, i, p)) inName.fill(true, i, i + p.length)
  }
  return w.filter((x, i) => !inName[i] && !KNOWN_ALONE.has(x))
}

/** Words between two breaks (punctuation or a number), with the sign that ended them. */
interface Piece {
  words: string[]
  end: string
}

function piecesOf(folded: string): Piece[] {
  const out: Piece[] = []
  for (const part of folded.replace(/[&+]/g, ' and ').split(/([,;:()[\]/.!?"\u2022\u2013\u2014\u201c\u201d]|\d+)/)) {
    if (/^(?:\d+|[^\p{L}\s])$/u.test(part)) {
      // The end of a sentence stays one, whatever follows it.
      if (out.length > 0 && !'.!?'.includes(out[out.length - 1].end)) out[out.length - 1].end = /^\d/.test(part) ? ',' : part
      continue
    }
    const words = wordsIn(part)
    if (words.length > 0) out.push({ words, end: ',' })
  }
  return out
}

/** Words that can stand after a verb. "Toast the bread", not "toast with jam". */
const AFTER_VERB = new Set('the a an each all it them your both this these until out up remaining together'.split(' '))
const AFTER_FIRST_VERB = new Set([...AFTER_VERB, ...'in for over tightly lightly gently about briefly some any half finely'.split(' ')])
const BEFORE_VERB = new Set('and then to or gently lightly finely now just carefully'.split(' '))
/** What a flour or a starch makes. In the steps these mean the mixture, when something in the list can make one. */
const MIXTURES = new Set(['batter', 'dough', 'crust'])
const MAKES_MIXTURE = new Set('flour starch cornstarch meal cornmeal oat polenta masa potato cauliflower egg banana almond coconut chickpea rice'.split(' '))

/** "Top with the spread" is a food, "spread the batter" is not. The word is an action nearly everywhere, so it is a food only here. */
const BEFORE_SPREAD = new Set('the a your this with of'.split(' '))

type Mark = 'kitchen' | 'food'

/** Which words of a piece can name a food. Tools, verbs, sizes and little words cannot. */
function markWords(w: readonly string[], listed: ReadonlySet<string>): Mark[] {
  const marks: Mark[] = w.map((x) => (KITCHEN_WORDS.has(x) && !QUALIFIERS.has(x) ? 'kitchen' : 'food'))
  const whole = new Array<boolean>(w.length).fill(false)
  for (let i = 0; i < w.length; i++) {
    for (const p of PHRASES.get(w[i]) ?? []) if (phraseAt(w, i, p)) for (let j = 0; j < p.length; j++) whole[i + j] = true
  }
  w.forEach((x, i) => {
    if (whole[i] || (x === 'spread' && BEFORE_SPREAD.has(w[i - 1]))) marks[i] = 'food'
    else if (ACTION_WORDS.has(x) && i + 1 < w.length) {
      const next = w[i + 1]
      const first = i === 0 && (AFTER_FIRST_VERB.has(next) || (!KITCHEN_WORDS.has(next) && KNOWN.has(next)))
      const sprinkling = x === 'sprinkle' && next !== 'on' && (i === 0 || BEFORE_VERB.has(w[i - 1]))
      const timed = next === 'for' && (i === 0 || BEFORE_VERB.has(w[i - 1])) && (i + 2 === w.length || w.includes('minute') || w.includes('second'))
      if (first || sprinkling || timed || (i > 0 && BEFORE_VERB.has(w[i - 1]) && AFTER_VERB.has(next))) marks[i] = 'kitchen'
    }
    if (!whole[i] && MIXTURES.has(x) && [...MAKES_MIXTURE].some((m) => listed.has(m))) marks[i] = 'kitchen'
  })
  for (const p of NOT_FOOD_PHRASES) {
    for (let i = 0; i < w.length; i++) if (phraseAt(w, i, p)) for (let j = 0; j < p.length; j++) marks[i + j] = 'kitchen'
  }
  return marks
}

/** The names in a run of words, the longest first at each place, and the single words between them. */
function namesIn(run: readonly string[]): string[] {
  const out: string[] = []
  for (let i = 0; i < run.length; ) {
    let best: readonly string[] = [run[i]]
    for (const p of PHRASES.get(run[i]) ?? []) if (p.length > best.length && phraseAt(run, i, p)) best = p
    out.push(best.join(' '))
    i += best.length
  }
  return out
}

/** Number of single changes (a letter more, less, other, or two swapped) between two words, or 3 when it is more than 2. */
function changes(a: string, b: string): number {
  if (Math.abs(a.length - b.length) > 2) return 3
  let before: number[] = []
  let last = Array.from({ length: b.length + 1 }, (_, j) => j)
  for (let i = 1; i <= a.length; i++) {
    const row = [i]
    for (let j = 1; j <= b.length; j++) {
      let v = Math.min(last[j] + 1, row[j - 1] + 1, last[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1))
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) v = Math.min(v, before[j - 2] + 1)
      row.push(v)
    }
    before = last
    last = row
  }
  return Math.min(3, last[b.length])
}

/** A name of the watch that is written wrongly ("penut"), run together ("almondbutter") or apart ("pea nut"). */
function disguised(w: readonly string[], watch: Watch): boolean {
  for (let i = 0; i < w.length; i++) {
    let text = w[i]
    if (watch.joined.has(text) && !watch.single.has(text)) return true
    for (let n = 1; n < 3 && i + n < w.length; n++) {
      text += w[i + n]
      if (watch.single.has(text) && text.length >= 5) return true
    }
    const word = w[i]
    if (KNOWN.has(word) || word.length < 5) continue
    for (const name of watch.single) {
      if (name.length >= 4 && word.length > name.length && (word.startsWith(name) || word.endsWith(name))) return true
      const most = name.length >= 8 && word.length >= 8 ? 2 : 1
      // "Peantus" keeps its s, because words in -us are no plurals.
      if (name.length >= 5 && (changes(word, name) <= most || (word.endsWith('s') && changes(word.slice(0, -1), name) <= most))) return true
    }
  }
  return false
}

// --- the check ----------------------------------------------------------------------------------------------------

interface Line {
  text: string
  words: string[]
  pieces: string[][]
  set: ReadonlySet<string>
  /** The name of the ingredient: without amount, unit and note. '' for a heading. */
  item: string
  itemWords: string[]
}

function check(input: unknown, family: FamilyRules, edited: boolean): RecipeCheck {
  const given = readForm(input)
  const title = readable(given.title, MAX_GENERATED_TITLE)
  const description = readable(given.description, MAX_GENERATED_LINE)
  const ingredients = given.ingredients.map((l) => readable(l, MAX_GENERATED_LINE))
  const steps = given.steps.map((l) => readable(l, MAX_GENERATED_LINE))
  if (title === '') reject({ code: 'form', what: 'title', text: '' })

  // 1. The planner's own answer, on the model's text as it came: never less strict than the planner.
  const asGiven = { id: 'generated', title: given.title, ingredients: given.ingredients }
  const { analyzer } = family
  const plannerSays = whyLeftOut('generated', asGiven, analyzer.analyzeRecipe(asGiven), family.planner, analyzer)

  // 2. The same rules line by line, to say which line it was, and for names in disguise.
  const lookAt = (shown: string, text: string, runs: ReadonlyArray<readonly string[]>) => {
    for (const watch of family.watches) if (watch.hit(text) || runs.some((w) => disguised(w, watch))) reject({ code: watch.problem, what: watch.what, text: shown.slice(0, 120) })
  }
  const lookAtText = (text: string) => {
    const all = readings(text)
    for (const reading of all) lookAt(all[all.length - 1].trim(), fold(reading), piecesOf(fold(reading)).map((p) => p.words))
  }
  given.ingredients.forEach(lookAtText)
  lookAtText(given.title)
  if (plannerSays !== null) reject({ code: 'failed' })

  const lines = ingredients.map(readLine)
  const named = lines.filter((l) => l.item !== '')
  if (named.length < MIN_GENERATED_INGREDIENTS) reject({ code: 'form', what: 'ingredients', text: '' })

  // 3. The description and the steps: the same rules, and every food must be in the list.
  const review = createReview()
  for (const line of named) review.ingredient(line, family.watches)
  const listed = new Set(named.flatMap((l) => l.words))
  const sources = [...named.map((l) => l.pieces), piecesOf(fold(title)).map((p) => p.words)]
  const lookAtProse = (raw: string, clean: string, uses: boolean) => {
    for (const reading of readings(raw)) {
      const prose = readProse(fold(reading), listed, sources)
      for (const text of prose.texts) lookAt(clean, text, [])
      lookAt(clean, '', prose.runs)
    }
    const prose = readProse(fold(clean), listed, sources)
    for (const run of prose.runs) {
      if (!uses) continue
      for (const name of namesIn(run)) usedInStep(name, clean, named, review)
      pairsInStep(run, named, review)
    }
    review.unknownWords(prose.pieces, listed)
    review.unknownNouns(prose.nouns, listed)
  }
  lookAtProse(given.description, description, false)
  given.steps.forEach((s, i) => lookAtProse(s, steps[i], true))
  review.unknownWords(piecesOf(fold(title)).map((p) => p.words), listed)
  for (const line of lines) review.unknownWords(line.pieces, new Set(line.itemWords))

  // 4. What a model must not say. Its text was checked with it, so nothing hides in a sentence that is dropped.
  const removed = new Set<RemovedAdvice>()
  const strip = (text: string): string => {
    if (edited) return text
    const rest = withoutAdvice(text)
    for (const r of rest.removed) removed.add(r)
    return rest.text
  }
  if (!edited && withoutAdvice(title).removed.includes('safety')) reject({ code: 'claim', text: title })
  const recipe = { title, description: strip(description), ingredients, steps: steps.map(strip).filter((s) => s !== '') }
  if (recipe.steps.length === 0) reject({ code: 'form', what: 'steps', text: '' })

  const items = review.items()
  return {
    ok: true,
    recipe,
    review: items,
    // Salt and pepper that the list forgot hold nothing a family leaves out. They are shown, and ask for no tick.
    mustConfirm: family.restricted && items.some((i) => i.kind !== 'unlisted' || !BASICS.has(i.name)),
    unconfirmed: [...family.unconfirmed],
    removed: [...removed],
    cookThrough: breaksVegDiet('vegetarian', title, ingredients) || lines.some((l) => l.set.has('egg') || l.set.has('yolk')),
  }
}

function readLine(text: string): Line {
  const folded = fold(text)
  const pieces = piecesOf(folded).map((p) => p.words)
  const words = pieces.flat()
  const header = isSectionHeader(text)
  const item = header ? '' : parseIngredientLine(text).item.trim()
  const inItem = piecesOf(fold(item)).flatMap((p) => p.words)
  // "Boneless, skinless chicken thighs": the part before the comma names no food, so the whole line is read.
  const itemWords = inItem.length > 0 && !header && inItem.every((w) => (QUALIFIERS.has(w) || KITCHEN_WORDS.has(w)) && !FOODS.has(w)) ? words : inItem
  if (!header && itemWords.length === 0) reject({ code: 'unreadable', text: text.slice(0, 80) })
  return { text, words, pieces, set: new Set([...words, ...ingredientStorageKey(fold(item)).split(' ')]), item, itemWords }
}

/** Butters that are no kind of butter: "the butter" is not the almond butter. */
const NO_BUTTER = new Set('peanut almond cashew hazelnut pecan walnut pistachio macadamia nut seed sunflower sesame cocoa shea apple cookie'.split(' '))

/**
 * True when a run of words in a step names what a line of the list names: all its words are in the
 * line, and the last one is the thing itself there. "Butter" is not the butter beans, "cream" is not the
 * cream of tartar, and "rice" is not the rice vinegar. A single general name counts too: "the pasta" is
 * the gluten-free penne.
 */
function meansListed(run: readonly string[], line: ReadonlyArray<readonly string[]>): boolean {
  const all = line.flat()
  const last = run[run.length - 1]
  const general = run.length === 1 ? GENERAL_NAMES[last] : undefined
  if (general === undefined && !run.every((x) => all.includes(x))) return false
  return line.some((w) =>
    w.some((x, i) => {
      if (x !== last && !general?.has(x)) return false
      const next = w[i + 1]
      if (next !== undefined && (next === 'of' || !KITCHEN_WORDS.has(next))) return false
      return !(run.length === 1 && x === 'butter' && NO_BUTTER.has(w[i - 1]))
    }),
  )
}

/**
 * A description or a step, made ready for the food rules. Two things are taken out of it: words that
 * name no food ("muffin tin", "toast the seeds"), and a name that means something in the list. "Cook
 * the pasta" means the gluten-free pasta of the list, which has passed. That holds only when the whole
 * run of words is in one line: "whole milk" is not the oat milk, and "soy sauce" is not soy milk and
 * tomato sauce. `texts` keeps "gluten-free" from reaching further than its own few words.
 */
function readProse(folded: string, listed: ReadonlySet<string>, sources: ReadonlyArray<ReadonlyArray<readonly string[]>>): { texts: string[]; runs: string[][]; pieces: string[][]; nouns: string[] } {
  const texts: string[] = []
  const runs: string[][] = []
  const pieces: string[][] = []
  const nouns: string[] = []
  let text = ''
  for (const piece of piecesOf(folded)) {
    const w = piece.words
    const marks = markWords(w, listed)
    pieces.push(w)
    // "Stir in the char": no verb stands there, so it is a food, and one that no list of foods has.
    nouns.push(...w.filter((x, i) => ACTION_WORDS.has(x) && marks[i] === 'food' && !isNamed(x)))
    for (let i = 0; i < w.length; ) {
      if (marks[i] === 'kitchen' && !(w[i] === 'of' && i > 0 && marks[i - 1] === 'food' && marks[i + 1] === 'food')) {
        text += w[i] === 'or' ? ' or ' : ' ; xx ; '
        i++
        continue
      }
      let end = i
      while (end < w.length && (marks[end] === 'food' || (w[end] === 'of' && marks[end + 1] === 'food'))) end++
      const run = w.slice(i, end)
      if (sources.some((s) => meansListed(run, s))) text += ' ; xx ; '
      else {
        text += ` ${run.join(' ')} `
        runs.push(run.filter((x) => x !== 'of' || run.length > 2))
      }
      i = end
    }
    if ('.!?'.includes(piece.end)) {
      texts.push(text)
      text = ''
    } else text += piece.end === '/' ? ' / ' : ' , '
  }
  texts.push(text)
  return { texts, runs, pieces, nouns }
}

/** Products that are a food made into something else, so the food alone in the list is not enough. */
const MADE_OF = new Set('milk butter cream cheese yogurt sauce paste oil flour broth stock noodle bread powder'.split(' '))

function covered(name: string, lines: readonly Line[]): boolean {
  const words = name.split(' ')
  const key = ingredientStorageKey(name).split(' ')
  const head = words[words.length - 1]
  const general = words.length === 1 ? GENERAL_NAMES[singularizeWord(name)] : undefined
  return lines.some(
    (l) =>
      words.every((w) => l.set.has(w)) ||
      key.every((w) => l.set.has(w)) ||
      (general !== undefined && l.words.some((w) => general.has(w))) ||
      // "Heat the olive oil" when the list says "2 tbsp oil", and the juice of the lemon that is listed.
      (words.length > 1 && l.itemWords.length === 1 && l.itemWords[0] === head) ||
      (words.length === 2 && head === 'juice' && l.set.has(words[0])),
  )
}

/**
 * Steps where such a name is no ingredient: the seeds taken out of a pepper (or "seed" as an action), the
 * seasoning that is tasted, the bars that are cut. The action must be next to the name: "cut the zucchini
 * and top with seeds" uses seeds.
 */
const SAYS_NO_FOOD: Readonly<Record<string, RegExp>> = {
  seed: /^(?![^]*\bseeds\b)|\b(?:scrap|scoop|remov|discard)\w*(?: \w+){0,3} seeds\b|\bseeds(?: \w+){0,3} (?:remov|discard|scoop|scrap)/i,
  seasoning: /\b(?:tast|adjust|check)\w*(?: \w+){0,3} seasoning/i,
  bar: /\b(?:cut|slic|break|form|shap|press|cool)\w*(?: \w+){0,4} bars?\b/i,
  loaf: /\b(?:shap|form|cool|slic|cut|transfer|turn|brush|bak|remov)\w*(?: \w+){0,4} loa(?:f|ves)\b/i,
}

function usedInStep(name: string, step: string, lines: readonly Line[], review: Review): void {
  const product = VAGUE_IN_STEP.has(name) || MIXED_PRODUCTS.has(name) || FOODS.has(name) || (isAllergenName(name) && !PARTS.has(name))
  if ((!product && !DISHES.has(name)) || covered(name, lines)) return
  // A sauce or a stew can be what the recipe itself makes, so it is shown and not rejected.
  if (VAGUE_IN_STEP.has(name)) {
    if (!SAYS_NO_FOOD[name]?.test(step)) review.unlisted(name)
  } else if (BASICS.has(name) || DISHES.has(name)) review.unlisted(name)
  else if (!PARTS.has(name)) reject({ code: 'not_listed', what: name, text: step.slice(0, 120) })
}

/** "Chicken broth" in a step, with chicken and vegetable broth in the list: each word is listed, the product is not. */
function pairsInStep(run: readonly string[], lines: readonly Line[], review: Review): void {
  for (let i = 1; i < run.length; i++) {
    const pair = `${run[i - 1]} ${run[i]}`
    if (MADE_OF.has(run[i]) && (FOODS.has(run[i - 1]) || MIXED_PRODUCTS.has(run[i - 1])) && !covered(pair, lines)) review.unlisted(pair)
  }
}

/** Collects what a person has to look at, each thing once. */
interface Review {
  ingredient(line: Line, watches: readonly Watch[]): void
  unlisted(name: string): void
  /** Words that no list knows. The ones in `except` are shown with their ingredient. */
  unknownWords(pieces: ReadonlyArray<readonly string[]>, except: ReadonlySet<string>): void
  unknownNouns(nouns: readonly string[], except: ReadonlySet<string>): void
  items(): ReviewItem[]
}

function createReview(): Review {
  const found = new Map<string, ReviewItem>()
  const words = new Set<string>()
  const add = (item: Exclude<ReviewItem, { kind: 'words' }>): void => {
    const key = item.name.toLowerCase()
    if (!found.has(key)) found.set(key, item)
  }
  return {
    ingredient(line, watches) {
      const names = namesIn(line.itemWords)
      const isFood = names.some((n) => isNamed(n) || n === 'water' || n === 'ice' || GENERAL_NAMES[n] !== undefined)
      if (!isFood || strangersIn(line.itemWords).length > 0) add({ kind: 'unknown', name: line.item })
      else if (names.some((n, i) => names[i + 1] !== 'free' && isProduct(n)) || isImitation(line.itemWords, names, watches)) add({ kind: 'label', name: line.item })
    },
    unlisted(name) {
      add({ kind: 'unlisted', name })
    },
    unknownWords(pieces, except) {
      for (const w of pieces.flatMap(strangersIn)) {
        const taste = Object.prototype.hasOwnProperty.call(TASTES, w) ? TASTES[w] : undefined
        const named = taste !== undefined && (except.has(taste) || [...(GENERAL_NAMES[taste] ?? [])].some((n) => except.has(n)))
        if (!except.has(w) && !named) words.add(w)
      }
    },
    unknownNouns(nouns, except) {
      for (const w of nouns) if (!except.has(w)) words.add(w)
    },
    items() {
      return words.size > 0 ? [...found.values(), { kind: 'words', words: [...words] }] : [...found.values()]
    },
  }
}

/** Names from the allergen and diet lists: known foods, although a household without that rule may have them. */
const ALLERGEN_NAMES: ReadonlySet<string> = new Set([...Object.entries(ALLERGEN_ALIASES).flat(2), ...ANIMAL_NAMES, ...SCANNED_DIETS.flatMap((s) => [...scanWords(s)])].map((n) => wordsIn(n).join(' ')))
const isAllergenName = (name: string): boolean => ALLERGEN_NAMES.has(name)
/** True when a list of foods, products, dishes or parts has the word. */
const isNamed = (name: string): boolean => FOODS.has(name) || MIXED_PRODUCTS.has(name) || DISHES.has(name) || PARTS.has(name) || isAllergenName(name)

/** Names that the allergen lists, and the list of alcohol, have for something made: "marzipan", "lemon curd", "Irish cream". Fish and shellfish are left out, their names are animals. */
const MADE_NAMES: ReadonlySet<string> = new Set(
  [...['peanut', 'sesame', 'dairy', 'gluten', 'egg', 'tree nut', 'soy'].flatMap((group) => ALLERGEN_ALIASES[group]), ...scanWords('halal')].map((n) => wordsIn(n).join(' ')).filter((n) => !FOODS.has(n) && !FOODS.has(n.split(' ').pop() ?? '')),
)

/** Something made of several things, which its name does not tell. */
const isProduct = (name: string): boolean => MIXED_PRODUCTS.has(name) || VAGUE_PARTS.has(name) || MADE_NAMES.has(name) || (DISHES.has(name) && !FOODS.has(name))

/** Sticks that are the food itself. */
const PLAIN_STICKS = new Set(['cinnamon', 'celery', 'carrot', 'lemongrass', 'butter', 'cucumber'])

/**
 * True for a stand-in, whose name says what is not in it and not what is: "vegan parmesan", "gluten-free
 * flour" (often almonds or milk powder), "fish fingers", and "vegetable oil" for a family that leaves out
 * soy. "Gluten-free" alone asks nothing of a family whose only rule is gluten.
 */
function isImitation(w: readonly string[], names: readonly string[], watches: readonly Watch[]): boolean {
  const last = w[w.length - 1]
  if (w.some((x) => IMITATIONS.has(x))) return true
  if (w.some((x, i) => w[i + 1] === 'free' && i + 2 < w.length && watches.some((watch) => !watch.single.has(x)))) return true
  if (PRODUCT_SHAPES.has(last) && names.length > 1 && names.some((n) => FOODS.has(n)) && !w.some((x) => PLAIN_STICKS.has(x))) return true
  return names.some((n) => SOY_FATS.has(n)) && watches.some((watch) => watch.single.has('soy'))
}
