/**
 * "Milk, eggs and bread" as three items. The rule for "and":
 *
 * 1. A comma, a semicolon and a line break separate two items. A comma between two digits does not ("1,5 l").
 * 2. "and" separates two items, except where it belongs to one:
 *    - in a name of the list below, also with words around it ("Kraft macaroni and cheese");
 *    - after words that only describe what follows: "red and green peppers", "small and large eggs";
 *    - in an amount: "one and a half pounds", "a pound and a half of beef", "one hundred and fifty grams";
 *    - in what a product is free of: "peanut and tree nut free granola". Split, it would put peanut on the list. Here a comma
 *      does not separate either: "nut, dairy and gluten free bread".
 * 3. "&" never separates: it is written in names, and somebody who lists things says "and".
 *
 * Nobody can be sure whether "macaroni and cheese" was one thing or two, and the names sound the same both ways. So the
 * answer says how many things were added (./sentences.ts). The list holds only names that are hardly ever two things to buy:
 * "salt and pepper" and "peanut butter and jelly" are two.
 */

const NAMES_WITH_AND = [
  'macaroni and cheese', 'mac and cheese', 'half and half', 'salt and vinegar', 'sour cream and onion', 'cookies and cream',
  'pork and beans', 'franks and beans', 'sweet and sour', 'hot and sour', 'sweet and salty', 'bread and butter pickles',
  'oil and vinegar dressing', 'garlic and herb', 'fruit and nut', 'chicken and rice soup', 'ham and cheese sandwich',
  'ham and cheese sandwiches', 'salt and pepper shaker', 'salt and pepper shakers', 'salt and pepper chips',
  "ben and jerry's", 'ben and jerrys', "m and m's", 'm and ms', 'arm and hammer', 'head and shoulders',
  'johnson and johnson', 'bath and body',
].map((name) => name.split(' '))

const DESCRIBES = new Set(
  ('red green yellow white black brown blue purple pink small medium large big hot cold mild spicy sweet salty dark light fresh ' +
    'frozen canned dried ripe raw smoked').split(' ')
)
const NUMBERS = new Set(
  ('one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen ' +
    'twenty thirty forty fifty sixty seventy eighty ninety hundred thousand dozen').split(' ')
)
const FRACTIONS = new Set(['half', 'quarter', 'third', 'quarters', 'thirds'])

/** What a product can be free of. The first are not bought by this name ("peanut", but "peanuts"), so other words may stand before them. */
const ONLY_FREE_OF = new Set(
  'peanut nut almond cashew hazelnut walnut pecan pistachio egg dairy gluten lactose soy soya soybean sodium caffeine allergen'.split(' ')
)
/**
 * These are hardly ever bought by this name alone. They count only when they stand alone: "ground wheat and gluten free bread"
 * is two things. What is mostly bought by itself is not here, so "milk and gluten free bread" is two things too.
 */
const ALSO_FREE_OF = new Set('fat wheat grain oat sesame shellfish alcohol'.split(' '))

const isNumber = (word: string | undefined): boolean => word !== undefined && (/^\d+$/.test(word) || NUMBERS.has(word))
const isFraction = (word: string | undefined): boolean => word !== undefined && (/^(?:\d\/\d+|[¼-¾⅐-⅞])$/.test(word) || FRACTIONS.has(word))
/** For comparing only: small letters, a plain apostrophe, no marks at the end. */
const plain = (word: string): string => word.toLowerCase().replace(/[\u2018\u2019]/g, "'").replace(/[.,!?:]+$/, '')
const wordsOf = (text: string): string[] => text.split(/\s+/).filter(Boolean)
const isArticle = (word: string): boolean => /^(?:an?|some)$/.test(word)
/** "red", and also "sugar-free" and "boneless". */
const describes = (word: string): boolean => DESCRIBES.has(word) || /.(?:-free|less)$/.test(word)

/** "one and a half pounds", "a pound and a half of beef", "one hundred and fifty grams". `at` is the "and". */
function inAmount(words: readonly string[], at: number): boolean {
  const before = words[at - 1]
  const [next, second, third] = words.slice(at + 1)
  const article = next === 'a' || next === 'an'
  if (isNumber(before) && (isFraction(next) || ((article || isNumber(next)) && isFraction(second)))) return true
  // "milk and a half gallon of cream" is not one: there the half belongs to what follows.
  if (article && isFraction(second) && (third === undefined || third === 'of')) return true
  return (before === 'hundred' || before === 'thousand') && isNumber(next)
}

