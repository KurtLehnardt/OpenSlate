/**
 * What a family means with an entry in its foods to leave out. The entry is free text: "nuts", "peanut
 * allergy", "raw eggs", "1. peanuts 2. eggs". The words as they were typed are always looked for, and an
 * entry that names an allergen group asks for the whole group too.
 *
 * An entry counts as understood only when the planner really leaves out what its words name. Everything
 * else is returned in `unknown`, and the family is told that such an entry does nearly nothing. So a new
 * rule here must add the food to `terms`, and never only take a warning away. A warning too many costs a
 * second look at the settings. A warning too few plans a food the family believes is left out.
 */
import { animalWords } from '../recipe-import/diet'
import { ALLERGEN_ALIASES, ALLERGEN_SAFE_FORMS, allergenGroup } from './analyze'
import { DISHES, FOODS, MIXED_PRODUCTS, wordsIn } from './foods'
import { lazyMap, lazySet, type WordMap, type WordSet } from './lazy'
import { KINDS_OF, MORE_NAMES } from './more-names'

/** A name to look for, and the word for it in a message to the family. */
export interface FoodTerm {
  name: string
  shown: string
}

export interface FoodEntry {
  terms: FoodTerm[]
  /** The parts of the entry that the planner cannot leave out as they are meant. */
  unknown: string[]
}

const setOf = (text: string): WordSet => lazySet(() => wordsIn(text))
const each = (first: string, second: readonly string[], group: string): Array<[string, readonly string[]]> => wordsIn(first).flatMap((a) => second.map((b): [string, readonly string[]] => [`${a} ${b}`, [group]]))

/** Words around the food: "allergic to", "no", "products", "anything with". */
const AROUND = setOf(
  'allergy allergies allergic allergen allergens intolerance intolerances intolerant sensitivity sensitivities sensitive disease product products anything everything any all no not without free avoid avoids avoiding contains containing contain with food foods stuff kind kinds sort sorts type types form forms of to in the a an and severe mild serious please never only ever it that which is are has have made from like thing things',
)

/** How a food is, which a recipe does not say: "2 eggs" can be the raw eggs of a mayonnaise. Without these words the entry names the food, and the food is left out. */
const STATE = setOf('raw uncooked undercooked whole fresh freshly plain pure real natural organic regular normal ordinary large small big little medium loose')
/** The same for a food of an allergen group only. "Fried rice" and "baked beans" are dishes, and rice and beans would be too much to leave out. */
const COOKED = setOf(`
  cooked boiled hard soft runny fried scrambled poached baked roasted toasted grilled steamed melted chopped sliced crushed ground grated shelled blanched salted unsalted dried dry powdered liquid
  skim skimmed semi full fat low lowfat nonfat reduced percent pasteurized pasteurised unpasteurized unpasteurised homogenized homogenised sweetened unsweetened
`)
/** After the name of a group: what is made of it alone. */
const MADE_OF_IT = setOf('protein proteins powder solid solids lecithin trace traces dust derivative derivatives concentrate isolate ingredient ingredients')
/** In front of a food these make a kind that recipes name in the same words: "1 red onion", "1 lb ground beef". */
const VARIETY = setOf('red green yellow white black brown purple orange pink blue golden sweet sour baby wild ground minced smoked dried pickled cherry plum greek kosher sea table')
/** After a food: something made of it that recipes name in the same words, "2 cups beef broth". */
const MADE_WITH = setOf('broth stock bouillon gravy sauce soup stew juice oil flour vinegar syrup paste salad pie cake dressing jam jelly seasoning curry tea')

