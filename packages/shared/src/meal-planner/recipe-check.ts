/**
 * The check of a recipe that a model wrote (docs/specs/recipe-ideas.md, section 8). Pure and
 * deterministic: no AI, no network, no clock. It decides whether a person sees the recipe at all, and
 * what they must read before they can save it.
 *
 * It fails closed. An error inside the check, a field nobody asked for, a letter or a line it cannot
 * read, a missing list: each of these rejects. A word outside the ingredient list that can be a food, and
 * that no line of the list explains, is shown to the person.
 *
 * It never says that a recipe is fine. For a household with any food rule `mustConfirm` is always true,
 * also when there is nothing to show: a person compares the ingredients with the family's rules.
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
import { createAnalyzer, normalizeTag, readings, type Analyzer, type ExclusionTerm } from './analyze'
import { singularizeWord } from '../ingredients'
import { animalWords } from '../recipe-import/diet'
import { breaksVegDiet, dietaryRules, dietBreaker, isDietaryRestriction, scanWords, type DietaryRestriction, type GeneratedScan } from './dietary'
import { foodRules, whyLeftOut, type FoodConstraints, type FoodRules } from './eligibility'
import { ACTION_WORDS, BASICS, DISHES, EXPLAINED_BY, FOODS, GENERAL_NAMES, IMITATIONS, MIXED_PRODUCTS, OFTEN_HOLDS, PARTS, PRODUCT_SHAPES, SILENT_PARTS, TASTES } from './foods'
import { titlePromises, withoutAdvice, withoutClaims, withoutFreeFrom, type RemovedAdvice, type Stripped } from './recipe-advice'
import {
  contextOf, covered, explained, fold, isNamed, isProduct, isKnownWord, isRuleName, namesIn, namesInNotes, piecesOf, readLine, readProse, SCANS_OF, strangersIn, TRADE_MARKS, type Context, type Line,
} from './recipe-prose'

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
  /** The title or an ingredient line promises something about allergies or safety that nobody checked. */
  | { code: 'claim'; text: string }
  /** The check itself did not finish, or the family's settings could not be read. */
  | { code: 'failed' }

export type ReviewItem =
  /** A bought mixture or a dish: only the label tells what is in it. `name` is the whole line when it is in a note or a heading. */
  | { kind: 'label'; name: string }
  /** An ingredient that is in none of the app's lists. */
  | { kind: 'unknown'; name: string }
  /** Something a step uses that the list does not name: salt and pepper, or a sauce the recipe may make itself. */
  | { kind: 'unlisted'; name: string }
  /** Words outside the ingredient list that can be a food, and that the list does not explain. */
  | { kind: 'words'; words: string[] }
  /** The title says "gluten-free", and without these words the family would leave it out. */
  | { kind: 'claim'; name: string }

/** The family's own rules by name, for the person who compares them with the recipe. */
export interface NamedRules {
  /** Foods and tags to leave out, as the family typed them. */
  leaveOut: string[]
  diets: string[]
}

export type RecipeCheck =
  | { ok: false; problem: RecipeProblem }
  | {
      ok: true
      /** The recipe to show: without invisible characters, storage tips and safety advice. */
      recipe: AiRecipe
      /** What the person has to look at. */
      review: ReviewItem[]
      /** True when the household has any allergy, diet or food to leave out. Saving always needs a tick then, also when nothing was found. */
      mustConfirm: boolean
      /** What the person has to look for. Empty lists when `mustConfirm` is false. */
      rules: NamedRules
      /** Foods to leave out that the app does not know. Only a recipe with exactly this name is left out. */
      notEnforced: string[]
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

/** The rules by name, as the check compares them, to say them before a recipe is written. Throws when the check could not read them. */
export const namedRules = (rules: FoodConstraints): NamedRules => familyRules(rules).named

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
  named: NamedRules
  /** What the family's rules are about: allergen groups, "meat" and "alcohol". For foods that often hold it. */
  about: ReadonlySet<string>
}

