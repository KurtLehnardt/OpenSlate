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
import { finish, type Steps } from './steps'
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
  // Found with the traps for generated recipes: kinds and brands that do not name it, and the word on foreign packages.
  'monkey nut', 'beer nut', 'skippy', 'jif', 'nutrageous', 'maafe', 'mafe', 'dan dan', 'cacahuete', 'cacahuate', 'cacahouete', 'erdnuss', 'amendoim', 'arachide',
]
const SESAME = ['tahini', 'tahina', 'benne', 'hummus', "za'atar", 'zaatar', 'halva', 'halvah', 'gomasio', 'sesame oil',
  // Found with the traps for generated recipes: kinds and brands that do not name it, and the word on foreign packages.
  'baba ganoush', 'baba ghanoush', 'baganoush', 'furikake', 'everything bagel', 'gomashio', 'togarashi', 'shichimi', 'dukkah', 'duqqa', 'benniseed', 'sesamo',
  'ajonjoli', 'tarator',
]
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
  // Found with the traps for generated recipes: kinds and brands that do not name it, and the word on foreign packages.
  'half half', 'half n half', 'latte', 'cappuccino', 'quesadilla', 'quesillo', 'ayran', 'kashk', 'bocconcini', 'stracciatella', 'saganaki', 'kasseri',
  'limburger', 'reggiano', 'babybel', 'tres leches', 'creme brulee', 'creme anglaise', 'creme caramel', 'toffee', 'nutella', 'mac and cheese',
  'leche', 'lait', 'milch', 'leite', 'mantequilla', 'manteiga', 'formaggio', 'queijo', 'kase', 'kaese', 'sahne', 'yaourt',
  'joghurt',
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
  // Found with the traps for generated recipes: kinds and brands that do not name it, and the word on foreign packages.
  'fregola', 'breadstick', 'bruschetta', 'crostini', 'crostino', 'panade', 'schnitzel', 'katsu', 'fillo', 'wholemeal', 'wholewheat', 'trigo', 'weizen', 'mehl', 'harina',
  'farine', 'brot', 'gerste', 'cebada', 'orge', 'roggen', 'centeno', 'seigle', 'froment', 'dinkel',
]
const EGG = ['mayonnaise', 'mayo', 'aioli', 'meringue', 'hollandaise', 'custard', 'eggnog', 'souffle', 'quiche', 'frittata', 'omelet', 'omelette',
  'brioche', 'challah', 'ladyfinger', 'savoiardi', 'bearnaise', 'béarnaise', 'carbonara', 'caesar dressing', 'pavlova', 'tiramisu', 'macaron', 'macaroon',
  // Found with the traps for generated recipes: kinds and brands that do not name it, and the word on foreign packages.
  'yolk', 'albumen', 'albumin', 'remoulade', 'tartar sauce', 'tartare sauce', 'thousand island', 'miracle whip', 'zabaglione', 'sabayon', 'advocaat', 'creme brulee',
  'creme anglaise', 'creme caramel', 'flan', 'clafoutis', 'shakshuka', 'tamagoyaki', 'tamago', 'huevo', 'oeuf', 'uovo', 'uova', 'eier',
]
const SHELLFISH = [
  // Neither a crustacean nor a mollusc, but sold and cooked as one of them.
  'sea urchin', 'sea cucumber',
  'snail', 'escargot', 'periwinkle', 'crawdad', 'barnacle', 'scungilli',
  'shrimp', 'prawn', 'crab', 'lobster', 'scallop', 'crayfish', 'langoustine', 'scampi', 'crawfish', 'mussel', 'clam', 'oyster', 'squid',
  'calamari', 'octopus', 'abalone', 'cockle', 'krill', 'seafood',
  // Found with the traps for generated recipes: kinds and brands that do not name it, and the word on foreign packages.
  'cuttlefish', 'conch', 'whelk', 'geoduck', 'langostino', 'langostine', 'langouste', 'xo sauce', 'belacan', 'bagoong', 'crabmeat', 'crabstick', 'cioppino',
  'bouillabaisse', 'gamba', 'camaron', 'crevette', 'garnele', 'gambero', 'homard', 'langosta', 'moule', 'mejillon', 'muschel', 'almeja', 'vongole',
]
const TREE_NUT = [
  'nut', 'almond', 'cashew', 'walnut', 'pecan', 'pistachio', 'hazelnut', 'macadamia', 'brazil nut', 'pine nut', 'chestnut', 'praline', 'marzipan',
  'nutella', 'frangipane', 'pesto', 'baklava', 'nougat', 'amaretto', 'filbert', 'gianduja',
  'amaretti', 'macaron', 'macaroon', 'romesco', 'dukkah', 'orgeat', 'pinoli', 'pignoli', 'pinon', 'mole', 'torrone', 'linzer', 'frangelico', 'nocino',
  'marcona', 'gianduia', 'trail mix',
  'muhammara', 'nogada', 'waldorf', 'picada', 'financier', 'amandine', 'almondine', 'turron', 'turrón', 'duqqa', 'tarator', 'snickers', 'nutter butter',
  'mandelbrot', 'florentine', 'korma', 'rocky road', 'toblerone', 'ferrero rocher', 'bakewell', 'mazapan', 'stollen', 'kinder bueno',
  // Found with the traps for generated recipes: kinds and brands that do not name it, and the word on foreign packages.
  'candlenut', 'kukui', 'hickory', 'pignolia', 'pinyon', 'marron', 'almondmilk', 'noix', 'nuez', 'nueces', 'nuss', 'nusse', 'walnuss', 'haselnuss', 'mandel', 'mandeln',
  'almendra', 'amande', 'mandorla', 'avellana', 'noisette', 'nocciola', 'anacardo', 'cajou', 'pistacho', 'pistache', 'pistacchio', 'marzapane',
]
const FISH = [
  'salmon', 'tuna', 'cod', 'anchovy', 'sardine', 'tilapia', 'halibut', 'trout', 'mackerel', 'haddock', 'fish sauce', 'worcestershire',
  'swordfish', 'pollock', 'snapper', 'catfish', 'herring', 'bass', 'perch', 'eel', 'caviar', 'roe', 'surimi', 'seafood', 'bonito', 'dashi',
  // Found with the traps for generated recipes: kinds and brands that do not name it, and the word on foreign packages.
  'sole', 'flounder', 'mahi mahi', 'grouper', 'monkfish', 'whitefish', 'whiting', 'branzino', 'barramundi', 'walleye', 'turbot', 'plaice', 'sprat', 'kipper', 'lox',
  'gravlax', 'hake', 'pollack', 'rockfish', 'tilefish', 'sturgeon', 'smelt', 'unagi', 'hamachi', 'ikura', 'tobiko', 'masago', 'bottarga', 'katsuobushi', 'garum',
  'colatura', 'nam pla', 'nuoc mam', 'patis', 'bouillabaisse', 'caesar dressing', 'bacalao', 'bacalhau', 'baccala', 'poisson', 'pescado', 'pesce', 'fisch', 'lachs',
  'pike', 'skate wing', 'arctic char', 'orange roughy', 'swai', 'basa', 'wahoo', 'escolar', 'lutefisk', 'taramasalata', 'john dory', 'rollmop', 'whitebait', 'bluefin', 'sashimi',
  'bagna cauda', 'nuoc cham', 'saumon', 'thon', 'atun', 'tonno', 'merluza', 'anchoa', 'anchois', 'acciuga',
]
const SOY = ['soy sauce', 'tofu', 'edamame', 'miso', 'tempeh', 'tamari', 'soybean', 'soya', 'shoyu', 'teriyaki', 'hoisin', 'natto', 'bean curd', 'yuba', 'okara',
  // Found with the traps for generated recipes: kinds and brands that do not name it, and the word on foreign packages.
  'soymilk', 'gochujang', 'doenjang', 'doubanjiang', 'ponzu', 'black bean sauce', 'kecap manis', 'koji', 'inari', 'aburaage', 'atsuage', 'yakisoba', 'bulgogi',
  'sukiyaki', 'tonkatsu', 'textured vegetable protein', 'tvp', 'liquid amino', 'soja',
]