const groups = (names: string, ...meant: string[]): Array<[string, readonly string[]]> => names.split(',').map((name) => [wordsIn(name).join(' '), meant])
/** Other words for a group, and names that mean more than one. "Nuts" in a family's settings are peanuts too: most people do not keep them apart. */
const MEANS: WordMap<readonly string[]> = lazyMap(() => [
  ...groups('nut, mixed nut, ground nut, nuss, nüsse', 'tree nut', 'peanut'),
  ...groups('treenut, nuez, nueces, noix, noci', 'tree nut'),
  ...groups('groundnut, Erdnuss, Erdnüsse, cacahuete, cacahuate, cacahouete, maní, amendoim, arachide, arachidi', 'peanut'),
  ...groups('seed', 'seed', 'sesame'),
  ...groups('sesame seed, sésamo, ajonjolí, sesam', 'sesame'),
  ...groups('seafood', 'fish', 'shellfish'),
  ...groups('crustacean, mollusc, mollusk, marisco', 'shellfish'),
  ...groups('pescado, poisson, pesce, peixe, fisch, fish egg', 'fish'),
  ...groups('milk sugar', 'lactose'),
  ...groups("cowsmilk, casein, whey, milk fat, leche, lait, milch, leite", 'dairy'),
  ...each('cow goat sheep ewe buffalo', ['milk', 'milk protein'], 'dairy'),
  ...groups('egg white, egg yolk, huevo, oeuf, uovo, uova, ovo, ei, eier', 'egg'),
  ...each('hen chicken duck goose quail turkey', ['egg'], 'egg'),
  ...groups('celiac, coeliac, wheat flour, trigo, weizen, froment, blé, frumento', 'gluten'),
  ...groups('soja, soybean, soy bean, soya bean', 'soy'),
  // The same for foods that are no allergen group and that `KINDS_OF` knows by their kinds.
  ...groups('maize, maiz', 'corn'),
  ...groups('apio, celeri, sellerie', 'celery'),
  ...groups('cerdo, porc', 'pork'),
  ...groups('boeuf', 'beef'),
  ...groups('queso, fromage, formaggio, queijo', 'cheese'),
])

/** What a picture in an entry stands for. Any other picture is said to be unknown. */
const PICTURES: Readonly<Record<string, string>> = { '🥜': 'peanut', '🌰': 'tree nut', '🥛': 'milk', '🥚': 'egg', '🍳': 'egg', '🐟': 'fish', '🐠': 'fish', '🦐': 'shellfish', '🦀': 'shellfish', '🦞': 'shellfish', '🦑': 'shellfish', '🦪': 'shellfish', '🌾': 'gluten' }
const PICTURE = /\p{Extended_Pictographic}\ufe0f?/gu

const KNOWN_FOODS: WordSet = lazySet(() => [
  ...FOODS, ...MIXED_PRODUCTS, ...DISHES,
  ...[
    Object.values(ALLERGEN_ALIASES), Object.values(MORE_NAMES).map((m) => m.names), Object.values(KINDS_OF).map((m) => m.names), Object.values(ALLERGEN_SAFE_FORMS).map((m) => m.phrases),
    [[...animalWords('vegan')], ['blue cheese', 'swiss cheese', 'string cheese', 'jack cheese', 'grilled cheese', 'whole grain', 'whole wheat', 'whole wheat flour', 'whole wheat bread', 'whole wheat pasta']],
  ].flat(2).map((n) => wordsIn(n).join(' ')),
])
/** Kinds of food. A recipe names the food and not its kind, so such an entry finds nearly nothing. */
const KINDS: ReadonlySet<string> = new Set(['meat', 'deli meat', 'lunch meat', 'seafood', 'poultry', 'dairy', 'grain', 'berry', 'nut butter', 'seed butter'])
/** Names that are nearly always a kind when there is a word in front of them: "hard cheese", "white pasta". */
const WIDE = setOf('cheese pasta')
/** Two group names that are one product, and not a list of two allergies. */
const ONE_PRODUCT = new Set(['nut milk', 'peanut milk', 'sesame milk'])

/** Words that end the food and begin an exception: "all nuts except almonds". */
const EXCEPT = /\b(?:except|excepting|excluding|but not|other than|apart from|not)\b/i
/** The same in a list that begins with "no" or "not": there "not eggs" is one more food of the list. */
const EXCEPT_IN_NO_LIST = /\b(?:except|excepting|excluding|but not|other than|apart from)\b/i
const NO_LIST = /^\W*(?:no|not)\b/i
/** "Not only peanuts" and "not even sesame" stress what is left out. They begin no exception. */
const STRESS = /\bnot\s+(?:only|just|merely|even)\b/gi
/** "Not even traces" adds no food to the ones before it. */
const TRACES = setOf('trace traces')

const NONE: ReadonlySet<string> = new Set()
/** Own property lookup: "constructor" is a word too. */
const own = <T>(obj: Readonly<Record<string, T>>, key: string): T | undefined => (Object.prototype.hasOwnProperty.call(obj, key) ? obj[key] : undefined)

const foodWords = (text: string): string[] => wordsIn(text).filter((w) => !AROUND.has(w) && !/^\d+$/.test(w))
const cut = (text: string, at: RegExp): string[] => text.split(at).filter((p) => foodWords(p).length > 0)
const without = (words: readonly string[], ...sets: ReadonlyArray<WordSet>): string[] => words.filter((w) => !sets.some((s) => s.has(w)))
const isFood = (name: string): boolean => KNOWN_FOODS.has(name) && !KINDS.has(name)