const ALLERGEN_DIETS: Partial<Record<DietaryRestriction, readonly string[]>> = {
  'dairy-free': ['dairy'],
  'nut-free': ['tree nut', 'peanut'],
  'gluten-free': ['gluten'],
  kosher: ['shellfish'],
  paleo: ['dairy', 'gluten', 'soy', 'peanut'],
}
const DIETS_ABOUT: Partial<Record<DietaryRestriction, readonly string[]>> = { vegetarian: ['meat', 'fish'], vegan: ['meat', 'fish', 'dairy', 'egg'], halal: ['meat', 'alcohol'], kosher: ['meat'] }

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
  const badTags = settingsList(given.excludeTags)
  const key = JSON.stringify([wantedTags, diets, leaveOut, badTags])
  if (kept?.key !== key) kept = { key, rules: compileRules(wantedTags, diets, leaveOut, badTags) }
  return kept.rules
}

function compileRules(wantedTags: string[], givenDiets: string[], leaveOut: string[], badTags: string[]): FamilyRules {
  // "Every recipe must carry the tag vegetarian" is the diet, for a recipe that comes without tags.
  const diet = dietaryRules([...givenDiets, ...wantedTags.filter((t) => isDietaryRestriction(normalizeTag(t)))])
  const planner = foodRules({ dietaryRestrictions: diet.restrictions, excludeIngredients: leaveOut })
  // The tag is missing on every generated recipe. That is said in `unconfirmed`, it does not reject.
  planner.includeTags = []
  const analyzer = createAnalyzer([])
  const termHit = (term: ExclusionTerm) => (line: string) => analyzer.findExcluded(analyzer.analyzeRecipe({ id: 'line', title: '', ingredients: [line] }), [term]) !== null
  const watches: Watch[] = []
  const about = new Set(diet.restrictions.flatMap((d) => DIETS_ABOUT[d] ?? []))
  const watch = (problem: Watch['problem'], what: string, hit: Watch['hit'], names: Iterable<string>) => {
    const all = [...names]
    watches.push({ problem, what, hit, single: new Set(all.filter((n) => !n.includes(' '))), joined: new Set(all.map((n) => n.replace(/ /g, '')).filter((n) => n.length >= 5)) })
  }
  const watchFood = (problem: Watch['problem'], food: string, what?: string) => {
    const terms = foodRules({ excludeIngredients: [food] }).excludeTerms
    // A name without a single letter or digit cannot be looked for, so nothing can be said about any recipe.
    if (terms.length === 0) return reject({ code: 'failed' })
    for (const term of terms) {
      watch(problem, what ?? term.term, termHit(term), [...term.variants.values(), ...(term.more?.values() ?? [])].flat().map((v) => v.join(' ')))
      if (term.group !== undefined) about.add(term.group === 'lactose' ? 'dairy' : term.group)
      if (term.kindsOf === 'pork' || term.kindsOf === 'beef') about.add('meat')
    }
  }
  // The tests of a watch are made by functions and not in a loop: Hermes has one variable for all rounds of a
  // loop, so a test made there would ask about the last diet only. Babel hides that today, and a test looks for it.
  const vegHit = (mode: 'vegan' | 'vegetarian') => (line: string) => breaksVegDiet(mode, '', [line])
  const scanHit = (scan: GeneratedScan) => (line: string) => dietBreaker(scan, '', [line]) !== null
  for (const name of leaveOut) watchFood('left_out', name)
  for (const name of diet.restrictions) {
    if (name === 'vegan' || name === 'vegetarian') watch('diet', name, vegHit(name), animalWords(name))
    for (const scan of SCANS_OF[name] ?? []) watch('diet', name, scanHit(scan), scanWords(scan))
    for (const group of ALLERGEN_DIETS[name] ?? []) watchFood('diet', group, name)
  }
  const proven = new Set<string>(['vegetarian', 'vegan', 'dairy-free', 'nut-free', 'gluten-free'])
  const otherTags = wantedTags.filter((t) => normalizeTag(t) !== '' && !isDietaryRestriction(normalizeTag(t)))
  const once = (names: readonly string[]) => [...new Set(names.map((t) => t.trim()).filter((t) => t !== ''))]
  return {
    planner, analyzer, watches, about,
    unconfirmed: once([...diet.restrictions.filter((r) => !proven.has(r)), ...diet.unknown, ...otherTags]),
    named: { leaveOut: once([...leaveOut, ...badTags]), diets: once([...diet.restrictions, ...diet.unknown]) },
  }
}

