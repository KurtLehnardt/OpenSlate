/**
 * "Milk, eggs and bread" as three items. The rule for "and":
 *
 * 1. A comma, a semicolon and a line break always separate two items. A comma between two digits does not ("1,5 l").
 * 2. "and" separates two items, except where it belongs to one:
 *    - in a name of the list below, also with words around it ("Kraft macaroni and cheese");
 *    - after words that only describe what follows: "red and green peppers", "small and large eggs";
 *    - in an amount: "one and a half pounds".
 * 3. "&" never separates: it is written in names, and somebody who lists things says "and".
 *
 * Nobody can hear whether "macaroni and cheese" was one thing or two, so the answer names what was added (./sentences.ts).
 * The list holds only names that are hardly ever two things to buy: "salt and pepper" and "peanut butter and jelly" are two.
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
const NUMBERS = new Set('one two three four five six seven eight nine ten eleven twelve'.split(' '))
const FRACTIONS = new Set(['half', 'quarter', 'third'])

const isNumber = (word: string | undefined): boolean => word !== undefined && (/^\d+$/.test(word) || NUMBERS.has(word))
const isFraction = (word: string | undefined): boolean => word !== undefined && (/^(?:\d\/\d+|[¼-¾⅐-⅞])$/.test(word) || FRACTIONS.has(word))
/** For comparing only: small letters, a plain apostrophe, no marks at the end. */
const plain = (word: string): string => word.toLowerCase().replace(/[\u2018\u2019]/g, "'").replace(/[.!?:]+$/, '')

/** The places of an "and" that is part of a name of the list. */
function andsInNames(words: readonly string[]): Set<number> {
  const found = new Set<number>()
  for (let at = 0; at < words.length; at++) {
    for (const name of NAMES_WITH_AND) {
      if (name.every((word, i) => words[at + i] === word)) name.forEach((word, i) => word === 'and' && found.add(at + i))
    }
  }
  return found
}

function splitAtAnd(part: string): string[] {
  const said = part.split(/\s+/).filter(Boolean)
  const words = said.map(plain)
  const inNames = andsInNames(words)
  const items: string[] = []
  /** Where the present item begins. */
  let from = 0
  words.forEach((word, at) => {
    if (word !== 'and' || inNames.has(at)) return
    const before = words.slice(from, at)
    const next = words[at + 1]
    const inAmount = isNumber(words[at - 1]) && isFraction(next === 'a' || next === 'an' ? words[at + 2] : next)
    const described = before.some((w) => DESCRIBES.has(w)) && before.every((w) => DESCRIBES.has(w) || isNumber(w) || /^(?:an?|and|some)$/.test(w))
    if (at > from && next !== undefined && (inAmount || described)) return
    items.push(said.slice(from, at).join(' '))
    from = at + 1
  })
  return [...items, said.slice(from).join(' ')]
}

/** Without marks around it, and with a capital, as the keyboard gives one to a typed item. "iPhone" keeps its own. */
function asItem(text: string): string {
  const item = text.replace(/^[\s.,;:!?]+|[\s.,;:!?]+$/g, '')
  return /^\p{Ll}[^\s\p{Lu}]*(?:\s|$)/u.test(item) ? item.charAt(0).toUpperCase() + item.slice(1) : item
}

/** Something to buy has more than punctuation. */
const says = (item: string): boolean => /[^\p{P}\p{Z}\p{Cf}]/u.test(item)

/** The items in the order they were said. An item that was said twice is there twice, as it would be when typed. */
export const splitItems = (text: string): string[] =>
  text
    .split(/[;\n\r]|,(?!\d)|(?<!\d),/)
    .flatMap(splitAtAnd)
    .map(asItem)
    .filter(says)