/** The groups that these words name and nothing else, or undefined. */
function groupsOf(words: readonly string[]): readonly string[] | undefined {
  // "Shell fish" and "pea nuts" are one word that was typed as two.
  // "Goat's milk" is goat milk.
  for (const name of [words.join(' '), words.join(''), words.map((w) => w.replace(/'s$/, '')).join(' ')]) {
    const meant = MEANS.get(name) ?? (allergenGroup(name) === undefined ? undefined : [name])
    if (meant !== undefined) return meant
  }
  // "Glutenfree" was typed into the wrong field, and it is clear what it asks for.
  return words.length === 1 && words[0].length > 6 && words[0].endsWith('free') ? groupsOf([words[0].slice(0, -4)]) : undefined
}

/** Foods whose name alone is an allergen, but for wheat and milk: too many dishes are named after bread and cheese. */
const ALLERGEN_FOODS: WordSet = lazySet(() => ['peanut', 'tree nut', 'sesame', 'egg', 'fish', 'shellfish', 'soy'].flatMap((g) => [...ALLERGEN_ALIASES[g], ...MORE_NAMES[g].names]).map((n) => wordsIn(n).join(' ')))

/** The groups or the food that these words name, or null. */
function named(words: readonly string[]): string[] | null {
  if (words.length === 0) return null
  const name = words.join(' ')
  const whole = groupsOf(words)
  if (whole !== undefined) return [...whole]
  // First without the state: "whole milk" is a food of its own in the lists, and a recipe says "1 cup milk".
  // But "whole wheat" is a kind of flour, and who leaves it out may eat white bread.
  const state = name.startsWith('whole wheat') ? NONE : STATE
  const bare = without(words, state)
  const barest = without(words, state, COOKED)
  const meant = groupsOf(bare) ?? groupsOf(barest)
  if (meant !== undefined) return [...meant]
  if (isFood(name)) return [name]
  const madeOf = groupsOf(without(barest, MADE_OF_IT))
  if (madeOf !== undefined) return [...madeOf]
  // "Butter milk", "cat fish". But a white fish is cod or tilapia, and not only the whitefish.
  if (isFood(words.join('')) && !(VARIETY.has(words[0]) && groupsOf(words.slice(-1)) !== undefined)) return [words.join('')]
  if (barest.length < words.length && ALLERGEN_FOODS.has(barest.join(' '))) return [barest.join(' ')]
  if (bare.length < words.length) return named(bare)
  // "Wild salmon" and "baby shrimp": the recipe says "1 lb salmon". Smoked salmon is another product, and a recipe says that it is smoked.
  const plain = without(words, VARIETY)
  if (plain.length < words.length && !words.includes('smoked') && ALLERGEN_FOODS.has(plain.join(' '))) return [plain.join(' ')]
  return kindOf(words) ?? (recipesSay(words) ? [name] : null)
}

/** "Cheddar cheese", "salmon fish" and "almond nuts" are the first word: recipes leave the second one out. */
function kindOf(words: readonly string[]): string[] | null {
  const last = words[words.length - 1]
  const first = words.slice(0, -1).join(' ')
  const kinds = last === 'fish' || last === 'shellfish' || last === 'nut' ? ALLERGEN_ALIASES[last] : (own(KINDS_OF, last)?.names ?? [])
  return isFood(first) && kinds.some((n) => wordsIn(n).join(' ') === first) ? [first] : null
}

/** True for a food with words that recipes use for it too, so that looking for the entry as it was typed finds it. */
function recipesSay(words: readonly string[]): boolean {
  const last = words[words.length - 1]
  for (let i = 1; i < words.length; i++) {
    const [before, food] = [words.slice(0, i), words.slice(i).join(' ')]
    if (before.every((w) => VARIETY.has(w)) && isFood(food) && groupsOf([food]) === undefined && !WIDE.has(food)) return true
    if (i === words.length - 1 && MADE_WITH.has(last) && isFood(before.join(' ')) && !before.some((w) => groupsOf([w]) !== undefined)) return true
  }
  return false
}

/** The groups of a list without commas ("milk eggs peanuts"), or null when a word of it is anything else. */
function listOf(words: readonly string[]): string[] | null {
  if (ONE_PRODUCT.has(words.join(' '))) return null
  const out: string[] = []
  for (let i = 0; i < words.length; ) {
    let n = Math.min(3, words.length - i)
    while (n > 0 && groupsOf(words.slice(i, i + n)) === undefined) n--
    if (n === 0) return null
    out.push(...(groupsOf(words.slice(i, i + n)) ?? []))
    i += n
  }
  return out
}

/** The names one part of an entry asks for, or null when it cannot be left out as it is meant. */
function meaning(part: string): FoodTerm[] | null {
  const words = foodWords(part)
  const name = words.join(' ')
  // "Mac and cheese" is one food, and so is "sea food".
  const typed = wordsIn(part)
  if (typed.includes('and') && isFood(typed.join(' '))) return [{ name: part, shown: part.trim() }]
  if (typed.length > words.length && groupsOf(typed) !== undefined) return groupsOf(typed)?.map((n) => ({ name: n, shown: n })) ?? null
  const both = cut(part, /[&+]|\band\b|\bplus\b/i)
  if (both.length < 2) return (named(words) ?? listOf(without(words, STATE)))?.map((n) => ({ name: n, shown: shownAs(words, n) })) ?? null
  // "Eggs and milk" is a list, but "fish and chips" is a dish, and leaving out all fish would be wrong. So all parts must be allergens.
  const terms = both.flatMap((p) => meaning(p) ?? [{ name: '', shown: name }])
  return terms.every((t) => allergenGroup(t.name) !== undefined || t.name === 'seed' || ALLERGEN_FOODS.has(t.name)) ? terms : null
}

/** The family's own word for a group ("nut"), when the group is all that these words name. */
const shownAs = (words: readonly string[], found: string): string => (MEANS.has(words.join(' ')) ? words.join(' ') : found)

/** The entry in parts: at commas and "or", at the numbers and signs of a list, and before an exception. */
function partsOf(entry: string): string[] {
  const text = entry.replace(PICTURE, (p) => `, ${PICTURES[p.replace('\ufe0f', '')] ?? p} ,`).replace(STRESS, ' ')
  const out: string[] = []
  for (const part of cut(text, /[,;:/|()[\]\n•·*–—]|\s-+\s|\.(?=\s|$)|\bor\b/i)) {
    const except = NO_LIST.test(out[0] ?? part) ? EXCEPT_IN_NO_LIST : EXCEPT
    const [before] = part.split(except)
    // "Not milk" is what the family leaves out, and so are both in "not milk, not eggs". "Nuts, not coconut" and "nuts not coconut" name an exception.
    if (foodWords(before).length > 0) out.push(before)
    else if (out.length === 0 || !except.test(part)) out.push(part)
  }
  // "Eggs (raw)": the second part says nothing that is not said without it.
  const foods = out.filter((p) => without(foodWords(p), STATE, TRACES).length > 0)
  return foods.length > 0 ? foods : out
}

/** Pictures that stand for no food the app knows. */
const strangePictures = (entry: string): string[] => (entry.match(PICTURE) ?? []).filter((p) => !Object.prototype.hasOwnProperty.call(PICTURES, p.replace('\ufe0f', '')))

/** What to tell a family about an entry that is `unknown`. */
export const unknownFoodText = (name: string): string => `"${name}" is not a food this app knows. Only recipes with exactly this name are left out.`

export function readFoodEntry(entry: string): FoodEntry {
  const shown = entry.trim()
  const all = wordsIn(entry).length
  const terms: FoodTerm[] = [{ name: entry, shown }]
  const unknown: string[] = strangePictures(entry)
  const add = (t: FoodTerm) => {
    if (!terms.some((x) => x.name === t.name)) terms.push(t)
  }
  const parts = partsOf(entry)
  for (const part of parts) {
    const found = meaning(part)
    // The family's own spelling, when the entry is nothing but the name.
    if (found !== null) found.forEach((t) => add(wordsIn(t.shown).length === all ? { ...t, shown } : t))
    else {
      unknown.push(part.trim())
      // "Eggs, raw or cooked" must not leave out every cooked rice.
      const words = foodWords(part)
      if (without(words, STATE, COOKED, VARIETY).length > 0) add({ name: words.join(' '), shown: part.trim() })
    }
  }
  // Nothing but "no food please", or signs.
  if (shown !== '' && parts.length === 0 && unknown.length === 0) unknown.push(shown)
  return { terms, unknown }
}

/** The parts of a family's foods to leave out that no list knows, for the screen where they are typed. */
export const unknownFoods = (entries: readonly string[]): string[] => [...new Set(entries.flatMap((e) => readFoodEntry(e).unknown))]
