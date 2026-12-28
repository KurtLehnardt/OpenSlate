import {
  ingredientStorageKey,
  isSectionHeader,
  normalizeIngredientName,
  parseIngredientLine,
  singularizeWord,
  MAX_NAME_LENGTH,
  type ParsedIngredient,
} from '../ingredients'
import { nameWords } from '../ingredients/normalize'
import { ingredientKeys, keysCover, type IngredientKeys } from '../ingredients/parse'
import { dayNumber } from './dates'
import { KINDS_OF, MORE_NAMES, STAND_INS } from './more-names'
import type { Steps } from './steps'
import type {
  CoverageLine,
  CoveredLine,
  PlannerPantryItem,
  PlannerRecipe,
  RecipeCoverage,
} from './types'

/**
 * Ingredients that are in nearly every recipe and never "the main thing".
 * The main ingredient of a recipe is its first required line whose match key
 * is not in this set.
 */
export const NON_MAIN_INGREDIENTS: ReadonlySet<string> = new Set(
  [
    'water', 'salt', 'pepper', 'black pepper', 'oil', 'olive oil', 'vegetable oil', 'cooking oil', 'butter',
    'sugar', 'flour', 'garlic', 'onion', 'stock', 'broth', 'chicken broth', 'vegetable broth', 'soy sauce',
    'vinegar', 'milk', 'egg', 'lemon juice', 'baking powder', 'baking soda', 'cornstarch',
  ].map((n) => normalizeIngredientName(n)),
)

// ---------------------------------------------------------------------------
// Tags

/** Lowercase, trimmed, with runs of spaces, hyphens and underscores folded to one hyphen ("Gluten free", "gluten_free" and "Gluten-Free" are one tag). */
export function normalizeTag(tag: unknown): string {
  if (typeof tag !== 'string') return ''
  let out = ''
  let gap = false
  for (const c of tag.trim().toLowerCase()) {
    if (c === ' ' || c === '-' || c === '_' || c === '\t' || c === '\n' || c === '\r') {
      gap = out !== ''
    } else {
      if (gap) out += '-'
      gap = false
      out += c
    }
  }
  return out
}

/**
 * Tags a tag implies. A recipe tagged vegan also counts as vegetarian and
 * dairy-free, for `includeTags` and `excludeTags` alike. Nothing else is implied
 * (vegan does not imply gluten-free).
 */
export const TAG_IMPLICATIONS: Readonly<Record<string, readonly string[]>> = Object.freeze({
  vegan: ['vegetarian', 'dairy-free'],
})

/**
 * Tags that mark a recipe as not a meal: a recipe with one of them and no
 * meal-slot tag (breakfast, lunch, dinner, snack) fits no slot, so it is never
 * planned as lunch or dinner (or as a snack). Compared after `normalizeTag`.
 * An explicit meal-slot tag always wins: a recipe tagged "smoothie" and
 * "breakfast" is a breakfast, "dessert" and "dinner" is a dinner.
 */
export const NON_MEAL_TAGS: ReadonlySet<string> = new Set([
  'dessert', 'desserts', 'side', 'sides', 'side-dish', 'side-dishes', 'drink', 'drinks', 'beverage', 'beverages',
  'appetizer', 'appetizers', 'starter', 'starters', 'sauce', 'sauces', 'dip', 'dips', 'condiment', 'condiments',
  'smoothie', 'smoothies', 'cocktail', 'cocktails',
])

// ---------------------------------------------------------------------------
// Excluded ingredients

