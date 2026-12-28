import { singularizeWord } from '../ingredients'
import { scanDiet } from '../recipe-import/diet'
import { PASTA_SHAPES, normalizeTag, readings } from './analyze'

/**
 * Household dietary restrictions (meal preferences, issue #173) as filters for
 * the planner. The list matches the web app's Meal Preferences.
 *
 * A recipe is LEFT OUT when its title or ingredient lines show the problem. This
 * is a convenience filter, not a guarantee: it cannot see hidden ingredients in a
 * sauce, spice blend or store-bought item, so labels must still be checked.
 *
 * How each one is enforced:
 *   vegetarian, vegan   `scanDiet` over the title and ingredient lines (meat, fish, gelatin,
 *                       and for vegan also dairy, egg and honey). Fails closed: a recipe too
 *                       long to scan completely is left out.
 *   dairy-free          excluded ingredient group "dairy" (butter, ghee, whey, cheeses...)
 *   nut-free            excluded groups "tree nut" and "peanut" (almond, almond flour, pesto...)
 *   gluten-free         excluded group "gluten" (flour, pasta shapes, soy sauce...)
 *   halal               the tag AND no pork, bacon, ham, lard, gelatin, sausage, cured pork or alcohol in the text
 *   kosher              the tag AND no pork, bacon, ham, lard, gelatin, sausage, shellfish, catfish, eel or rabbit in the text
 *   keto                the tag AND no pasta, noodles, bread, rice, sugar, potato, flour, honey, syrup, oats, corn, beans or quinoa in the text
 *   low-carb, paleo     the recipe must CARRY that tag (the text cannot prove them)
 *
 * The ingredient groups reuse ALLERGEN_ALIASES and ALLERGEN_SAFE_FORMS, so "almond milk"
 * and "peanut butter" do not trip dairy-free, and "almond flour" does not trip gluten-free.
 */
export const DIETARY_RESTRICTIONS = ['vegetarian', 'vegan', 'gluten-free', 'dairy-free', 'nut-free', 'kosher', 'halal', 'low-carb', 'keto', 'paleo'] as const
export type DietaryRestriction = (typeof DIETARY_RESTRICTIONS)[number]

const KNOWN: ReadonlySet<string> = new Set(DIETARY_RESTRICTIONS)
const TAG_REQUIRED: ReadonlySet<string> = new Set(['kosher', 'halal', 'low-carb', 'keto', 'paleo'])
const TERMS: Readonly<Record<string, readonly string[]>> = Object.freeze({
  'dairy-free': ['dairy'],
  'nut-free': ['tree nut', 'peanut'],
  'gluten-free': ['gluten'],
  kosher: ['shellfish'],
})

/** True for a known restriction name, in its stored form ('gluten-free'). */
export function isDietaryRestriction(v: unknown): v is DietaryRestriction {
  return typeof v === 'string' && KNOWN.has(v)
}

/** What a list of restrictions asks of the planner. Unknown entries are returned in `unknown` and enforce nothing. */
export interface DietaryRules {
  /** Restrictions that were understood, in DIETARY_RESTRICTIONS order, without duplicates. */
  restrictions: DietaryRestriction[]
  /** Entries that are not a known restriction. */
  unknown: string[]
  /** True when the input was given but is not a list. A lone text value is read as a one entry list; any other value asks for nothing. */
  notAList: boolean
  /** Tags every recipe must carry. */
  includeTags: string[]
  /** Excluded ingredient terms (allergen group names, or plain words). */
  excludeTerms: string[]
  /** 'vegan' when vegan is on, else 'vegetarian' when it is on, else null. */
  scan: 'vegan' | 'vegetarian' | null
  /** Keto is on: the text is checked for high carb staples. */
  keto: boolean
  /** Restrictions whose text is checked word by word (halal, kosher, keto), in that order. */
  wordScans: WordScan[]
}

