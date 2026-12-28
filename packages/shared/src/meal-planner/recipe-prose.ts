/**
 * Reads the words of a generated recipe for `recipe-check.ts`: which of them can name a food, and which of
 * those the ingredient list explains. Pure text work. It decides nothing about an allergy or a diet.
 *
 * The rule for a word outside the ingredient list: it stays silent only when it is a harmless kitchen
 * word, or when a line of the list explains it. The title explains nothing: "Carrots with Nuts" does not
 * make the nuts of a step an ingredient. A word that can be a verb or a food ("cream") is a verb only
 * where nothing but a verb can stand; when the place does not tell, the word is shown.
 */
import { isSectionHeader, parseIngredientLine, singularizeWord } from '../ingredients'
import { ingredientStorageKey, nameWords } from '../ingredients/normalize'
import { animalWords } from '../recipe-import/diet'
import { ALLERGEN_ALIASES } from './analyze'
import { scanWords, type GeneratedScan } from './dietary'
import {
  ACTION_WORDS, CONTAINERS, DISHES, EXPLAINED_BY, FOODS, GENERAL_NAMES, KITCHEN_ENDS, KITCHEN_THINGS, KITCHEN_WORDS, MIXED_PRODUCTS, MOSTLY_ACTIONS, NOT_FOOD_PHRASES, PARTS, QUALIFIERS, TITLE_WORDS, VAGUE_PARTS, wordsIn,
} from './foods'
import { lazySet, once, type WordSet } from './lazy'
import { MORE_NAMES } from './more-names'

// --- letters ----------------------------------------------------------------------------------------------------

/** Letters that do not come apart when accents are taken off, and look or sound like these. */
const LETTERS: Readonly<Record<string, string>> = { ß: 'ss', æ: 'ae', Æ: 'AE', œ: 'oe', Œ: 'OE', ø: 'o', Ø: 'O', ł: 'l', Ł: 'L', đ: 'd', Đ: 'D', ı: 'i', ð: 'd', þ: 'th' }
/** The dairy product, written with numbers. No other reading of a step would find a food in it. */
const HALF_AND_HALF = /\b1\/2 ?(?:&|\+|and|n) ?1\/2\b/gi
export const TRADE_MARKS = /[\u2122\u00ae\u00a9]/g

/** The text with plain letters: "ﬂour" and "ｆｌｏｕｒ" are flour, "crème" is creme, "½" is 1/2. */
export const fold = (text: string): string =>
  text.replace(TRADE_MARKS, ' ').normalize('NFKD').replace(/\p{M}/gu, '').replace(/[ßæÆœŒøØłŁđĐıðþ]/g, (c) => LETTERS[c]).replace(/\u2044/g, '/').replace(/[\u2018\u2019\u02bc]/g, "'").replace(HALF_AND_HALF, 'half and half')

// --- names ------------------------------------------------------------------------------------------------------

export const SCANS_OF: Readonly<Record<string, readonly GeneratedScan[]>> = { halal: ['halal'], kosher: ['kosher'], keto: ['keto', 'keto-more'], 'low-carb': ['low-carb'], paleo: ['paleo'] }

/** The diet lists have made-up plurals too ("camarones" beside "camaron"): only a name whose singular is in the list is a name. */
const animalNames = (): string[] => [...animalWords('vegan')].map((n) => wordsIn(n).join(' ')).filter((n) => animalWords('vegan').has(n))
/** All names of the allergen and diet lists: known foods, although a household without that rule may have them. */
const RULE_NAMES: WordSet = lazySet(() =>
  [...Object.values(ALLERGEN_ALIASES).flat(), ...Object.keys(ALLERGEN_ALIASES), ...Object.values(MORE_NAMES).flatMap((m) => m.names), ...animalNames(), ...Object.values(SCANS_OF).flat().flatMap((s) => [...scanWords(s)])]
    .map((n) => wordsIn(n).join(' ')),
)
export const isRuleName = (name: string): boolean => RULE_NAMES.has(name)
/** True when a list of foods, products, dishes or parts has the word. */
export const isNamed = (name: string): boolean => FOODS.has(name) || MIXED_PRODUCTS.has(name) || DISHES.has(name) || PARTS.has(name) || isRuleName(name)