const PEANUT = [
  'groundnut', 'arachis', 'satay', 'mixed nut', 'trail mix', 'pb', 'mole', 'pad thai', 'kung pao', 'gado gado', 'massaman', 'panang',
  'snickers', "reese's pieces", "reese's", 'nutter butter', 'goober', 'goober pea', 'butterfinger', 'peanut',
]
const SESAME = ['tahini', 'tahina', 'benne', 'hummus', "za'atar", 'zaatar', 'halva', 'halvah', 'gomasio', 'sesame oil']
const DAIRY = [
  'milk', 'butter', 'cream', 'cheese', 'yogurt', 'yoghurt', 'ghee', 'whey', 'buttermilk', 'half-and-half', 'creme fraiche', 'crème fraîche',
  'mascarpone', 'pecorino', 'parmesan', 'ricotta', 'mozzarella', 'cheddar', 'feta', 'brie', 'sour cream', 'custard', 'ice cream', 'kefir',
  'paneer', 'casein', 'caseinate', 'lactose', 'gouda', 'gruyere', 'provolone', 'halloumi', 'burrata', 'queso', 'parmigiano', 'romano', 'asiago',
  'gorgonzola', 'camembert', 'stilton', 'emmental', 'manchego', 'quark', 'skyr', 'dulce de leche',
  // Cheeses and creams that do not say "cheese" or "cream".
  'monterey', 'monterey jack', 'pepper jack', 'colby', 'colby jack', 'swiss', 'cotija', 'labneh', 'crema', 'velveeta', 'alfredo', 'bechamel',
  'tzatziki', 'raita', 'havarti', 'fontina', 'muenster', 'jarlsberg', 'edam', 'taleggio', 'grana padano', 'neufchatel', 'boursin', 'roquefort',
  'chevre', 'fromage', 'mizithra', 'cheesecake', 'buttercream', 'butterscotch', 'milkshake', 'gelato', 'lassi', 'condensed milk', 'panna cotta',
  'gratin', 'ranch', 'curd', 'creme', 'creamer',
  // Sauces, sweets and dishes made with dairy that do not name it.
  'white chocolate', 'pesto', 'caesar', 'caesar dressing', 'hollandaise', 'bearnaise', 'béarnaise', 'beurre blanc', 'beurre', 'mornay', 'eggnog', 'sherbet',
  'cool whip', 'whipped topping', 'cajeta', 'dahi', 'khoya', 'khoa', 'malai', 'oaxaca', 'comte', 'comté', 'raclette', 'carbonara', 'tikka masala',
  'butter chicken', 'makhani', 'korma', 'kheer', 'rasmalai', 'kulfi', 'gulab jamun', 'caramel', 'fudge', 'kraft singles', 'poutine', 'fondue', 'ganache',
  'tiramisu', 'quiche', 'cannoli', 'souffle', 'milk powder', 'dry milk', 'clotted cream', 'american cheese',
]
/** Pasta, noodle and dumpling shapes that never say "pasta" (gluten, and high carb for keto). */
export const PASTA_SHAPES: readonly string[] = [
  'spaghetti', 'penne', 'macaroni', 'linguine', 'fettuccine', 'rigatoni', 'lasagna', 'lasagne', 'ravioli', 'gnocchi', 'orzo', 'ramen', 'udon', 'soba',
  'couscous', 'noodle',
  'fusilli', 'rotini', 'ziti', 'farfalle', 'tortellini', 'tortelloni', 'pappardelle', 'vermicelli', 'capellini', 'angel hair', 'tagliatelle',
  'tagliolini', 'cavatappi', 'bucatini', 'gemelli', 'conchiglie', 'cannelloni', 'manicotti', 'paccheri', 'orecchiette', 'radiatori', 'campanelle',
  'cavatelli', 'trofie', 'spaetzle', 'spatzle', 'mafaldine', 'ditalini', 'stelline', 'pastina', 'fideo', 'lo mein', 'chow mein', 'elbow', 'rigati',
  'strozzapreti', 'garganelli', 'casarecce', 'maccheroni', 'perciatelli', 'tagliarini', 'agnolotti', 'cappelletti', 'mezzaluna', 'lumache',
]
const GLUTEN = [
  'wheat', 'flour', 'barley', 'rye', 'bread', 'pasta', 'soy sauce', 'spaghetti', 'noodle', 'couscous', 'breadcrumb', 'tortilla', 'macaroni',
  'penne', 'panko', 'pizza dough', 'crouton', 'naan', 'pita', 'bulgur', 'semolina', 'seitan', 'farro', 'spelt', 'cracker', 'biscuit', 'cake',
  'pastry', 'puff pastry', 'phyllo', 'filo', 'ramen', 'udon', 'orzo', 'lasagna', 'lasagne', 'fettuccine', 'linguine', 'rigatoni', 'ravioli',
  'gnocchi', 'malt', 'beer', 'bagel', 'bun', 'pretzel', 'dumpling', 'wonton', 'crust', 'graham', 'bran', 'durum', 'kamut', 'einkorn', 'soba',
  'tempura', 'dough', 'batter', 'cookie', 'muffin', 'doughnut', 'donut', 'waffle', 'pancake', 'crepe', 'scone', 'brioche', 'baguette',
  'ciabatta', 'roll',
  ...PASTA_SHAPES,
  // Breads, pastries and other wheat products.
  'croissant', 'matzo', 'matzah', 'matzoh', 'flatbread', 'cornbread', 'farina', 'freekeh', 'freekah', 'cous cous', 'teriyaki', 'hoisin',
  'cream of wheat', 'wheat berry', 'wheatberry', 'wheat germ', 'emmer', 'triticale', 'sourdough', 'focaccia', 'chapati', 'chapatti', 'roti', 'paratha',
  'puri', 'poori', 'bannock', 'stuffing', 'breading', 'breaded', 'battered', 'pizza', 'calzone', 'stromboli', 'empanada', 'pierogi', 'gyoza',
  'potsticker', 'samosa', 'strudel', 'danish', 'eclair', 'profiterole', 'shortbread', 'gingersnap', 'beignet', 'churro', 'cannoli', 'crumpet',
  'pumpernickel', 'rusk', 'zwieback', 'wafer', 'brownie', 'granola', 'cereal', 'roux', 'gravy', 'oyster sauce', 'oat', 'oatmeal', 'bechamel', 'bulgar',
  // Sauces, drinks and foods made with wheat, barley or malt that do not name it.
  'gochujang', 'ponzu', 'shoyu', 'stout', 'ale', 'lager', 'porter', 'malted', 'malted milk', 'somen', 'lavash', 'biscotti', 'ladyfinger', 'savoiardi',
  'bisquick', 'tonkatsu', 'black bean sauce', 'bao', 'baozi', 'mantou', 'tabbouleh', 'tabouleh', 'kibbeh', 'panzanella', 'gnudi', 'cheerios', 'crispbread',
  'licorice', 'liquorice', 'corn flake', 'rice krispies', 'muesli', 'shredded wheat', 'toast', 'tiramisu', 'streusel', 'cobbler', 'crumble', 'stollen',
  'panettone', 'babka', 'blini', 'dim sum', 'shumai', 'siu mai', 'xiaolongbao', 'imitation crab', 'kvass',
]
const EGG = ['mayonnaise', 'mayo', 'aioli', 'meringue', 'hollandaise', 'custard', 'eggnog', 'souffle', 'quiche', 'frittata', 'omelet', 'omelette',
  'brioche', 'challah', 'ladyfinger', 'savoiardi', 'bearnaise', 'béarnaise', 'carbonara', 'caesar dressing', 'pavlova', 'tiramisu', 'macaron', 'macaroon']