export function dietaryRules(input: unknown): DietaryRules {
  const rules: DietaryRules = { restrictions: [], unknown: [], notAList: false, includeTags: [], excludeTerms: [], scan: null, keto: false, wordScans: [] }
  let list: unknown[] = []
  if (Array.isArray(input)) list = input
  else if (input !== undefined && input !== null) {
    rules.notAList = true
    // A restriction that arrived as bare text ("nut-free") is still a restriction: read it, never drop it.
    if (typeof input === 'string') list = [input]
  }
  const given = new Set<string>()
  for (const raw of list) {
    // Folded the same way tags are ("Gluten Free" and "gluten_free" are gluten-free).
    const name = typeof raw === 'string' ? normalizeTag(raw) : ''
    if (KNOWN.has(name)) given.add(name)
    else rules.unknown.push(typeof raw === 'string' ? raw : String(raw))
  }
  for (const r of DIETARY_RESTRICTIONS) {
    if (!given.has(r)) continue
    rules.restrictions.push(r)
    if (TAG_REQUIRED.has(r)) rules.includeTags.push(r)
    for (const t of TERMS[r] ?? []) if (!rules.excludeTerms.includes(t)) rules.excludeTerms.push(t)
  }
  rules.scan = given.has('vegan') ? 'vegan' : given.has('vegetarian') ? 'vegetarian' : null
  rules.keto = given.has('keto')
  rules.wordScans = WORD_SCANS.filter((k) => given.has(k))
  return rules
}

/** True when the recipe text shows meat or fish (vegetarian), or any animal product (vegan), or could not be read completely. */
export function breaksVegDiet(mode: 'vegan' | 'vegetarian', title: string, ingredients: readonly string[]): boolean {
  const titles = readings(title)
  const evidence = scanDiet([...titles, ...ingredients.flatMap(readings)], titles.length)
  return evidence.overBudget || (mode === 'vegan' ? evidence.blocksVegan : evidence.blocksVegetarian)
}

// --- halal, kosher and keto: words in the text -------------------------------------------------------------------------

export type WordScan = 'halal' | 'kosher' | 'keto'
const WORD_SCANS: readonly WordScan[] = ['halal', 'kosher', 'keto']
/**
 * Low-carb and paleo have word lists too, but only for a recipe that a model wrote (recipe-check.ts).
 * For the family's own recipes the tag alone decides, as before: who tagged a recipe low-carb knows it.
 * It is the same with sweet fruit, starchy roots and keto: a few grapes can fit, and the person who set the tag knows how many.
 */
export type GeneratedScan = WordScan | 'low-carb' | 'paleo' | 'keto-more'

