/**
 * Ingredient name normalisation: the key used to match pantry items and to
 * merge grocery lines. Keys are for comparison, not display.
 *
 * normalizeIngredientName(name):
 *   1. diacritics removed, lowercase, apostrophes dropped, any other
 *      punctuation treated as a space, whitespace collapsed;
 *   2. each word singularised (tomatoes -> tomato, leaves -> leaf,
 *      berries -> berry), with an exceptions list (molasses, hummus...);
 *   3. synonyms mapped to one canonical name (scallion -> green onion);
 *   4. prep and size words dropped (chopped, fresh, large...), unless that
 *      would leave nothing;
 *   5. synonyms mapped again (dropping a word can expose a phrase).
 *
 * Every step is linear in the input; there are no backtracking regexes.
 */

/** Words that end in s but are not plurals: returned unchanged. */
const NOT_PLURAL = new Set([
  'molasses', 'hummus', 'asparagus', 'couscous', 'swiss', 'brussels', 'grits',
  'citrus', 'octopus', 'hibiscus', 'cactus', 'bass', 'herbes', 'jus', 'anise',
  'series', 'species', 'chess', 'watercress', 'cress', 'lemongrass', 'mars',
  'gas', 'harissa',
])

/** Irregular plurals. */
const IRREGULAR: Record<string, string> = {
  leaves: 'leaf', loaves: 'loaf', halves: 'half', knives: 'knife', calves: 'calf',
  chilies: 'chili', chillies: 'chili', chilis: 'chili',
  geese: 'goose', mice: 'mouse', teeth: 'tooth', feet: 'foot',
}

/** -ies plurals whose singular ends in -ie, not -y. */
const IE_SINGULAR = new Set([
  'cookies', 'pies', 'brownies', 'smoothies', 'veggies', 'calories', 'ties',
  'lies', 'magpies', 'prairies', 'rotinis', 'sweeties', 'zombies', 'hoagies',
  'pierogies', 'birdies', 'goalies', 'beanies',
])

/** -ches / -shes plurals whose singular keeps the final e. */
const CHE_SINGULAR = new Set(['quiches', 'brioches', 'ganaches', 'cloches', 'niches', 'pastiches'])

/** Singularise one lowercase word. Idempotent: singularizeWord(singularizeWord(w)) === singularizeWord(w). */
export function singularizeWord(word: string): string {
  const irregular = IRREGULAR[word]
  if (irregular) return irregular
  if (word.length <= 3 || NOT_PLURAL.has(word) || !word.endsWith('s')) return word
  if (/(?:ss|us|is|ous)$/.test(word)) return word
  if (word.endsWith('ies')) return IE_SINGULAR.has(word) ? word.slice(0, -1) : `${word.slice(0, -3)}y`
  if (word.endsWith('oes')) return word.slice(0, -2)
  if (CHE_SINGULAR.has(word)) return word.slice(0, -1)
  if (/(?:x|z|ch|sh|ss)es$/.test(word)) return word.slice(0, -2)
  return word.slice(0, -1)
}