const SHELLFISH = [
  'shrimp', 'prawn', 'crab', 'lobster', 'scallop', 'crayfish', 'langoustine', 'scampi', 'crawfish', 'mussel', 'clam', 'oyster', 'squid',
  'calamari', 'octopus', 'abalone', 'cockle', 'krill', 'seafood',
]
const TREE_NUT = [
  'nut', 'almond', 'cashew', 'walnut', 'pecan', 'pistachio', 'hazelnut', 'macadamia', 'brazil nut', 'pine nut', 'chestnut', 'praline', 'marzipan',
  'nutella', 'frangipane', 'pesto', 'baklava', 'nougat', 'amaretto', 'filbert', 'gianduja',
  'amaretti', 'macaron', 'macaroon', 'romesco', 'dukkah', 'orgeat', 'pinoli', 'pignoli', 'pinon', 'mole', 'torrone', 'linzer', 'frangelico', 'nocino',
  'marcona', 'gianduia', 'trail mix',
  'muhammara', 'nogada', 'waldorf', 'picada', 'financier', 'amandine', 'almondine', 'turron', 'turrón', 'duqqa', 'tarator', 'snickers', 'nutter butter',
  'mandelbrot', 'florentine', 'korma', 'rocky road', 'toblerone', 'ferrero rocher', 'bakewell', 'mazapan', 'stollen', 'kinder bueno',
]
const FISH = [
  'salmon', 'tuna', 'cod', 'anchovy', 'sardine', 'tilapia', 'halibut', 'trout', 'mackerel', 'haddock', 'fish sauce', 'worcestershire',
  'swordfish', 'pollock', 'snapper', 'catfish', 'herring', 'bass', 'perch', 'eel', 'caviar', 'roe', 'surimi', 'seafood', 'bonito', 'dashi',
]
const SOY = ['soy sauce', 'tofu', 'edamame', 'miso', 'tempeh', 'tamari', 'soybean', 'soya', 'shoyu', 'teriyaki', 'hoisin', 'natto', 'bean curd', 'yuba', 'okara']

/**
 * What an excluded term also means. The tables are explicit, and nothing is
 * expanded anywhere else. An excluded term (compared singular, lowercase) also
 * excludes every entry listed for it. Use the group names as the excluded terms
 * for common allergens: peanut, sesame, dairy, gluten, egg, shellfish, tree nut,
 * fish and soy. `milk` is another name for `dairy`, `wheat` for `gluten`, and
 * `nut`, `nuts`, `tree nut` and `tree nuts` for `tree nut`. When a family types `nuts`, peanuts are
 * left out too (`food-entries.ts`). More names for the same groups are in `more-names.ts`.
 *
 * Each list starts with the core names and adds the foods a word match would
 * otherwise miss (hummus is not "tahini", parmesan is not "cheese", spaghetti is
 * not "pasta"). Over-matching is accepted: "gluten" lists flour, beer and soy
 * sauce, so it also removes rice flour in a recipe that says "flour or rice
 * flour". Excluding a term that is not a group name expands nothing.
 *
 * For these group terms (and only these) the scan skips the safe forms in
 * `ALLERGEN_SAFE_FORMS`: "X-free" phrases and plant milks. An alternative that
 * names the allergen is still excluded ("butter or margarine" excludes dairy).
 *
 * This is a convenience filter, not an allergy guarantee.
 */
export const ALLERGEN_ALIASES: Readonly<Record<string, readonly string[]>> = Object.freeze({
  peanut: PEANUT,
  sesame: SESAME,
  dairy: DAIRY,
  milk: DAIRY,
  gluten: GLUTEN,
  wheat: GLUTEN,
  egg: EGG,
  shellfish: SHELLFISH,
  'tree nut': TREE_NUT,
  nut: TREE_NUT,
  fish: FISH,
  soy: SOY,
  soya: SOY,
  lactose: DAIRY,
})

/** The group a term belongs to (milk is dairy, wheat is gluten, nut is tree nut), or undefined when the term is not an allergen group. */
const GROUP_OF: Readonly<Record<string, string>> = Object.freeze({
  peanut: 'peanut', sesame: 'sesame', dairy: 'dairy', milk: 'dairy', gluten: 'gluten', wheat: 'gluten', egg: 'egg',
  shellfish: 'shellfish', 'tree nut': 'tree nut', nut: 'tree nut', fish: 'fish', soy: 'soy', soya: 'soy',
  // The foods of dairy, but a group of its own: lactose-free milk is fine for this family, and not for a milk allergy.
  lactose: 'lactose',
})

/** The added names of a group, or the kinds of a food that is no group ("pork"). The first lists have the names of lactose under dairy, and so have the added ones. */
const moreNamesOf = (food: string) => own(MORE_NAMES, food === 'lactose' ? 'dairy' : food) ?? own(KINDS_OF, food)

/**
 * Names the ingredient module keeps apart (coriander the spice and cilantro
 * the herb) but a person excluding one means both. Applied in both directions. A food that is
 * named by its kinds ("bacon" is pork, and pork is not only bacon) is in `KINDS_OF`.
 */
export const EXCLUSION_SYNONYMS: Readonly<Record<string, readonly string[]>> = Object.freeze({
  coriander: ['cilantro'],
  cilantro: ['coriander'],
})

function product(first: readonly string[], second: readonly string[]): string[] {
  const out: string[] = []
  for (const a of first) for (const b of second) out.push(`${a} ${b}`)
  return out
}

const NOT_DAIRY: readonly string[] = [
  ...product(['vegan', 'coconut', 'oat', 'almond', 'soy', 'soya', 'rice', 'cashew', 'hemp', 'pea', 'hazelnut', 'macadamia', 'flax'], ['milk', 'cream', 'yogurt', 'yoghurt', 'cheese', 'butter']),
  ...product(['peanut', 'nut', 'cocoa', 'shea', 'apple', 'sunflower', 'seed', 'sesame'], ['butter']),
  'cream of tartar', 'cream of coconut', 'butter bean', 'butter lettuce', 'swiss chard',
]

/**
 * What a group term does NOT match, per group. Two kinds:
 *
 * - `free`: words that, written before "free", make the rest of the clause safe
 *   ("gluten-free pasta", "dairy free cheese shreds", "peanut-free granola"). A clause
 *   that is only "gluten-free" (as in "pasta, gluten-free") makes the previous clause safe.
 *   The safe stretch ends at "and", "plus" or "with", and at a comma, bracket or "or".
 * - `phrases`: ingredients that are not the allergen although they contain its name
 *   (oat, coconut, almond, soy and rice milk, peanut butter, cream of tartar, rice noodles).
 *
 * "gluten-free soy sauce" is safe for gluten but not for soy.
 */