// --- reading a text ---------------------------------------------------------------------------------------------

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

// --- misspelled names -------------------------------------------------------------------------------------------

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

/**
 * True when an unknown word is a form of a longer food that begins with a name of the watch and is not that
 * food: "brothy" is said of a broth, and "Brot" is bread. The ending must be a short one, so that no other
 * name can hide behind the food.
 */
const isFormOfAnother = (word: string, name: string, watch: Watch): boolean => {
  for (let end = Math.max(name.length + 1, word.length - 3); end < word.length; end++) {
    const food = word.slice(0, end)
    if (isNamed(food) && !watch.single.has(food)) return true
  }
  return false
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
    if (isKnownWord(word) || word.length < 5) continue
    for (const name of watch.single) {
      if (name.length >= 4 && word.length > name.length && ((word.startsWith(name) && !isFormOfAnother(word, name, watch)) || word.endsWith(name))) return true
      const most = name.length >= 8 && word.length >= 8 ? 2 : 1
      // "Peantus" keeps its s, because words in -us are no plurals.
      if (name.length >= 5 && (changes(word, name) <= most || (word.endsWith('s') && changes(word.slice(0, -1), name) <= most))) return true
    }
  }
  return false
}

// --- the check ----------------------------------------------------------------------------------------------------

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

  const lines = ingredients.map((l) => readLine(l) ?? reject({ code: 'unreadable', text: l.slice(0, 80) }))
  const named = lines.filter((l) => l.item !== '')
  if (named.length < MIN_GENERATED_INGREDIENTS) reject({ code: 'form', what: 'ingredients', text: '' })

  // 3. The title, the description and the steps: the same rules, and every food must be in the list.
  const context = contextOf(lines, steps)
  const review = createReview(context)
  for (const line of lines) review.line(line, family)
  const dishes = new Set(piecesOf(fold(title)).flatMap((p) => p.words))
  const lookAtProse = (raw: string, clean: string, uses: boolean) => {
    for (const reading of readings(raw)) {
      const prose = readProse(fold(reading), context, dishes)
      for (const text of prose.texts) lookAt(clean, text, [])
      lookAt(clean, '', prose.runs)
    }
    const prose = readProse(fold(clean), context, dishes)
    for (const run of prose.runs) {
      if (uses) usedInStep(run, clean, context, review)
      else review.mentioned(namesIn(run))
    }
    review.words(prose.show)
    review.strangers(prose.pieces, context.listed)
  }
  lookAtProse(given.description, description, false)
  given.steps.forEach((s, i) => lookAtProse(s, steps[i], true))
  // The food rules have read the title above, with its "gluten-free". Here it is only read for names that nothing explains.
  const inTitle = readProse(fold(title), context, dishes, true)
  inTitle.runs.forEach((run) => review.mentioned(namesIn(run)))
  review.words(inTitle.show)
  review.strangers(inTitle.pieces, context.listed)

  // 4. What a model must not say. Its text was checked with it, so nothing hides in a sentence that is dropped.
  const removed = new Set<RemovedAdvice>()
  const strip = (text: string, from: (text: string) => Stripped): string => {
    if (edited) return text
    const rest = from(text)
    for (const r of rest.removed) removed.add(r)
    return rest.text
  }
  if (!edited && titlePromises(title)) reject({ code: 'claim', text: title })
  const recipe: AiRecipe = {
    title,
    description: strip(description, (t) => withoutAdvice(t, 'description')),
    ingredients: ingredients.map((l) => {
      const rest = strip(l, withoutClaims)
      return rest === '' ? reject({ code: 'claim', text: l.slice(0, 80) }) : rest
    }),
    steps: steps.map((s) => strip(s, (t) => withoutAdvice(t))).filter((s) => s !== ''),
  }
  if (recipe.steps.length === 0) reject({ code: 'form', what: 'steps', text: '' })
  const plain = edited ? title : withoutFreeFrom(title)
  if (plain !== title) {
    // "Nut-Free Granola" is a promise nobody checked, so the title is "Granola". Only when the family's rules need the words is the title kept, and shown.
    if (whyLeftOut('generated', { ...asGiven, title: plain }, analyzer.analyzeRecipe({ ...asGiven, title: plain }), family.planner, analyzer) === null) {
      recipe.title = plain
      removed.add('safety')
    } else review.claim(title)
  }

  const restricted = family.named.leaveOut.length > 0 || family.named.diets.length > 0 || family.unconfirmed.length > 0
  return {
    ok: true,
    recipe,
    review: review.items(),
    mustConfirm: restricted,
    rules: { leaveOut: [...family.named.leaveOut], diets: [...family.named.diets] },
    notEnforced: [...family.planner.unknownFoods],
    unconfirmed: [...family.unconfirmed],
    removed: [...removed],
    cookThrough: breaksVegDiet('vegetarian', title, ingredients) || lines.some((l) => l.set.has('egg') || l.set.has('yolk')),
  }
}