/** Pork, what is made from it, and gelatin (usually pork). Sausage is left out unless qualified: "turkey sausage" cannot be told from pork. */
const PORK = [
  'pork', 'bacon', 'ham', 'lard', 'gelatin', 'gelatine', 'prosciutto', 'pancetta', 'pepperoni', 'salami', 'chorizo', 'guanciale', 'capicola', 'capocollo',
  'coppa', 'soppressata', 'nduja', 'jamon', 'speck', 'carnitas', 'lardon', 'lardo', 'chicharron', 'chicharrones', 'sausage', 'kielbasa', 'bratwurst',
  'andouille', 'mortadella', 'bologna', 'baloney', 'hot dog', 'hotdog', 'frankfurter', 'wiener', 'liverwurst', 'wurst', 'sobrasada', 'lap cheong', 'boudin',
  'linguica', 'longaniza', 'saucisson', 'salumi', 'fatback', 'trotter', 'pig', 'hog', 'spam',
  'gammon', 'marshmallow', 'jello', 'jell o', 'aspic', 'gummy', 'cerdo', 'porc', 'jambon', 'schinken', 'tocino',
]
/** Sweets that are made without gelatin from a pig. None of these phrases holds one of the names above that is about something else. */
const NO_PORK = ['vegan', 'vegetarian', 'kosher', 'halal'].flatMap((w) => ['marshmallow', 'jello', 'gummy'].map((s) => `${w} ${s}`))
const ALCOHOL = [
  'wine', 'mirin', 'rum', 'sake', 'bourbon', 'beer', 'ale', 'lager', 'stout', 'whiskey', 'whisky', 'vodka', 'brandy', 'cognac', 'liqueur', 'sherry', 'vermouth',
  'marsala', 'champagne', 'prosecco', 'tequila', 'gin', 'schnapps', 'kirsch', 'amaretto',
  'sangria', 'sambuca', 'limoncello', 'kahlua', 'irish cream', 'triple sec', 'cointreau', 'grand marnier', 'campari', 'aperol', 'absinthe', 'pernod', 'ouzo', 'grappa', 'pisco', 'mezcal',
  'soju', 'shaoxing', 'riesling', 'chardonnay', 'merlot', 'cabernet', 'pinot noir', 'pinot grigio', 'sauvignon', 'chianti', 'madeira', 'pilsner', 'frangelico', 'nocino', 'hard cider',
]
const NOT_KOSHER = ['catfish', 'eel', 'unagi', 'anago', 'rabbit', 'hare', 'shark', 'monkfish', 'sturgeon', 'caviar', 'camel', 'horse', 'frog', 'snail', 'escargot', 'alligator', 'crocodile', 'gammon']
const KETO = [
  'pasta', ...PASTA_SHAPES, 'noodle', 'bread', 'breadcrumb', 'crouton', 'panko', 'rice', 'sugar', 'potato', 'bun', 'bagel', 'tortilla', 'cracker',
  'flour', 'honey', 'maple syrup', 'agave', 'molasses', 'oat', 'oatmeal', 'granola', 'cereal', 'corn', 'cornstarch', 'corn starch', 'cornmeal', 'bean',
  'garbanzo', 'chickpea', 'lentil', 'quinoa', 'banana', 'ketchup', 'raisin',
  // More names for corn and potatoes.
  'polenta', 'grits', 'corn syrup', 'french fry', 'hash brown', 'tater tot',
]
/** For generated recipes only, see GeneratedScan. */
const KETO_MORE = ['grape', 'mango', 'date', 'pineapple', 'fruit juice', 'orange juice', 'apple juice', 'grape juice', 'yam', 'plantain', 'cassava', 'yuca', 'taro']

const LOW_CARB = [
  'pasta', ...PASTA_SHAPES, 'noodle', 'bread', 'breadcrumb', 'crouton', 'panko', 'rice', 'sugar', 'potato', 'bun', 'bagel', 'tortilla', 'cracker', 'flour',
  'agave', 'honey', 'maple syrup', 'corn syrup', 'french fry', 'hash brown', 'tater tot', 'fruit juice', 'orange juice', 'apple juice', 'grape juice',
  'oat', 'oatmeal', 'granola', 'cereal', 'corn', 'cornstarch', 'corn starch', 'cornmeal', 'polenta', 'grits', 'bulgur', 'barley', 'farro', 'millet', 'pita', 'naan',
]
/** Few carbohydrates is another rule than no grain: potatoes, honey and fruit are paleo. */
const PALEO_SWEET: ReadonlySet<string> = new Set(['potato', 'agave', 'honey', 'maple syrup', 'french fry', 'hash brown', 'tater tot', 'fruit juice', 'orange juice', 'apple juice', 'grape juice'])
const PALEO = [
  ...LOW_CARB.filter((w) => !PALEO_SWEET.has(w)), 'quinoa', 'wheat', 'rye', 'spelt', 'sorghum', 'soy', 'soy sauce', 'tofu', 'tempeh', 'edamame', 'miso', 'tamari', 'bean', 'lentil', 'chickpea',
  'garbanzo', 'peanut', 'hummus', 'milk', 'butter', 'cheese', 'cream', 'yogurt', 'corn syrup', 'canola oil', 'soybean oil',
]