export const ALLERGEN_SAFE_FORMS: Readonly<Record<string, { free: readonly string[]; phrases: readonly string[] }>> = Object.freeze({
  peanut: { free: ['peanut'], phrases: [] },
  sesame: { free: ['sesame'], phrases: [] },
  dairy: { free: ['dairy', 'milk'], phrases: NOT_DAIRY },
  lactose: { free: ['dairy', 'milk', 'lactose'], phrases: NOT_DAIRY },
  gluten: {
    // Not 'wheat': "wheat-free" rye bread and "wheat free" spelt flour still contain gluten.
    free: ['gluten'],
    phrases: [
      'spaghetti squash', 'ginger ale', 'ginger beer',
      ...product(
      ['rice', 'corn', 'almond', 'coconut', 'chickpea', 'tapioca', 'cassava', 'millet', 'sorghum', 'quinoa', 'lentil', 'glass', 'shirataki', 'konjac', 'sweet potato'],
      ['noodle', 'pasta', 'flour', 'cake', 'cracker', 'tortilla'],
    ),
    ],
  },
  egg: { free: ['egg'], phrases: [] },
  shellfish: { free: ['shellfish'], phrases: [] },
  'tree nut': { free: ['nut'], phrases: ['water chestnut'] },
  fish: { free: ['fish'], phrases: [] },
  soy: { free: ['soy', 'soya'], phrases: [] },
})

/** Lines longer than this are not scanned word by word: they count as a possible hit for any exclusion. */
export const MAX_SCAN_LENGTH = MAX_NAME_LENGTH

function wordsOf(text: string): string[] {
  return nameWords(text).map(singularizeWord)
}

/** Characters that nobody sees: zero-width spaces and joiners, soft hyphens, direction marks. */
const INVISIBLE = /\p{Default_Ignorable_Code_Point}/gu

/**
 * The ways to read a text when looking for something the family must not eat. An invisible
 * character splits a word ("pe\u200banuts") or stands between two ("wheat\u200bflour"), and nobody
 * can tell which, so such a text is read both with and without them and a hit in either counts.
 */
export function readings(text: string): string[] {
  const clean = text.replace(INVISIBLE, '')
  return clean === text ? [text] : [text, clean]
}

/** The allergen group an excluded term names, or undefined. */
export function allergenGroup(term: string): string | undefined {
  for (const text of readings(term)) {
    const group = own(GROUP_OF, wordsOf(text).join(' '))
    if (group !== undefined) return group
  }
  return undefined
}

/**
 * The word sequences that stand for an excluded term: the term, its synonyms and aliases, and the keys the
 * ingredient module gives them. It stops after every few names: "gluten" has about 200, which is too much
 * work for one frame on an old iPad.
 */
function* exclusionVariantSteps(term: string): Steps<Names> {
  const out = new Map<string, string[]>()
  for (const text of readings(term)) {
    const base = wordsOf(text).join(' ')
    if (base === '') continue
    for (const w of [wordsOf(text), ...keysOf(text)]) if (w.length > 0) out.set(w.join(' '), w)
    for (const group of [ALLERGEN_ALIASES, EXCLUSION_SYNONYMS]) yield* addNames(own(group, base) ?? [], out)
  }
  return byFirstWord(out.values())
}

/** The storage key and the match key of a name, as words. */
const keysOf = (name: string): string[][] => [ingredientStorageKey(name), normalizeIngredientName(name)].map((key) => key.split(' ').filter(Boolean))

/**
 * The names of a table and their keys. A key with fewer words than the name is left out: the match key
 * drops words like "half" and "piece", so the key of "half half" is "half", and half a lemon is no milk.
 */
function* addNames(names: readonly string[], out: Map<string, string[]>): Steps<void> {
  for (let i = 0; i < names.length; i++) {
    const words = wordsOf(names[i])
    for (const w of [words, ...keysOf(names[i])]) if (w.length > 0 && w.length >= words.length) out.set(w.join(' '), w)
    if (i % 8 === 7) yield
  }
}

/** The added names of a group or a food (`more-names.ts`) as word sequences. */
function* moreVariantSteps(food: string): Steps<Names> {
  const out = new Map<string, string[]>()
  yield* addNames(moreNamesOf(food)?.names ?? [], out)
  return byFirstWord(out.values())
}

/** Names as word sequences, by their first word: a line of a few words is not compared with hundreds of names. */
export type Names = ReadonlyMap<string, readonly string[][]>

function byFirstWord(names: Iterable<string[]>): Names {
  const out = new Map<string, string[][]>()
  for (const name of names) {
    const same = out.get(name[0])
    if (same) same.push(name)
    else out.set(name[0], [name])
  }
  return out
}

const wordsAt = (hay: readonly string[], i: number, needle: readonly string[]): boolean => {
  for (let j = 0; j < needle.length; j++) if (hay[i + j] !== needle[j]) return false
  return true
}

/** Words that say that a food is made without what its name says, right in front of the name or before words of `between`. */
interface StandIns {
  before: ReadonlySet<string>
  between?: ReadonlySet<string>
}

function isStandIn(words: readonly string[], i: number, { before, between }: StandIns): boolean {
  let j = i - 1
  while (j > 0 && between?.has(words[j])) j--
  return j >= 0 && before.has(words[j])
}

/** True when one of the names is in the text as a run of whole words, and is not a stand-in there. */
function hasName(words: readonly string[], names: Names, standIns?: StandIns): boolean {
  for (let i = 0; i < words.length; i++) {
    const starting = names.get(words[i])
    if (starting !== undefined && starting.some((name) => wordsAt(words, i, name)) && !(standIns !== undefined && isStandIn(words, i, standIns))) return true
  }
  return false
}

// Compiled safe forms: word sequences and "free" words per group.
interface Phrases {
  /** In the order in which they are blanked out. */
  list: readonly string[][]
  names: Names
}
const phrasesOf = (list: string[][]): Phrases => ({ list, names: byFirstWord(list) })
const NO_PHRASES = phrasesOf([])
const NOTHING: ReadonlySet<string> = new Set()