/** Products that are a food made into something else, so the food alone in the list is not enough. */
const MADE_OF = new Set('milk butter cream cheese yogurt sauce paste oil flour broth stock noodle bread powder'.split(' '))

/** The names a step uses: each must be in the list, or be something the recipe itself can make. */
function usedInStep(run: readonly string[], step: string, context: Context, review: Review): void {
  const { lines, listed } = context
  for (const name of namesIn(run)) {
    if (SILENT_PARTS.has(name) || covered(name, lines) || explained(name, context)) continue
    const definite = (FOODS.has(name) || MIXED_PRODUCTS.has(name) || isRuleName(name)) && !DISHES.has(name) && !PARTS.has(name) && (FOODS.has(name) || MIXED_PRODUCTS.has(name) || !EXPLAINED_BY.has(name))
    const words = name.split(' ')
    // A sauce or a stew can be what the recipe itself makes, and "coconut cream" can be the top of the listed coconut milk. They are shown and not rejected.
    if (BASICS.has(name) || (definite && words.length > 1 && listed.has(words[0]))) review.unlisted(name)
    else if (definite) reject({ code: 'not_listed', what: name, text: step.slice(0, 120) })
    else if (isNamed(name) || EXPLAINED_BY.has(name) || ACTION_WORDS.has(name) || GENERAL_NAMES.has(name)) review.unlisted(name)
  }
  // "Chicken broth" in a step, with chicken and vegetable broth in the list: each word is listed, the product is not.
  for (let i = 1; i < run.length; i++) {
    const pair = `${run[i - 1]} ${run[i]}`
    if (MADE_OF.has(run[i]) && (FOODS.has(run[i - 1]) || MIXED_PRODUCTS.has(run[i - 1])) && !covered(pair, lines)) review.unlisted(pair)
  }
}

/** Collects what a person has to look at, each thing once. */
interface Review {
  /** A line of the ingredient list, a heading too. */
  line(line: Line, family: FamilyRules): void
  /** A food that a step uses. */
  unlisted(name: string): void
  /** Names in the title or the description. */
  mentioned(names: readonly string[]): void
  /** Words that can be a food where they stand. */
  words(words: readonly string[]): void
  /** Words that no list knows, except those that are shown with their ingredient. */
  strangers(pieces: ReadonlyArray<readonly string[]>, except: ReadonlySet<string>): void
  claim(title: string): void
  items(): ReviewItem[]
}