/** The words begin with something that is free of what they name: "dairy free cookies", "tree nut free granola". "free range eggs" does not. */
function saysFreeOf(words: readonly string[]): boolean {
  const end = words.indexOf('and')
  const near = words.slice(0, end < 0 ? 4 : Math.min(end, 4))
  return near.some((w, i) => /.-free$/.test(w) || (i > 0 && (w === 'free' || w === 'less') && near[i + 1] !== 'range'))
}

/** The words, the beginning of an item, name only what something can be free of. */
function namesFreeOf(words: readonly string[]): boolean {
  const said = words.filter((w) => !isArticle(w) && w !== 'and')
  return ONLY_FREE_OF.has(said[said.length - 1]) || (said.length === 1 && ALSO_FREE_OF.has(said[0]))
}

/** The places of an "and" that is part of a name of the list. */
function andsInNames(words: readonly string[]): Set<number> {
  const found = new Set<number>()
  for (let at = 0; at < words.length; at++) {
    const name = NAMES_WITH_AND.find((n) => n.every((word, i) => words[at + i] === word))
    if (!name) continue
    name.forEach((word, i) => word === 'and' && found.add(at + i))
    // Its last word does not begin another name: "half and half and half a pound of butter".
    at += name.length - 1
  }
  return found
}

function splitAtAnd(part: string): string[] {
  const said = wordsOf(part)
  const words = said.map(plain)
  const inNames = andsInNames(words)
  const items: string[] = []
  /** Where the present item begins. */
  let from = 0
  words.forEach((word, at) => {
    if (word !== 'and' || inNames.has(at)) return
    const before = words.slice(from, at)
    const next = words[at + 1]
    if (before.length > 0 && next !== undefined) {
      const described = before.some(describes) && before.every((w) => describes(w) || isNumber(w) || isArticle(w) || w === 'and')
      if (described || inAmount(words, at) || (namesFreeOf(before) && saysFreeOf(words.slice(at + 1)))) return
    }
    items.push(said.slice(from, at).join(' '))
    from = at + 1
  })
  return [...items, said.slice(from).join(' ')]
}

/** Puts "nut, dairy and gluten free bread" together again. */
function joinFreeOf(parts: readonly string[]): string[] {
  const out: string[] = []
  for (const part of [...parts].reverse()) {
    const words = wordsOf(part).map(plain)
    const next = out[0] === undefined ? [] : wordsOf(out[0]).map(plain)
    // What follows is "and gluten free ...", or it names one more and goes on like that.
    const and = next.indexOf('and')
    const goesOn = and >= 0 && (and === 0 || namesFreeOf(next.slice(0, and))) && saysFreeOf(next.slice(and + 1))
    if (goesOn && !words.includes('and') && ONLY_FREE_OF.has(words[words.length - 1])) out[0] = `${part.trim()}, ${out[0].trim()}`
    else out.unshift(part)
  }
  return out
}

/**
 * Without marks around it, and with a capital, as the keyboard gives one to a typed item. "iPhone" keeps its own, and
 * ".5 lb" its point: without it, it would be ten times as much.
 */
function asItem(text: string): string {
  const item = text.replace(/^(?:[\s,;:!?]|\.(?!\d)|&(?=\s|$))+/, '').replace(/(?:[\s.,;:!?]|\s&)+$/, '')
  return /^\p{Ll}[^\s\p{Lu}]*(?:\s|$)/u.test(item) ? item.charAt(0).toUpperCase() + item.slice(1) : item
}

/** Something to buy has more than punctuation. */
const says = (item: string): boolean => /[^\p{P}\p{Z}\p{Cf}]/u.test(item)

/** The items in the order they were said. An item that was said twice is there twice, as it would be when typed. */
export const splitItems = (text: string): string[] =>
  joinFreeOf(text.replace(/(^|[\s,])please[\s.,;:!?]*$/i, '$1').split(/[;\n\r]|,(?!\d)|(?<!\d),/))
    .flatMap(splitAtAnd)
    .map(asItem)
    .filter(says)