/** Animals. The names of the fish and shellfish groups are animals too, except those of something made of them. */
const MADE_OF_FISH: WordSet = lazySet(() =>
  ['fish sauce', 'worcestershire', 'surimi', 'bonito', 'dashi', 'katsuobushi', 'garum', 'colatura', 'nam pla', 'nuoc mam', 'nuoc cham', 'patis', 'bouillabaisse', 'cioppino', 'caesar dressing', 'taramasalata', 'bagna cauda', 'xo sauce', 'belacan',
    'bagoong', 'crabstick', 'sashimi', 'rollmop', 'seafood', 'isinglass'].map((n) => wordsIn(n).join(' ')),
)
const ANIMALS: WordSet = lazySet(() => [
  ...['fish', 'shellfish'].flatMap((g) => [...ALLERGEN_ALIASES[g], ...MORE_NAMES[g].names]).map((n) => wordsIn(n).join(' ')).filter((n) => !MADE_OF_FISH.has(n)),
  ...wordsIn('quail pheasant mutton goat capon hen poussin pigeon squab partridge ostrich emu kangaroo alligator frog boar elk moose reindeer oxtail tripe giblet gizzard suet tallow schmaltz hare'),
])
/**
 * Something made of several things, which its name does not tell. A name that only an allergen or diet list
 * has counts too: shawarma is known there as meat, and that says nothing about its wheat.
 */
export const isProduct = (name: string): boolean =>
  MIXED_PRODUCTS.has(name) || VAGUE_PARTS.has(name) || (!FOODS.has(name) && (DISHES.has(name) || (RULE_NAMES.has(name) && !ANIMALS.has(name) && !QUALIFIERS.has(name) && !KITCHEN_WORDS.has(name))))

interface Known {
  words: ReadonlySet<string>
  /** Those that say something without the rest of their name. "Manis" is known in "kecap manis", and alone it is a word nobody knows. */
  alone: ReadonlySet<string>
  phrases: ReadonlyMap<string, readonly string[][]>
}

const known = once((): Known => {
  const general = [...GENERAL_NAMES]
  const all = new Set<string>([...KITCHEN_WORDS, ...QUALIFIERS, ...ACTION_WORDS, ...general.map(([name]) => name), 'water', 'ice'])
  const alone = new Set<string>([...all, ...general.flatMap(([, names]) => [...names])])
  const phrases = new Map<string, string[][]>()
  for (const name of [...FOODS, ...MIXED_PRODUCTS, ...DISHES, ...PARTS, ...RULE_NAMES, ...[...EXPLAINED_BY].map(([word]) => word)]) {
    const w = name.split(' ')
    for (const one of w) all.add(one)
    if (w.length === 1) alone.add(w[0])
    else {
      const same = phrases.get(w[0])
      if (same) same.push(w)
      else phrases.set(w[0], [w])
    }
  }
  for (const p of NOT_FOOD_PHRASES) for (const one of p) all.add(one)
  return { words: all, alone, phrases }
})
/** True for every single word any list has. */
export const isKnownWord = (word: string): boolean => known().words.has(word)
/** Names of two to four words that must be read as one ("ice cream", "trail mix") and begin with this word. */
const phrasesFrom = (word: string): readonly string[][] => known().phrases.get(word) ?? []

const phraseAt = (w: readonly string[], i: number, phrase: readonly string[]): boolean => i + phrase.length <= w.length && phrase.every((p, j) => w[i + j] === p)

/** The words of a piece that no list knows, neither alone nor as a part of a longer name. */
export function strangersIn(w: readonly string[]): string[] {
  const inName = new Array<boolean>(w.length).fill(false)
  for (let i = 0; i < w.length; i++) {
    for (const p of [...phrasesFrom(w[i]), ...NOT_FOOD_PHRASES]) if (phraseAt(w, i, p)) inName.fill(true, i, i + p.length)
  }
  return w.filter((x, i) => !inName[i] && !known().alone.has(x))
}