/**
 * What an excluded term also means. The tables are explicit, and nothing is
 * expanded anywhere else. An excluded term (compared singular, lowercase) also
 * excludes every entry listed for it. Use the group names as the excluded terms
 * for common allergens: peanut, sesame, dairy, gluten, egg, shellfish, tree nut,
 * fish and soy. `milk` is another name for `dairy`, `wheat` for `gluten`, and
 * `nut`, `nuts`, `tree nut` and `tree nuts` for `tree nut`.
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
})

/** The group a term belongs to (milk is dairy, wheat is gluten, nut is tree nut), or undefined when the term is not an allergen group. */
const GROUP_OF: Readonly<Record<string, string>> = Object.freeze({
  peanut: 'peanut', sesame: 'sesame', dairy: 'dairy', milk: 'dairy', gluten: 'gluten', wheat: 'gluten', egg: 'egg',
  shellfish: 'shellfish', 'tree nut': 'tree nut', nut: 'tree nut', fish: 'fish', soy: 'soy', soya: 'soy',
})

/**
 * Names the ingredient module keeps apart (coriander the spice and cilantro
 * the herb) but a person excluding one means both. Applied in both directions.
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
  dairy: {
    free: ['dairy', 'milk'],
    phrases: [
      ...product(['vegan', 'coconut', 'oat', 'almond', 'soy', 'soya', 'rice', 'cashew', 'hemp', 'pea', 'hazelnut', 'macadamia', 'flax'], ['milk', 'cream', 'yogurt', 'yoghurt', 'cheese', 'butter']),
      ...product(['peanut', 'nut', 'cocoa', 'shea', 'apple', 'sunflower', 'seed', 'sesame'], ['butter']),
      'cream of tartar', 'cream of coconut', 'butter bean', 'butter lettuce', 'swiss chard',
    ],
  },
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

/** The word sequences that stand for an excluded term: the term, its synonyms and aliases, and the keys the ingredient module gives them. */
export function exclusionVariants(term: string): string[][] {
  return finish(exclusionVariantSteps(term))
}