/** Lowercase words: diacritics removed, apostrophes dropped, other punctuation a separator. */
export function nameWords(name: string): string[] {
  return name
    .normalize('NFKD')
    .replace(/\p{M}+/gu, '')
    .toLowerCase()
    .replace(/['’‘`]/g, '')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()
    .split(' ')
    .filter(Boolean)
}

// ---------------------------------------------------------------------------
// Synonyms

/** canonical name -> other names for it. Written naturally; normalised at load. */
const SYNONYM_GROUPS: Record<string, string[]> = {
  'green onion': ['scallion', 'spring onion', 'salad onion'],
  cilantro: ['coriander leaves', 'fresh coriander', 'coriander leaf', 'chinese parsley'],
  'bell pepper': ['capsicum', 'sweet pepper'],
  'red bell pepper': ['red capsicum'],
  'green bell pepper': ['green capsicum'],
  'yellow bell pepper': ['yellow capsicum'],
  zucchini: ['courgette'],
  eggplant: ['aubergine'],
  chickpea: ['garbanzo bean', 'garbanzo', 'chick pea'],
  'powdered sugar': ["confectioners' sugar", 'confectioner sugar', 'icing sugar'],
  'all purpose flour': ['plain flour', 'ap flour', 'all-purpose white flour', 'plain white flour'],
  'superfine sugar': ['caster sugar', 'castor sugar'],
  cornstarch: ['corn starch', 'cornflour'],
  arugula: ['rocket', 'roquette'],
  shrimp: ['prawn', 'king prawn'],
  'heavy cream': ['double cream', 'heavy whipping cream', 'whipping cream'],
  'baking soda': ['bicarbonate of soda', 'bicarb soda', 'bicarb', 'sodium bicarbonate'],
  yogurt: ['yoghurt', 'yogourt'],
  beet: ['beetroot'],
  'snow pea': ['mangetout'],
  'ground beef': ['minced beef', 'beef mince'],
  'ground pork': ['minced pork', 'pork mince'],
  garlic: ['garlic clove'],
  salt: ['kosher salt', 'sea salt', 'table salt', 'fine salt', 'flaky salt'],
  'olive oil': ['extra virgin olive oil', 'evoo', 'virgin olive oil'],
  chili: ['chilli'],
  'chili powder': ['chilli powder'],
  'brown sugar': ['light brown sugar', 'dark brown sugar'],
  'dark chocolate': ['bittersweet chocolate', 'plain chocolate'],
  'cilantro stem': ['coriander stem', 'coriander stalk'],
}

const MAX_PHRASE = 4

/** singular-form phrase -> canonical words. */
const SYNONYMS = new Map<string, string[]>()
for (const [canonical, others] of Object.entries(SYNONYM_GROUPS)) {
  const target = nameWords(canonical).map(singularizeWord)
  for (const other of others) {
    const key = nameWords(other).map(singularizeWord)
    if (key.length <= MAX_PHRASE) SYNONYMS.set(key.join(' '), target)
  }
}

/** Longest-match phrase replacement; linear in the word count. */
function applySynonyms(words: string[]): string[] {
  const out: string[] = []
  let i = 0
  while (i < words.length) {
    let matched = false
    for (let len = Math.min(MAX_PHRASE, words.length - i); len >= 1; len--) {
      const target = SYNONYMS.get(words.slice(i, i + len).join(' '))
      if (target) {
        out.push(...target)
        i += len
        matched = true
        break
      }
    }
    if (!matched) out.push(words[i++])
  }
  return out
}

// ---------------------------------------------------------------------------
// Descriptors

/**
 * Prep, state and size words that describe how an ingredient is cut or
 * sized, not what it is. Dropped from names (the parser keeps them in the
 * note). Deliberately excludes words that change what you buy: dried,
 * smoked, whole, unsalted, light, dark, sweet, brown, red...
 */
export const DESCRIPTORS = new Set([
  'chopped', 'diced', 'minced', 'sliced', 'cubed', 'grated', 'shredded',
  'crushed', 'julienned', 'halved', 'quartered', 'peeled', 'seeded', 'deseeded',
  'pitted', 'cored', 'trimmed', 'rinsed', 'drained', 'washed', 'beaten',
  'whisked', 'sifted', 'softened', 'melted', 'divided', 'packed', 'ground',
  'mashed', 'zested', 'torn', 'snipped', 'separated', 'stemmed', 'hulled',
  'fresh', 'freshly', 'large', 'small', 'medium', 'jumbo', 'extra',
  'boneless', 'skinless', 'bone', 'in', 'skin', 'on', 'finely', 'thinly',
  'roughly', 'coarsely', 'lightly', 'firmly', 'loosely', 'very', 'well',
  'cooked', 'uncooked', 'chilled', 'room', 'temperature',
  'heaping', 'heaped', 'scant', 'level', 'generous', 'rounded', 'about',
  'approximately', 'approx', 'thick', 'thin', 'optional',
])

/** Words never dropped on their own: only dropped as part of a known phrase. */
const ONLY_IN_PHRASE = new Set(['in', 'on', 'bone', 'skin', 'room', 'temperature', 'extra', 'well', 'very'])

const DESCRIPTOR_PHRASES: ReadonlyArray<readonly string[]> = [
  ['bone', 'in'], ['skin', 'on'], ['skin', 'off'], ['room', 'temperature'],
  ['at', 'room', 'temperature'], ['extra', 'large'], ['extra', 'small'],
  ['very', 'finely'], ['very', 'thinly'], ['well', 'beaten'],
]

/** "ground" stays in "ground beef": the minced meat is a different purchase. */
const GROUND_KEEPS = new Set(['beef', 'pork', 'turkey', 'chicken', 'lamb', 'veal', 'meat', 'sausage', 'bison', 'venison'])

/** "fresh" stays in "fresh coriander" so the synonym map can see it (it means cilantro). */
const FRESH_KEEPS = new Set(['coriander'])

/** Size words stay in "medium grain rice". */
const SIZE_WORDS = new Set(['large', 'small', 'medium', 'jumbo'])

/**
 * Split words into kept and dropped. Pure; preserves order. If every word
 * would be dropped, keeps them all.
 */
export function splitDescriptors(words: readonly string[]): { kept: string[]; dropped: string[] } {
  const kept: string[] = []
  const dropped: string[] = []
  let i = 0
  outer: while (i < words.length) {
    for (const phrase of DESCRIPTOR_PHRASES) {
      if (i + phrase.length <= words.length && phrase.every((p, k) => words[i + k] === p)) {
        dropped.push(...words.slice(i, i + phrase.length))
        i += phrase.length
        continue outer
      }
    }
    const w = words[i]
    const next = words[i + 1]
    const keep =
      !DESCRIPTORS.has(w) ||
      ONLY_IN_PHRASE.has(w) ||
      (w === 'ground' && next !== undefined && GROUND_KEEPS.has(singularizeWord(next))) ||
      (w === 'fresh' && next !== undefined && FRESH_KEEPS.has(next)) ||
      (SIZE_WORDS.has(w) && next === 'grain')
    if (keep) kept.push(w)
    else dropped.push(w)
    i++
  }
  if (kept.length === 0) return { kept: words.slice(), dropped: [] }
  return { kept, dropped }
}

/** Drop dangling connectives left behind when descriptors are removed ("peeled and diced onion"). */
export function trimConnectives(words: string[]): string[] {
  const connective = new Set(['and', 'or', 'of', 'plus', 'with', '&', 'a', 'an', 'the'])
  let start = 0
  let end = words.length
  while (start < end && connective.has(words[start])) start++
  while (end > start && connective.has(words[end - 1])) end--
  return start === end ? words.slice() : words.slice(start, end)
}

/**
 * The normalised key of an ingredient or pantry item name. '' when the name
 * has no letters or digits. Idempotent.
 *
 *   normalizeIngredientName('Chopped Fresh Cilantro') === 'cilantro'
 *   normalizeIngredientName('Spring onions') === 'green onion'
 *   normalizeIngredientName('Large Eggs') === 'egg'
 */
export function normalizeIngredientName(name: unknown): string {
  if (name === null || name === undefined) return ''
  const words = nameWords(String(name)).map(singularizeWord)
  if (words.length === 0) return ''
  const stripped = trimConnectives(splitDescriptors(applySynonyms(words)).kept)
  return applySynonyms(stripped).join(' ')
}