function createReview(context: Context): Review {
  const found = new Map<string, ReviewItem>()
  /** By the singular, so that "steaks" and "steak" are one thing to look at. */
  const words = new Map<string, string>()
  const addWord = (w: string) => words.set(singularizeWord(w), words.get(singularizeWord(w)) ?? w)
  const add = (item: Exclude<ReviewItem, { kind: 'words' }>): void => {
    const key = item.name.toLowerCase()
    if (!found.has(key)) found.set(key, item)
  }
  const strangers: Review['strangers'] = (pieces, except) => {
    for (const w of pieces.flatMap(strangersIn)) {
      const taste = Object.prototype.hasOwnProperty.call(TASTES, w) ? TASTES[w] : undefined
      if (!except.has(w) && !(taste !== undefined && covered(taste, context.lines))) addWord(w)
    }
  }
  return {
    line(line, family) {
      strangers(line.pieces, new Set(line.itemWords))
      // Without "safe for nut allergies": the review must not repeat what is taken out of the recipe.
      const text = withoutClaims(line.text.trim()).text || line.item || line.text.trim()
      if (line.item === '') {
        // "For the dressing:" is what follows it. "For the nut topping:" names nuts.
        if (line.pieces.flatMap(namesIn).some((n) => (isProduct(n) || !(FOODS.has(n) || !isNamed(n))) && !SILENT_PARTS.has(n) && !covered(n, context.lines) && !(EXPLAINED_BY.has(n) && context.made.has(n)))) add({ kind: 'label', name: text })
        return
      }
      const names = namesIn(line.itemWords)
      const isFood = names.some((n) => isNamed(n) || n === 'water' || n === 'ice' || GENERAL_NAMES.has(n))
      if (!isFood || strangersIn(line.itemWords).length > 0) return add({ kind: 'unknown', name: line.item })
      const free = (list: readonly string[], i: number) => list[i + 1] === 'free'
      if (names.some((n, i) => !free(names, i) && isProduct(n)) || isImitation(line.itemWords, names, family.watches)) return add({ kind: 'label', name: line.item })
      const notes = namesInNotes(line)
      // "1 cup rice (nut-free)" asks for a rice that somebody has to find.
      if (family.watches.length > 0 && line.pieces.some((p) => p.some((x, i) => p[i + 1] === 'free' && FREE_OF.has(x))) && !line.itemWords.includes('free')) return add({ kind: 'label', name: text })
      if (notes.some((n, i) => !free(notes, i) && isProduct(n)) || oftenHolds(line, [...names, ...notes], family.about)) add({ kind: 'label', name: oftenHolds(line, names, family.about) && notes.length === 0 ? line.item : text })
    },
    unlisted(name) {
      add({ kind: 'unlisted', name })
    },
    mentioned(names) {
      for (const n of names) if ((isNamed(n) || EXPLAINED_BY.has(n) || ACTION_WORDS.has(n)) && !SILENT_PARTS.has(n) && !BASICS.has(n) && !covered(n, context.lines) && !explained(n, context)) addWord(n)
    },
    words(list) {
      list.forEach(addWord)
    },
    strangers,
    claim(title) {
      add({ kind: 'claim', name: title })
    },
    items() {
      const left = [...words].filter(([key]) => !found.has(key)).map(([, shown]) => shown)
      return left.length > 0 ? [...found.values(), { kind: 'words', words: left }] : [...found.values()]
    },
  }
}

/** What a food can be free of and still matter to an allergy. "Sugar-free" does not. */
const FREE_OF = new Set('gluten wheat dairy milk lactose nut peanut egg soy soya sesame fish shellfish allergen'.split(' '))

/** Sticks that are the food itself. */
const PLAIN_STICKS = new Set(['cinnamon', 'celery', 'carrot', 'lemongrass', 'butter', 'cucumber'])

/**
 * True for a stand-in, whose name says what is not in it and not what is: "vegan parmesan", "gluten-free
 * flour" (often almonds or milk powder), "fish fingers". "Gluten-free" alone asks nothing of a family
 * whose only rule is gluten.
 */
function isImitation(w: readonly string[], names: readonly string[], watches: readonly Watch[]): boolean {
  const last = w[w.length - 1]
  if (w.some((x) => IMITATIONS.has(x))) return true
  if (w.some((x, i) => w[i + 1] === 'free' && i + 2 < w.length && watches.some((watch) => !watch.single.has(x)))) return true
  return PRODUCT_SHAPES.has(last) && names.length > 1 && names.some((n) => FOODS.has(n)) && !w.some((x) => PLAIN_STICKS.has(x))
}

/** True for a food that often holds what the family leaves out, and does not say so: the vegetable oil that is soy oil. */
function oftenHolds(line: Line, names: readonly string[], about: ReadonlySet<string>): boolean {
  for (const [name, groups] of OFTEN_HOLDS) {
    if (groups.some((g) => about.has(g)) && (name.includes(' ') ? line.pieces.some((p) => ` ${p.join(' ')} `.includes(` ${name} `)) : names.includes(name))) return true
  }
  return false
}