interface CompiledForms {
  free: ReadonlySet<string>
  phrases: Phrases
  /** The exceptions of the added names, the longest first: "soy milk latte" before "soy milk". */
  except: Phrases
}
const compiledForms = new Map<string, CompiledForms>()
/** Compiled when a rule first asks for the group, and not when the app starts. */
function formsOf(food: string): CompiledForms {
  let forms = compiledForms.get(food)
  if (forms === undefined) {
    const safe = own(ALLERGEN_SAFE_FORMS, food)
    const listOf = (names: readonly string[] = []) => names.map(wordsOf).filter((w) => w.length > 0)
    forms = { free: new Set(safe?.free), phrases: phrasesOf(listOf(safe?.phrases)), except: phrasesOf(listOf(moreNamesOf(food)?.except).sort((a, b) => b.length - a.length)) }
    compiledForms.set(food, forms)
  }
  return forms
}
/** Words in front of an added name that say it is a stand-in without the food. */
const STAND_IN_OF: Readonly<Record<string, StandIns>> = {
  dairy: { before: STAND_INS.plants }, lactose: { before: STAND_INS.plants }, egg: { before: STAND_INS.plants }, fish: { before: STAND_INS.noMeat }, shellfish: { before: STAND_INS.noMeat },
  // "Turkey bacon", and "turkey Italian sausage" too.
  ...Object.fromEntries(Object.entries(KINDS_OF).flatMap(([food, { notAfter }]) => (notAfter === undefined ? [] : [[food, { before: notAfter, between: STAND_INS.between }]]))),
}

const FREE_STOP_WORDS = new Set(['and', 'or', 'plus', 'with', 'but', 'instead'])

interface Clause {
  words: string[]
  viaOr: boolean
}

/**
 * The text as clauses of words: split at commas, semicolons, brackets, slashes and "or", so each alternative is read on its own.
 * `viaOr` is true for a clause that follows "or" or a slash: it is an ALTERNATIVE, not a description of the clause before it.
 */
function clausesOf(text: string): Clause[] {
  const out: Clause[] = []
  let viaOr = false
  for (const part of text.split(/([,;()[\]/]|\bor\b)/i)) {
    if (part === undefined) continue
    if (/^(or|\/)$/i.test(part)) {
      viaOr = true
      continue
    }
    if (/^[,;()[\]]$/.test(part)) continue
    const words = wordsOf(part)
    if (words.length > 0) {
      out.push({ words, viaOr })
      viaOr = false
    }
  }
  return out
}

/** Blank the phrases in a run of words, in the order they are given. */
function blankOut(w: string[], { list, names }: Phrases): void {
  if (!hasName(w, names)) return
  for (const phrase of list) {
    for (let i = 0; i + phrase.length <= w.length; i++) if (wordsAt(w, i, phrase)) w.fill('', i, i + phrase.length)
  }
}

/** Clauses with the safe forms of a group blanked out (blank words match nothing), and before them the phrases in `first`. */
function maskedClauses(clauses: readonly Clause[], group: string, first: Phrases = NO_PHRASES): string[][] {
  const forms = formsOf(group)
  // "Butter, lactose-free or regular" can be the regular one. Before lactose was a group, an entry "lactose" left out every
  // line with that word, so a line with a choice stays left out. The other groups have always read such a line as free of them.
  const free = group === 'lactose' && clauses.some((c) => c.viaOr) ? NOTHING : forms.free
  const freeOnly: boolean[] = []
  const masked = clauses.map(({ words }) => {
    const w = words.slice()
    blankOut(w, first)
    blankOut(w, forms.phrases)
    let only = false
    for (let k = 1; k < w.length; k++) {
      if (w[k] !== 'free' || !free.has(w[k - 1])) continue
      let end = k + 1
      while (end < w.length && !FREE_STOP_WORDS.has(w[end])) end++
      for (let j = k - 1; j < end; j++) w[j] = ''
      if (words.length <= 3 && k === words.length - 1) only = true
    }
    freeOnly.push(only)
    return w
  })
  // "pasta, gluten-free": a clause that is only the "free" phrase makes the one before it safe.
  // Not when it is an alternative: "butter (or dairy-free)" and "flour or gluten-free" still name the allergen.
  for (let i = 1; i < masked.length; i++) if (freeOnly[i] && !clauses[i].viaOr) masked[i - 1] = masked[i - 1].map(() => '')
  return masked
}

// ---------------------------------------------------------------------------
// Perishables (for the shared-perishables bonus)

/**
 * An explicit, small list of words that make a missing ingredient perishable.
 * Fresh herbs, dairy and fresh produce. A line only counts when none of
 * `NOT_FRESH_WORDS` is also present (canned tomatoes, dried basil, coconut milk).
 */
export const PERISHABLE_CATEGORIES: Readonly<Record<'herbs' | 'dairy' | 'produce', readonly string[]>> = Object.freeze({
  herbs: ['basil', 'cilantro', 'parsley', 'mint', 'dill', 'chive', 'rosemary', 'thyme', 'sage', 'tarragon', 'oregano', 'scallion'],
  dairy: ['milk', 'cream', 'yogurt', 'cheese', 'cheddar', 'mozzarella', 'parmesan', 'feta', 'ricotta', 'buttermilk', 'butter', 'cottage'],
  produce: [
    'spinach', 'lettuce', 'romaine', 'kale', 'cabbage', 'broccoli', 'cauliflower', 'mushroom', 'tomato', 'cucumber', 'zucchini',
    'bell', 'jalapeno', 'avocado', 'lime', 'lemon', 'carrot', 'celery', 'eggplant', 'arugula', 'berry', 'blueberry',
    'strawberry', 'apple', 'banana', 'potato', 'asparagus', 'leek', 'shallot', 'ginger',
  ],
})

/** Words that mean the item keeps (canned, dried, frozen, ground, a sauce or a powder). */
export const NOT_FRESH_WORDS: ReadonlySet<string> = new Set([
  'canned', 'can', 'dried', 'dry', 'frozen', 'ground', 'powder', 'powdered', 'paste', 'sauce', 'broth', 'stock', 'oil', 'extract',
  'jarred', 'pickled', 'smoked', 'condensed', 'evaporated', 'coconut', 'seed', 'flake', 'crushed', 'diced', 'sun-dried', 'tartar', 'peanut', 'almond', 'nut', 'black', 'white',
])