/** The names in a run of words, the longest first at each place, and the single words between them. */
export function namesIn(run: readonly string[]): string[] {
  const out: string[] = []
  for (let i = 0; i < run.length; ) {
    let best: readonly string[] = [run[i]]
    for (const p of phrasesFrom(run[i])) if (p.length > best.length && phraseAt(run, i, p)) best = p
    out.push(best.join(' '))
    i += best.length
  }
  return out
}

// --- pieces -----------------------------------------------------------------------------------------------------

/** Words between two breaks (punctuation or a number). */
export interface Piece {
  /** Singular, as all lists here are. */
  words: string[]
  /** As written. "Slices" is a thing and "slice" is mostly an action, so the plural counts. */
  raw: string[]
  /** The sign that ended them. A number ends them with a comma. */
  end: string
  /** Ended by a number: "toast for" 5 minutes, "cut into" 12 bars. */
  number: boolean
}

export function piecesOf(folded: string): Piece[] {
  const out: Piece[] = []
  for (const part of folded.replace(/[&+]/g, ' and ').split(/([,;:()[\]/.!?"\u2022\u2013\u2014\u201c\u201d]|\d+)/)) {
    if (/^(?:\d+|[^\p{L}\s])$/u.test(part)) {
      const last = out[out.length - 1]
      // The end of a sentence stays one, whatever follows it.
      if (last !== undefined && !'.!?'.includes(last.end)) {
        last.number = /^\d/.test(part)
        last.end = last.number ? ',' : part
      }
      continue
    }
    const raw = nameWords(part)
    if (raw.length > 0) out.push({ words: raw.map(singularizeWord), raw, end: ',', number: false })
  }
  return out
}

// --- the ingredient list ------------------------------------------------------------------------------------------

export interface Line {
  text: string
  words: string[]
  pieces: string[][]
  set: ReadonlySet<string>
  /** The name of the ingredient: without amount, unit and note. '' for a heading. */
  item: string
  itemWords: string[]
}

/** One line of the ingredient list, or null when no ingredient can be read in it. */
export function readLine(text: string): Line | null {
  const folded = fold(text)
  const pieces = piecesOf(folded).map((p) => p.words)
  const words = pieces.flat()
  const header = isSectionHeader(text)
  const item = header ? '' : parseIngredientLine(text).item.trim()
  const inItem = piecesOf(fold(item)).flatMap((p) => p.words)
  // "Boneless, skinless chicken thighs": the part before the comma names no food, so the whole line is read.
  const itemWords = inItem.length > 0 && !header && inItem.every((w) => (QUALIFIERS.has(w) || KITCHEN_WORDS.has(w)) && !FOODS.has(w)) ? words : inItem
  if (!header && itemWords.length === 0) return null
  return { text, words, pieces, set: new Set([...words, ...ingredientStorageKey(fold(item)).split(' ')]), item, itemWords }
}

/** The names in the notes of a line ("oats (with chopped nuts)", "or margarine"), without verbs and tools. */
export function namesInNotes(line: Line): string[] {
  const nothing: Context = { lines: [], listed: new Set(), done: new Set(), made: new Set() }
  const item = new Set(namesIn(line.itemWords))
  return readProse(fold(line.text), nothing, new Set()).runs.flatMap(namesIn).filter((n) => !item.has(n))
}

/** What the recipe says about its own foods: the ingredient list, and what the steps do. */
export interface Context {
  lines: readonly Line[]
  /** All words of the ingredient list. */
  listed: ReadonlySet<string>
  /** What the steps and the notes in the list do ("slice", "sliced"), as written. */
  done: ReadonlySet<string>
  /** Words that a heading of the list names, with ingredients below it: the dressing is what follows "For the dressing:". */
  made: ReadonlySet<string>
}

const ARTICLES = new Set('the a an this that these those your my each every one some more with of'.split(' '))

export function contextOf(all: readonly Line[], steps: readonly string[]): Context {
  const lines = all.filter((l) => l.item !== '')
  const done = new Set(all.flatMap((l) => piecesOf(fold(l.text)).flatMap((p) => p.raw)))
  for (const step of steps) {
    // "Add the slices" slices nothing: a word after an article, and a plural, is a thing.
    for (const p of piecesOf(fold(step))) p.raw.forEach((x, i) => (x === p.words[i] && !ARTICLES.has(p.raw[i - 1]) && !standsAsThing(p, i) ? done.add(x) : undefined))
  }
  const made = new Set(all.flatMap((l, i) => (l.item === '' && all[i + 1] !== undefined && all[i + 1].item !== '' ? l.words : [])))
  return { lines, listed: new Set(lines.flatMap((l) => l.words)), done, made }
}

/** Kinds of butter that are no dairy butter: "the butter" is not the almond butter. */
const NO_BUTTER = new Set('peanut almond cashew hazelnut pecan walnut pistachio macadamia nut seed sunflower sesame cocoa shea apple cookie'.split(' '))

/**
 * True when a run of words names what a line of the list names: all its words are in the line, and the
 * last one is the thing itself there. "Butter" is not the butter beans, "cream" is not the cream of
 * tartar, and "rice" is not the rice vinegar. A single general name counts too: "the pasta" is the
 * gluten-free penne.
 */
function meansListed(run: readonly string[], line: ReadonlyArray<readonly string[]>): boolean {
  const all = line.flat()
  const last = run[run.length - 1]
  const general = run.length === 1 ? GENERAL_NAMES.get(last) : undefined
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

/** True when a line of the list has the name, as itself or as another word for it. */
export function covered(name: string, lines: readonly Line[]): boolean {
  const words = name.split(' ')
  const key = ingredientStorageKey(name).split(' ')
  const head = words[words.length - 1]
  const general = words.length === 1 ? GENERAL_NAMES.get(name) : undefined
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

/** True when the list, or what the recipe does, explains a word that can be a food: the dough of a list with flour, the slices of a recipe that slices. */
export function explained(name: string, context: Context): boolean {
  if (context.listed.has(name) || context.made.has(name)) return true
  const by = EXPLAINED_BY.get(name)
  if (by === undefined) return false
  for (const w of by.listed) if (context.listed.has(w)) return true
  for (const w of by.done) if (context.done.has(w)) return true
  return false
}

// --- steps, description and title -------------------------------------------------------------------------------------

const DETERMINERS = new Set('the a an it them your this these'.split(' '))
/** These stand before a noun ("toast all the bread") and after one ("the salt and cream all at once"), so the word after them tells. */
const QUANTIFIERS = new Set('all both each'.split(' '))
const JOINS = new Set('and then to or'.split(' '))
const BEFORE_VERB = new Set([...JOINS, ...'gently lightly finely now just carefully quickly you can will not'.split(' ')])
/** Little words. A noun can stand before one of them; before another word a singular is a verb or a kind ("sheet pan"). */
const LITTLE = new Set('and or but to in on with for until till over from into onto at is are was then so that it by as before after while when under aside together'.split(' '))
const SUBJECTS = new Set('it that which they'.split(' '))
/** A thing follows these: "over mash", "with the spread". */
const PLACES = new Set('with of over on onto into in under between alongside'.split(' '))
/** What a step does next: "the grated and bake". */
const GOES_ON = new Set('bake broil stir simmer cook serve mix toss whisk add let heat bring cover fold blend roast fry pour place set swirl warm grill boil return keep chill'.split(' '))
/** What a flour or a starch makes. In the steps these mean the mixture. */
const MIXTURES = new Set(['batter', 'dough', 'crust'])

/** 'show' is a word that can be a food where it stands, and that nothing explains. */
type Mark = 'kitchen' | 'food' | 'show'

/** An action or a food, by the place in the piece. */
function actionAt(p: Piece, i: number, startsSentence: boolean): Mark {
  const w = p.words
  const x = w[i]
  const [before, next, afterNext] = [w[i - 1], w[i + 1], w[i + 2]]
  if (p.raw[i] !== x) return SUBJECTS.has(before) ? 'kitchen' : 'food'
  const mostly = MOSTLY_ACTIONS.has(x)
  const starts = i === 0 || BEFORE_VERB.has(before)
  if (!starts) return 'food'
  if (next === undefined) return p.number && mostly ? 'kitchen' : before === 'to' && mostly ? 'kitchen' : 'food'
  if (DETERMINERS.has(next) || (QUANTIFIERS.has(next) && afterNext !== undefined && (DETERMINERS.has(afterNext) || (mostly && !LITTLE.has(afterNext))))) return 'kitchen'
  const timed = next === 'for' && ((p.number && i + 2 === w.length) || w.includes('minute') || w.includes('second') || w.includes('hour'))
  if (i === 0 && startsSentence) {
    if (timed || FOODS.has(next)) return 'kitchen'
    if (next === 'for') return 'food'
    if (mostly && (KITCHEN_WORDS.has(next) || isKnownWord(next))) return 'kitchen'
  }
  if (next === 'for' && !timed) return 'food'
  if (mostly && (timed || LITTLE.has(next) || next === 'up' || next === 'out' || KITCHEN_WORDS.has(next))) return 'kitchen'
  return i === 0 && !startsSentence && !LITTLE.has(next) ? 'food' : 'show'
}

/**
 * Whether a word stands as a thing: at the end of its group, after an article or a preposition, with nothing but
 * describing words between: "a mixed seed", "the shredded blend", "over mash".
 */
function standsAsThing(p: Piece, i: number): boolean {
  const w = p.words
  const next = w[i + 1]
  if (LITTLE.has(w[i]) || (next !== undefined && !LITTLE.has(next))) return false
  // "The crunchy and sweet carrots" describes the carrots. "Top with the grated and bake" and "the roasted and salted" do not.
  if ((next === 'and' || next === 'or') && p.raw[i] === w[i] && !EXPLAINED_BY.has(w[i])) {
    const [after, then] = [w[i + 2], w[i + 3]]
    if (!GOES_ON.has(after) && !(KITCHEN_WORDS.has(after) && (then === undefined || LITTLE.has(then)))) return false
  }
  let j = i - 1
  const describes = (x: string) => KITCHEN_WORDS.has(x) && !LITTLE.has(x) && !ARTICLES.has(x) && !PLACES.has(x)
  while (j > i - 4 && j >= 0 && describes(w[j])) j--
  return j >= 0 && (ARTICLES.has(w[j]) || PLACES.has(w[j]))
}

const CUT_INTO = /\b(?:slic|cut|carv)\w*\b/
const ADDED = /^(?:add|stir|mix|pour|empty|dump|tip|whisk|beat|fold|sprinkle|use)/

const COUNTS = new Set('one two three four five six seven eight nine ten twelve'.split(' '))
/** "Beat two and pour over", "boil four for 7 minutes": this is done to a food, and the step does not say which. */
const HANDLED = /^(?:beat|whisk|separate|boil|fry|crack|break|poach|scramble|toast|shell|shuck|peel|grate|melt|grind)$/
const standsAlone = (p: Piece, i: number): boolean => p.words[i + 1] === undefined || LITTLE.has(p.words[i + 1])

/** A kitchen word that can be a food nobody named, where it stands: "add a knob", "melt the crunchy spread". */
function hidesFood(p: Piece, i: number): boolean {
  const x = p.words[i]
  if (COUNTS.has(x) && HANDLED.test(p.words[i - 1]) && p.words[i + 1] !== 'at' && standsAlone(p, i)) return true
  if (KITCHEN_THINGS.has(x) || (KITCHEN_ENDS.has(x) && p.words[i - 1] !== 'of') || x.length < 3) return false
  if (/(?:ed|ing)$/.test(x) && !EXPLAINED_BY.has(x)) {
    // "A soft-boiled one" and "whisk in the evaporated" leave the food out. "Until the liquid has evaporated" does not.
    return p.words[i + 1] === 'one' || (ARTICLES.has(p.words[i - 1]) && standsAsThing(p, i))
  }
  if (!standsAsThing(p, i)) return false
  // "Serve the slices warm", "let the rest cool": the word before is the thing.
  if (i > 0 && (KITCHEN_THINGS.has(p.words[i - 1]) || (p.raw[i - 1] !== p.words[i - 1] && KITCHEN_WORDS.has(p.words[i - 1])))) return false
  if (!CONTAINERS.has(x)) return true
  // "Pour in the packet" adds what is in it. "Pour into the jar", "seal the bag" and "store in a box" do not.
  return p.raw.slice(0, i).some((r) => ADDED.test(r)) && !p.words.slice(0, i).some((r) => r === 'into' || r === 'to')
}

/** Seeds that are taken out, seasoning that is tasted: the action stands next to the word. */
const TAKEN_OUT = /^(?:scrap|scoop|remov|discard)/
const TASTED = /^(?:tast|adjust|check|correct)/

const SHAPED = /^(?:cut|slic|divid|shap|form|press|roll|spoon)/
/** What a recipe makes of its own mixture. A loaf is bread as often as it is a shape, so it is not here. */
const SHAPES = new Set('bar patty meatball ball log cake fritter croquette nugget skewer roll finger'.split(' '))
/** "Cut into 12 bars" names the shape of what the recipe makes. "Press into the crushed nuts" does not. */
function madeInto(x: string, said: readonly string[]): boolean {
  const into = said.lastIndexOf('into')
  return into >= 0 && SHAPES.has(x) && said.some((v) => SHAPED.test(v)) && said.slice(into + 1).every((v) => KITCHEN_WORDS.has(v) && !LITTLE.has(v))
}

/** Whether a word of EXPLAINED_BY stands as a thing here, and not as an action, a tool or a measure. */
function isThing(p: Piece, i: number, said: readonly string[]): boolean {
  const w = p.words
  const x = w[i]
  const [before, next] = [w[i - 1], w[i + 1]]
  const plural = p.raw[i] !== x
  const near = (re: RegExp) => p.raw.some((r, j) => re.test(r) && j !== i && j >= i - 4 && j <= i + 3)
  // "Halve, seed and slice" seeds something, "toasted seed" and "a mixed seed topping" are seeds.
  if (x === 'seed') return (plural || !(i === 0 || BEFORE_VERB.has(before))) && !near(TAKEN_OUT)
  if (x === 'seasoning') return !near(TASTED)
  // What stands on a sheet, or lines it, is no sheet of pasta.
  if (x === 'sheet' && (near(/^(?:bak|lin|rim|greas)/) || w.slice(0, i).some((b) => b === 'on' || b === 'onto'))) return false
  // "Discard any that do not open" is about mussels.
  if (x === 'open') return before === 'not' || before === 'they' || before === 'shell'
  // "Two slices of ...": what follows is read by itself.
  if (next === 'of' && w[i + 2] !== undefined && !DETERMINERS.has(w[i + 2])) return false
  if (!KITCHEN_WORDS.has(x)) return true
  if (plural) {
    if (SUBJECTS.has(before) || next === 'easily' || next === 'apart' || (x === 'flake' && w.includes('fork'))) return false
    // "Cut the dough into 8 rounds" makes the rounds.
    return !said.includes('into') || said.includes('add')
  }
  // "Crack two into the pan": these actions tell what they are done to.
  if ((x === 'crack' || x === 'dredge' || x === 'knead' || x === 'scramble' || x === 'poach') && (i === 0 || BEFORE_VERB.has(before))) return true
  return before !== 'one' && standsAsThing(p, i)
}

function markWords(p: Piece, startsSentence: boolean, said: readonly string[], context: Context, inTitle: boolean): Mark[] {
  const w = p.words
  const marks: Mark[] = w.map((x) => (KITCHEN_WORDS.has(x) && !QUALIFIERS.has(x) ? 'kitchen' : 'food'))
  const whole = new Array<boolean>(w.length).fill(false)
  for (let i = 0; i < w.length; i++) {
    for (const phrase of phrasesFrom(w[i])) if (phraseAt(w, i, phrase)) whole.fill(true, i, i + phrase.length)
  }
  w.forEach((x, i) => {
    if (whole[i]) marks[i] = 'food'
    else if (inTitle && TITLE_WORDS.has(x)) marks[i] = [...TITLE_WORDS.get(x)!].some((by) => context.listed.has(by)) ? 'kitchen' : 'show'
    else if (MIXTURES.has(x) && explained(x, context)) marks[i] = 'kitchen'
    // "Slice the cauliflower into thick steaks" names a shape.
    else if (x === 'steak' && w.slice(0, i).includes('into') && CUT_INTO.test(p.raw.join(' '))) marks[i] = 'show'
    else if ((x === 'seed' || x === 'seasoning' || x === 'chop') && !isThing(p, i, said)) marks[i] = 'kitchen'
    else if (madeInto(x, [...said, ...w.slice(0, i)])) marks[i] = 'kitchen'
    else if (ACTION_WORDS.has(x)) marks[i] = actionAt(p, i, startsSentence)
    else if (EXPLAINED_BY.has(x) && (marks[i] === 'kitchen' || x === 'white')) {
      const thing = x === 'white' ? p.raw[i] === 'whites' || (ARTICLES.has(w[i - 1]) && (w[i + 1] === undefined || LITTLE.has(w[i + 1]))) : isThing(p, i, [...said, ...w.slice(0, i)])
      if (thing && !explained(x, context)) marks[i] = 'show'
    } else if ((marks[i] === 'kitchen' || (QUALIFIERS.has(x) && !isNamed(x))) && !explained(x, context) && hidesFood(p, i)) marks[i] = 'show'
  })
  for (const phrase of NOT_FOOD_PHRASES) {
    for (let i = 0; i < w.length; i++) if (phraseAt(w, i, phrase)) marks.fill('kitchen', i, i + phrase.length)
  }
  return marks
}

/** A text outside the ingredient list, read against the list. */
export interface Prose {
  /** What is left for the food rules, one text for each sentence, so that "gluten-free" does not reach into the next one. */
  texts: string[]
  /** Runs of words that can name a food, and that no line of the list means. */
  runs: string[][]
  /** Words that can be a food where they stand, and nothing explains them. As written. */
  show: string[]
  /** All words, to find those that no list knows. */
  pieces: string[][]
}

/**
 * A title, a description or a step, made ready for the food rules. Two things are taken out of it: words
 * that name no food ("muffin tin", "toast the seeds"), and a name that means something in the list. "Cook
 * the pasta" means the gluten-free pasta of the list, which has passed. That holds only when the whole run
 * of words is in one line: "whole milk" is not the oat milk, and "soy sauce" is not soy milk and tomato
 * sauce.
 *
 * `dishes` are the words of a title that has passed the food rules. "Flip the pancakes" means the pancakes
 * of "Gluten-Free Pancakes", but only when the list has something that makes one.
 */
export function readProse(folded: string, context: Context, dishes: ReadonlySet<string>, inTitle = false): Prose {
  const out: Prose = { texts: [], runs: [], show: [], pieces: [] }
  let text = ''
  let said: string[] = []
  for (const piece of piecesOf(folded)) {
    const w = piece.words
    const marks = markWords(piece, said.length === 0, said, context, inTitle)
    out.pieces.push(w)
    out.show.push(...piece.raw.filter((_, i) => marks[i] === 'show'))
    for (let i = 0; i < w.length; ) {
      if (marks[i] !== 'food' && !(w[i] === 'of' && i > 0 && marks[i - 1] === 'food' && marks[i + 1] === 'food')) {
        text += w[i] === 'or' ? ' or ' : ' ; xx ; '
        i++
        continue
      }
      let end = i
      while (end < w.length && (marks[end] === 'food' || (w[end] === 'of' && marks[end + 1] === 'food'))) end++
      const run = w.slice(i, end)
      if (context.lines.some((l) => meansListed(run, l.pieces))) text += ' ; xx ; '
      else {
        const isDish = (name: string) => dishes.has(name) && EXPLAINED_BY.has(name) && explained(name, context)
        text += ` ${namesIn(run).map((name) => (isDish(name) ? '; xx ;' : name)).join(' ')} `
        out.runs.push(run.filter((x) => x !== 'of' || run.length > 2))
      }
      i = end
    }
    said.push(...w)
    if ('.!?'.includes(piece.end)) {
      out.texts.push(text)
      text = ''
      said = []
    } else text += piece.end === '/' ? ' / ' : ' , '
  }
  out.texts.push(text)
  return out
}