/** `exclusionVariants`, with a stop after every few names: "gluten" has about 200, which is too much work for one frame on an old iPad. */
function* exclusionVariantSteps(term: string): Steps<string[][]> {
  const out = new Map<string, string[]>()
  const add = (text: string) => {
    for (const w of [wordsOf(text), ingredientStorageKey(text).split(' ').filter(Boolean), normalizeIngredientName(text).split(' ').filter(Boolean)]) {
      if (w.length > 0) out.set(w.join(' '), w)
    }
  }
  for (const text of readings(term)) {
    const base = wordsOf(text).join(' ')
    if (base === '') continue
    add(text)
    for (const group of [ALLERGEN_ALIASES, EXCLUSION_SYNONYMS]) {
      const extra = own(group, base)
      if (!extra) continue
      for (let i = 0; i < extra.length; i++) {
        add(extra[i])
        if (i % 8 === 7) yield
      }
    }
  }
  return [...out.values()]
}

// Compiled safe forms: word sequences and "free" words per group.
const SAFE_COMPILED = new Map<string, { free: ReadonlySet<string>; phrases: string[][] }>()
for (const [group, forms] of Object.entries(ALLERGEN_SAFE_FORMS)) {
  SAFE_COMPILED.set(group, { free: new Set(forms.free), phrases: forms.phrases.map(wordsOf).filter((w) => w.length > 0) })
}

const FREE_STOP_WORDS = new Set(['and', 'or', 'plus', 'with', 'but', 'instead'])

/**
 * The text as clauses of words: split at commas, semicolons, brackets, slashes and "or", so each alternative is read on its own.
 * `viaOr` is true for a clause that follows "or" or a slash: it is an ALTERNATIVE, not a description of the clause before it.
 */