const norm = (phrase: string): string[] => phrase.split(' ').map(singularizeWord)
const compile = (words: readonly string[], safe: readonly string[]) => ({
  words: new Set(words.map((w) => norm(w).join(' '))),
  safe: safe.map(norm),
  max: Math.max(...words.map((w) => w.split(' ').length)),
})
/** Low carb stand-ins that contain a staple's name. */
const KETO_SAFE = [
  'cauliflower rice', 'riced cauliflower', 'broccoli rice', 'cauli rice', 'shirataki rice', 'konjac rice', 'shirataki noodle', 'konjac noodle',
  'zucchini noodle', 'kelp noodle', 'sugar free', 'sugar snap', 'rice vinegar', 'rice wine vinegar', 'sugar substitute', 'spaghetti squash', 'no sugar added',
  'keto bread', 'keto pasta', 'keto noodle', 'keto tortilla', 'keto bun', 'keto bagel', 'keto wrap', 'keto cracker', 'low carb bread', 'low carb pasta',
  'low carb tortilla', 'almond flour', 'coconut flour', 'flax flour', 'lupin flour', 'sunflower flour', 'hazelnut flour', 'walnut flour', 'pecan flour',
  'peanut flour', 'soy flour', 'sesame flour', 'green bean', 'string bean', 'vanilla bean', 'coffee bean', 'cocoa bean', 'cacao bean', 'bean sprout', 'wax bean',
  'long bean', 'haricot vert',
]
const SCANS: Readonly<Record<GeneratedScan, ReturnType<typeof compile>>> = {
  halal: compile([...PORK, ...ALCOHOL], ['wine vinegar', 'rice wine vinegar', 'ginger ale', 'ginger beer', 'root beer', 'non alcoholic', 'alcohol free', 'vanilla extract', 'madeira cake', 'campari tomato', ...NO_PORK]),
  kosher: compile([...PORK, ...NOT_KOSHER], NO_PORK),
  keto: compile(KETO, [...KETO_SAFE, 'cauliflower polenta', 'cauliflower grits', 'cauliflower hash brown', 'turnip hash brown', 'zucchini hash brown', 'cauliflower tater tot']),
  'keto-more': compile(KETO_MORE, ['grape tomato', 'grape leaf', 'date night']),
  'low-carb': compile(LOW_CARB, KETO_SAFE),
  paleo: compile(PALEO, [
    ...KETO_SAFE.filter((p) => !/^(peanut|soy) flour$/.test(p)), 'almond butter', 'cashew butter', 'nut butter', 'cocoa butter', 'coconut butter', 'sunflower butter', 'apple butter',
    'almond milk', 'coconut milk', 'cashew milk', 'coconut cream', 'cashew cream', 'cashew cheese', 'coconut yogurt', 'cassava flour', 'tapioca flour', 'arrowroot flour', 'coconut sugar',
    'coconut amino', 'cream of tartar', 'butter lettuce', 'dairy free',
  ]),
}

/** The words and phrases a scan looks for, singular. For `recipe-check.ts`, which also looks for them misspelled. */
export const scanWords = (kind: GeneratedScan): ReadonlySet<string> => SCANS[kind].words

function tokensOf(text: string): string[] {
  return (text.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().match(/[a-z]+/g) ?? []).map(singularizeWord)
}

/** The first word of the kind a recipe's title or ingredient lines show (a recipe that fits has none), or null. Safe phrases are skipped. */
export function dietBreaker(kind: GeneratedScan, title: string, ingredients: readonly string[]): string | null {
  const rule = SCANS[kind]
  for (const text of [title, ...ingredients].flatMap(readings)) {
    const t = tokensOf(text)
    const skip = new Array<boolean>(t.length).fill(false)
    for (const phrase of rule.safe) {
      for (let i = 0; i + phrase.length <= t.length; i++) {
        if (phrase.every((w, j) => t[i + j] === w)) for (let j = 0; j < phrase.length; j++) skip[i + j] = true
      }
    }
    for (let i = 0; i < t.length; i++) {
      if (skip[i]) continue
      for (let n = Math.min(rule.max, t.length - i); n >= 1; n--) {
        if (skip.slice(i, i + n).some(Boolean)) continue
        const joined = t.slice(i, i + n).join(' ')
        if (rule.words.has(joined)) return joined
      }
    }
  }
  return null
}

/** The first high carb staple a recipe shows, or null. Cauliflower rice, sugar-free, keto bread and the like are fine. */
export const ketoBreaker = (title: string, ingredients: readonly string[]): string | null => dietBreaker('keto', title, ingredients)