const PERISHABLE_WORDS: ReadonlySet<string> = new Set(
  [...PERISHABLE_CATEGORIES.herbs, ...PERISHABLE_CATEGORIES.dairy, ...PERISHABLE_CATEGORIES.produce].map((w) => singularizeWord(w)),
)

function isPerishable(keyWords: readonly string[]): boolean {
  let hit = false
  for (const w of keyWords) {
    if (NOT_FRESH_WORDS.has(w)) return false
    if (PERISHABLE_WORDS.has(w)) hit = true
  }
  return hit
}

// ---------------------------------------------------------------------------
// Lines and recipes

/** What parsing a line gives. It does not depend on the pantry, so it can be kept between plans. */
export interface ParsedLine extends CoverageLine {
  optional: boolean
  /** True when the line has no ingredient name. */
  unparseable: boolean
  /** True for a section heading typed into the list ("For the sauce:"). Not an ingredient: it never counts for coverage or shopping, but the exclusion scan still reads it. */
  header: boolean
  /** Words of the match key, for word-bounded exclusion checks. */
  keyWords: string[]
  /** Words of the storage key, to find candidate pantry items. */
  storageWords: string[]
  /** True when the match key names a perishable (fresh herb, dairy, fresh produce). */
  perishable: boolean
  /** Word lists the exclusion scan reads, filled on first use (kept with the parse so rerolls skip it). */
  scan?: string[][]
  /** The same, per allergen group or food with added names, with the safe forms blanked out. */
  groupScan?: Map<string, GroupClauses>
}

/** The clauses of a text for one allergen group or one food with kinds, for every reading of it. `more` has the exceptions of the added names blanked out too. */
interface GroupClauses {
  first: string[][]
  more: string[][]
}

function groupClauses(text: string, group: string): GroupClauses {
  const { except } = formsOf(group)
  const out: GroupClauses = { first: [], more: [] }
  for (const reading of readings(text)) {
    const clauses = clausesOf(reading)
    const first = maskedClauses(clauses, group)
    out.first.push(...first)
    // The exceptions go first: "soy milk latte" is one of them, and "soy milk" is a safe form.
    const excepted = clauses.some(({ words }) => hasName(words, except.names))
    out.more.push(...(excepted ? maskedClauses(clauses, group, except) : first))
  }
  return out
}

/** An excluded term ready to scan for. `group` is set when the term names an allergen group, and `kindsOf` when it names a food of `KINDS_OF`. */
export interface ExclusionTerm {
  term: string
  variants: Names
  group?: string
  kindsOf?: string
  /** The added names of the group or the food. They are looked for with their exceptions, and the first ones are not, so an exception allows nothing that a first name leaves out. */
  more?: Names
}

/** True when a text shows one of the added names, and it is not meant otherwise there. */
function showsMore(clauses: GroupClauses, { more, group, kindsOf }: ExclusionTerm): boolean {
  const food = group ?? kindsOf
  if (more === undefined || food === undefined) return false
  return clauses.more.some((clause) => hasName(clause, more, own(STAND_IN_OF, food)))
}

/** True when a text shows a group: one of its first names, or an added one. */
const showsGroup = (clauses: GroupClauses, t: ExclusionTerm): boolean => clauses.first.some((clause) => hasName(clause, t.variants)) || showsMore(clauses, t)

/** `groupClauses` of an ingredient line, kept with its parse. */
function clausesOfLine(src: ParsedLine, food: string): GroupClauses {
  if (src.groupScan === undefined) src.groupScan = new Map()
  let clauses = src.groupScan.get(food)
  if (clauses === undefined) {
    clauses = groupClauses(src.line, food)
    src.groupScan.set(food, clauses)
  }
  return clauses
}

/**
 * The scan form of an excluded term, in small pieces. Null when the term has no words. `term` is what is
 * looked for and `shown` is the family's own word for it ("nuts" is looked for as peanut and as tree nut).
 */
export function* exclusionTermSteps(term: string, shown = term): Steps<ExclusionTerm | null> {
  const variants = yield* exclusionVariantSteps(term)
  if (variants.size === 0) return null
  const group = allergenGroup(term)
  if (group !== undefined) return { term: shown, variants, group, more: yield* moreVariantSteps(group) }
  const kindsOf = readings(term).map((text) => wordsOf(text).join(' ')).find((name) => own(KINDS_OF, name) !== undefined)
  return kindsOf === undefined ? { term: shown, variants } : { term: shown, variants, kindsOf, more: yield* moreVariantSteps(kindsOf) }
}

/**
 * Parsed ingredient lines, kept between calls to `planMeals` (pass it as
 * `options.parseCache`). Parsing is the slowest part of a plan; with a warm
 * cache a reroll skips it. Holds only parse results, which depend on the line
 * text alone, never on the pantry or the recipes. Grows with the number of
 * distinct lines; make a new one to drop it.
 */
export type ParseCache = Map<string, ParsedLine | null>

export function createParseCache(): ParseCache {
  return new Map()
}

export interface AnalyzedLine extends ParsedLine {
  /** Indexes of the pantry items that cover the line, soonest expiry first (no expiry last). Shared between lines with the same ingredient name. */
  coverers: readonly number[]
  /** The cached parse this line was built from. */
  source: ParsedLine
}

export interface AnalyzedRecipe {
  recipe: PlannerRecipe
  /** Non-blank lines that are ingredient lines (headings are in `headings`). */
  lines: AnalyzedLine[]
  /** Section headings typed into the list. Read by the exclusion scan only. */
  headings: AnalyzedLine[]
  /** `PlannerRecipe.unreadText`. Read by the exclusion scan only. */
  unreadText: AnalyzedLine[]
  unparseable: string[]
  /** Match key of the main ingredient, or '' when there is none. */
  mainKey: string
  /** Normalised tags, with implied tags added. */
  tags: ReadonlySet<string>
  servings: number | null
  titleKey: string
}

interface PantryEntry {
  name: string
  keys: IngredientKeys
  /** Day number of the last good day, or null. */
  expiresDay: number | null
}

const NO_COVERERS: readonly number[] = []