function clausesOf(text: string): Array<{ words: string[]; viaOr: boolean }> {
  const out: Array<{ words: string[]; viaOr: boolean }> = []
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

/** Clauses with the safe forms of a group blanked out (blank words match nothing), for every reading of the text. */
function safeClauses(text: string, group: string): string[][] {
  return readings(text).flatMap((t) => maskedClauses(t, group))
}

function maskedClauses(text: string, group: string): string[][] {
  const forms = SAFE_COMPILED.get(group)
  const clauses = clausesOf(text)
  if (!forms) return clauses.map((c) => c.words)
  const freeOnly: boolean[] = []
  const masked = clauses.map(({ words }) => {
    const w = words.slice()
    for (const phrase of forms.phrases) {
      for (let i = 0; i + phrase.length <= w.length; i++) {
        let ok = true
        for (let j = 0; j < phrase.length; j++) {
          if (w[i + j] !== phrase[j]) {
            ok = false
            break
          }
        }
        if (ok) for (let j = 0; j < phrase.length; j++) w[i + j] = ''
      }
    }
    let only = false
    for (let k = 1; k < w.length; k++) {
      if (w[k] !== 'free' || !forms.free.has(w[k - 1])) continue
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
  /** The same, per allergen group, with the group's safe forms blanked out. */
  groupScan?: Map<string, string[][]>
}

/** An excluded term ready to scan for. `group` is set when the term names an allergen group. */
export interface ExclusionTerm {
  term: string
  variants: string[][]
  group?: string
}

/** Build the scan form of an excluded term. Null when the term has no words. */
export function exclusionTerm(term: string): ExclusionTerm | null {
  return withVariants(term, exclusionVariants(term))
}

/** `exclusionTerm` in small pieces. */
export function* exclusionTermSteps(term: string): Steps<ExclusionTerm | null> {
  return withVariants(term, yield* exclusionVariantSteps(term))
}

function withVariants(term: string, variants: string[][]): ExclusionTerm | null {
  if (variants.length === 0) return null
  const group = allergenGroup(term)
  return group === undefined ? { term, variants } : { term, variants, group }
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
    const out: AnalyzedRecipe = { recipe, lines, headings, unparseable, mainKey, tags, servings, titleKey }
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
        for (const clause of safeClauses(title, t.group)) for (const v of t.variants) if (containsWords(clause, v)) return { term: t.term, text: title }
      } else {
        for (const v of t.variants) for (const words of titleReadings) if (containsWords(words, v)) return { term: t.term, text: title }
      }
    }
    for (const l of [...a.lines, ...a.headings]) {
      const src = l.source
      // Long lines are not scanned word by word (the tokeniser reads 1000 characters): they count as a hit.
      if (src.line.length > MAX_SCAN_LENGTH) return { term: terms[0].term, text: `${l.line.slice(0, 40)}...` }
      for (const t of terms) {
        if (t.group) {
          if (src.groupScan === undefined) src.groupScan = new Map()
          let clauses = src.groupScan.get(t.group)
          if (clauses === undefined) {
            clauses = safeClauses(src.line, t.group)
            src.groupScan.set(t.group, clauses)
          }
          for (const clause of clauses) for (const v of t.variants) if (containsWords(clause, v)) return { term: t.term, text: l.line }
        } else {
          if (src.scan === undefined) {
            src.scan = [...readings(src.line).map(wordsOf), src.keyWords, src.storageWords, src.unparseable ? [] : wordsOf(src.parsed.item)]
          }
          for (const v of t.variants) for (const rep of src.scan) if (containsWords(rep, v)) return { term: t.term, text: l.line }
        }
      }
    }
    return null
  }

  return { analyzeLine, analyzeRecipe, usableCoverer, measure, coverageAt, expiresDayOf, nameOf, perishableMissing, findExcluded }
}

export type Analyzer = ReturnType<typeof createAnalyzer>

/** True when `needle` appears in `hay` as a run of whole words. */
export function containsWords(hay: readonly string[], needle: readonly string[]): boolean {
  if (needle.length === 0 || needle.length > hay.length) return false
  for (let i = 0; i + needle.length <= hay.length; i++) {
    let ok = true
    for (let j = 0; j < needle.length; j++) {
      if (hay[i + j] !== needle[j]) {
        ok = false
        break
      }
    }
    if (ok) return true
  }
  return false
}