/** Own property lookup, so a tag or term called "constructor" or "__proto__" finds nothing. */
function own<T>(obj: Readonly<Record<string, T>>, key: string): T | undefined {
  return Object.prototype.hasOwnProperty.call(obj, key) ? obj[key] : undefined
}

/** `keysOf` may be a kept version of `ingredientKeys`, for a caller that analyses the same pantry again and again. */
export function createAnalyzer(
  pantry: readonly PlannerPantryItem[],
  parseCache: ParseCache = createParseCache(),
  keysOf: (name: string) => IngredientKeys = ingredientKeys,
) {
  // Pantry items are put in a canonical order (soonest expiry, then storage key, then name), so
  // no choice between items ever depends on their position in the input.
  const prepared: PantryEntry[] = []
  for (const item of pantry) {
    if (!item || typeof item.name !== 'string') continue
    const keys = keysOf(item.name)
    if (!keys.storage) continue
    prepared.push({ name: item.name, keys, expiresDay: item.expiresOn == null ? null : dayNumber(item.expiresOn) })
  }
  prepared.sort((x, y) => {
    if (x.expiresDay !== y.expiresDay) {
      if (x.expiresDay === null) return 1
      if (y.expiresDay === null) return -1
      return x.expiresDay - y.expiresDay
    }
    if (x.keys.storage !== y.keys.storage) return x.keys.storage < y.keys.storage ? -1 : 1
    return x.name < y.name ? -1 : x.name > y.name ? 1 : 0
  })
  const entries: readonly PantryEntry[] = prepared
  const byWord = new Map<string, number[]>()
  entries.forEach(({ keys }, idx) => {
    for (const w of new Set(keys.storage.split(' '))) {
      const list = byWord.get(w)
      if (list) list.push(idx)
      else byWord.set(w, [idx])
    }
  })

  function parseLine(raw: string): ParsedLine | null {
    const cached = parseCache.get(raw)
    if (cached !== undefined) return cached
    let result: ParsedLine | null = null
    if (raw.trim() !== '') {
      const parsed: ParsedIngredient = parseIngredientLine(raw)
      const key = normalizeIngredientName(parsed.item)
      const unparseable = parsed.item === '' || key === ''
      const keyWords = key === '' ? [] : key.split(' ')
      result = {
        line: raw,
        parsed,
        key,
        optional: parsed.optional === true,
        unparseable,
        header: isSectionHeader(raw),
        keyWords,
        storageWords: unparseable ? [] : ingredientStorageKey(parsed.item).split(' '),
        perishable: !unparseable && isPerishable(keyWords),
      }
    }
    parseCache.set(raw, result)
    return result
  }

  // Coverage is cached per (pantry item, ingredient name): every line with the
  // same ingredient name (any quantity, unit or note) shares one list of coverers.
  const itemIds = new Map<string, number>()
  const coverersByItem: Array<readonly number[]> = []

  function coverersOf(base: ParsedLine): readonly number[] {
    const item = base.parsed.item
    const known = itemIds.get(item)
    if (known !== undefined) return coverersByItem[known]
    // A pantry item can only cover a line when they share a word of the storage key
    // (equal keys, "ground cumin" vs "cumin", "fresh parsley" vs "parsley" and the
    // match-key rule all do), so only those items are asked.
    const candidates = new Set<number>()
    for (const w of base.storageWords) {
      const list = byWord.get(w)
      if (list) for (const i of list) candidates.add(i)
    }
    // The rule of `pantryCoversIngredient`, on the keys that the parsed line and the pantry item already have.
    const line: IngredientKeys = { storage: base.storageWords.join(' '), match: base.key }
    const found: number[] = []
    for (const i of candidates) if (keysCover(entries[i].keys, line)) found.push(i)
    // Entries are already in canonical order, so index order is expiry, storage key, name.
    found.sort((a, b) => a - b)
    itemIds.set(item, coverersByItem.length)
    coverersByItem.push(found.length === 0 ? NO_COVERERS : found)
    return found.length === 0 ? NO_COVERERS : found
  }

  const lineCache = new Map<string, AnalyzedLine | null>()

  function analyzeLine(raw: string): AnalyzedLine | null {
    const cached = lineCache.get(raw)
    if (cached !== undefined) return cached
    const base = parseLine(raw)
    const result: AnalyzedLine | null = base ? Object.assign({}, base, { coverers: base.unparseable || base.header ? NO_COVERERS : coverersOf(base), source: base }) : null
    lineCache.set(raw, result)
    return result
  }

  const recipeCache = new Map<PlannerRecipe, AnalyzedRecipe>()

  function analyzeRecipe(recipe: PlannerRecipe): AnalyzedRecipe {
    const cached = recipeCache.get(recipe)
    if (cached) return cached
    const lines: AnalyzedLine[] = []
    const headings: AnalyzedLine[] = []
    const unparseable: string[] = []
    const rawLines = Array.isArray(recipe.ingredients) ? recipe.ingredients : []
    for (const raw of rawLines) {
      if (typeof raw !== 'string') continue
      const a = analyzeLine(raw)
      if (!a) continue
      if (a.header) {
        headings.push(a)
        continue
      }
      lines.push(a)
      if (a.unparseable) unparseable.push(raw)
    }
    let mainKey = ''
    let firstKey = ''
    for (const l of lines) {
      if (l.unparseable || l.optional) continue
      if (firstKey === '') firstKey = l.key
      if (!NON_MAIN_INGREDIENTS.has(l.key)) {
        mainKey = l.key
        break
      }
    }
    if (mainKey === '') mainKey = firstKey
    const tags = new Set<string>()
    if (Array.isArray(recipe.tags)) {
      for (const t of recipe.tags) {
        const n = normalizeTag(t)
        if (!n) continue
        tags.add(n)
        const implied = own(TAG_IMPLICATIONS, n)
        if (implied) for (const i of implied) tags.add(i)
      }
    }
    const servings =
      typeof recipe.servings === 'number' && Number.isFinite(recipe.servings) && recipe.servings > 0 ? recipe.servings : null
    const titleKey = typeof recipe.title === 'string' ? recipe.title.toLowerCase() : ''
    const unreadText = (recipe.unreadText ?? []).flatMap((text) => analyzeLine(text) ?? [])
    const out: AnalyzedRecipe = { recipe, lines, headings, unreadText, unparseable, mainKey, tags, servings, titleKey }
    recipeCache.set(recipe, out)
    return out
  }

  /**
   * The pantry item that covers a line on `day`, or -1. Items that have not
   * expired are tried soonest-expiring first, and one not yet in `used` wins, so
   * two cartons of eggs are used up one after the other.
   */
  function usableCoverer(line: AnalyzedLine, day: number, used?: ReadonlySet<number>): number {
    let first = -1
    for (const i of line.coverers) {
      const e = entries[i].expiresDay
      if (e !== null && e < day) continue
      if (used === undefined || !used.has(i)) return i
      if (first < 0) first = i
    }
    return first
  }

  /**
   * Cheap coverage numbers for scoring one candidate on one day (no objects built).
   * `used` holds pantry items already counted for an earlier slot's expiry bonus.
   */
  function measure(
    a: AnalyzedRecipe,
    day: number,
    horizon: number,
    used: ReadonlySet<number>,
  ): { coverage: number; urgency: number } {
    let covered = 0
    let required = 0
    let urgency = 0
    let seen: number[] | null = null
    for (const l of a.lines) {
      if (l.unparseable || l.optional) continue
      required++
      const i = usableCoverer(l, day, used)
      if (i < 0) continue
      covered++
      const e = entries[i].expiresDay
      if (e === null || used.has(i)) continue
      const left = e - day
      if (left > horizon) continue
      if (seen === null) seen = []
      else if (seen.includes(i)) continue
      seen.push(i)
      urgency += 1 - left / (horizon + 1)
    }
    return { coverage: required === 0 ? 0 : covered / required, urgency }
  }

  /** Match keys of the perishable required lines the pantry does not cover on `day`. */
  function perishableMissing(a: AnalyzedRecipe, day: number): string[] {
    const out: string[] = []
    for (const l of a.lines) {
      if (l.unparseable || l.optional || !l.perishable) continue
      if (usableCoverer(l, day) < 0 && !out.includes(l.key)) out.push(l.key)
    }
    return out
  }

  /** Full coverage details of a recipe on a day, plus the pantry items that were used (parallel to `covered`). */
  function coverageAt(a: AnalyzedRecipe, day: number, used?: ReadonlySet<number>): { coverage: RecipeCoverage; usedPantry: number[] } {
    const covered: CoveredLine[] = []
    const missing: CoverageLine[] = []
    const optional: Array<CoverageLine & { covered: boolean }> = []
    const usedPantry: number[] = []
    for (const l of a.lines) {
      if (l.unparseable) continue
      const base: CoverageLine = { line: l.line, parsed: l.parsed, key: l.key }
      const i = usableCoverer(l, day, used)
      if (l.optional) {
        optional.push({ ...base, covered: i >= 0 })
        continue
      }
      if (i < 0) {
        missing.push(base)
        continue
      }
      const e = entries[i].expiresDay
      covered.push({ ...base, pantryItem: entries[i].name, expiresInDays: e === null ? null : e - day })
      usedPantry.push(i)
    }
    const required = covered.length + missing.length
    return {
      coverage: {
        recipeId: a.recipe.id,
        covered,
        missing,
        unparseable: a.unparseable.slice(),
        headings: a.headings.map((h) => h.line),
        optional,
        coverage: required === 0 ? 0 : covered.length / required,
      },
      usedPantry,
    }
  }

  function expiresDayOf(index: number): number | null {
    return entries[index].expiresDay
  }

  /** The name of a pantry item as it was given. */
  function nameOf(index: number): string {
    return entries[index].name
  }

  /**
   * Whether the recipe possibly contains an excluded term. Returns the term as
   * the caller wrote it and the text that matched, or null. A term that is not an
   * allergen group scans the raw line (alternatives, notes, parentheses), the
   * ingredient name and keys, and the title. A group term (peanut, dairy, gluten...)
   * scans the raw line and the title clause by clause, skipping the safe forms in
   * `ALLERGEN_SAFE_FORMS`.
   */
  function findExcluded(a: AnalyzedRecipe, terms: ReadonlyArray<ExclusionTerm>): { term: string; text: string } | null {
    if (terms.length === 0) return null
    const title = typeof a.recipe.title === 'string' ? a.recipe.title : ''
    const titleReadings = readings(title).map(wordsOf)
    for (const t of terms) {
      if (t.group) {
        if (showsGroup(groupClauses(title, t.group), t)) return { term: t.term, text: title }
      } else {
        if (titleReadings.some((words) => hasName(words, t.variants))) return { term: t.term, text: title }
        if (t.kindsOf !== undefined && showsMore(groupClauses(title, t.kindsOf), t)) return { term: t.term, text: title }
      }
    }
    for (const l of [...a.lines, ...a.headings, ...a.unreadText]) {
      const src = l.source
      // Long lines are not scanned word by word (the tokeniser reads 1000 characters): they count as a hit.
      if (src.line.length > MAX_SCAN_LENGTH) return { term: terms[0].term, text: `${l.line.slice(0, 40)}...` }
      for (const t of terms) {
        if (t.group) {
          if (showsGroup(clausesOfLine(src, t.group), t)) return { term: t.term, text: l.line }
        } else {
          if (src.scan === undefined) {
            src.scan = [...readings(src.line).map(wordsOf), src.keyWords, src.storageWords, src.unparseable ? [] : wordsOf(src.parsed.item)]
          }
          if (src.scan.some((words) => hasName(words, t.variants))) return { term: t.term, text: l.line }
          if (t.kindsOf !== undefined && showsMore(clausesOfLine(src, t.kindsOf), t)) return { term: t.term, text: l.line }
        }
      }
    }
    return null
  }

  return { analyzeLine, analyzeRecipe, usableCoverer, measure, coverageAt, expiresDayOf, nameOf, perishableMissing, findExcluded }
}

export type Analyzer = ReturnType<typeof createAnalyzer>
