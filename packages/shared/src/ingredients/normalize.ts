/**
 * Ingredient name keys. There are two, for two different jobs.
 *
 * STORAGE key: ingredientStorageKey(name)
 *   Identity of a pantry item. pantry_items has UNIQUE (household_id,
 *   name_key), so two names may share a storage key only when they are the
 *   same product. Conservative: diacritics folded, lowercase, apostrophes
 *   dropped (a possessive 's is kept as part of its word: "reese's"), other
 *   punctuation and whitespace collapsed to one space, each
 *   word singularised, and synonyms applied ONLY for true equivalents
 *   (scallion = green onion, courgette = zucchini, garbanzo = chickpea...).
 *   Every word that can change the product is kept: ground, crushed, diced,
 *   shredded, dried, smoked, kosher, sea, light, dark, fresh, large...
 *
 * MATCH key: normalizeIngredientName(name) (and ingredientMatchKey(line),
 *   which parses a recipe line first)
 *   For matching a recipe line to the pantry and for merging grocery lines.
 *   Aggressive: the storage rules, plus near-equivalents (kosher salt and sea
 *   salt -> salt, light brown sugar -> brown sugar, double cream -> heavy
 *   cream), plus prep and size words dropped (chopped, minced, large,
 *   packed, melted...). It never drops words that make a different product:
 *   ground, crushed, diced, shredded, grated, dried, cooked, boneless..., nor
 *   "fresh" before a herb, ginger, a cheese, yeast or pasta.
 *
 * PANTRY COVERAGE RULE (for P4 #77 and P6 #79; implemented by
 * pantryCoversIngredient):
 *   A pantry item covers a recipe line when
 *     storageKey(pantry name) === storageKey(recipe item), or
 *     matchKey(pantry name) === matchKey(recipe item) AND the recipe item is
 *     not more specific than the pantry item: every word of the recipe
 *     item's storage key also appears in the pantry item's storage key.
 *   So "Large eggs" in the pantry covers "2 eggs", and "Kosher salt" covers
 *   "salt", but "Salt" does not cover "1 tsp kosher salt" and "Tomatoes"
 *   never covers "diced tomatoes" (their match keys differ).
 *   Two safe-direction exceptions: a bare pantry spice whose usual form is
 *   ground (GROUND_DEFAULT_SPICES: cumin, cinnamon, black pepper...; never
 *   ginger or mustard) covers "ground <spice>", and a bare pantry herb
 *   (FRESH_HERBS) covers "fresh <herb>". The reverse is not assumed.
 *
 * KEY STABILITY: storage keys are persisted (pantry_items.name_key, and
 * recomputed on backup restore). Any change to either algorithm that can
 * change a key, including the word lists and synonym tables below, must bump
 * INGREDIENT_KEY_VERSION and ship a re-key migration for stored rows (re-key
 * by name, then resolve any new UNIQUE collisions). Match keys are not
 * stored today; bump their version too so a future cache can be invalidated.
 *
 * Inputs longer than MAX_NAME_LENGTH (1000) characters are cut to that
 * length first. Every step is linear in the input: no regex here has a
 * quantified class anchored only at the end or a nested quantifier.
 */

/** Spices sold and used ground by default: the bare name covers "ground ...". Never ginger or mustard. */
export const GROUND_DEFAULT_SPICES = new Set([
  'cumin', 'cinnamon', 'paprika', 'nutmeg', 'clove', 'allspice', 'turmeric', 'cardamom', 'black pepper',
])

/** Herbs whose bare pantry name covers "fresh ...". */
export const FRESH_HERBS = new Set([
  'basil', 'parsley', 'cilantro', 'mint', 'dill', 'thyme', 'rosemary', 'sage', 'oregano', 'chive', 'tarragon', 'marjoram',
])

export const INGREDIENT_KEY_VERSION = { storage: 1, match: 1 } as const

export const MAX_NAME_LENGTH = 1000

// ---------------------------------------------------------------------------
// Singular forms

/** Words that end in s but are not plurals: returned unchanged. */
const NOT_PLURAL = new Set([
  'molasses', 'hummus', 'asparagus', 'couscous', 'swiss', 'brussels', 'grits',
  'citrus', 'octopus', 'hibiscus', 'cactus', 'bass', 'herbes', 'jus', 'anise',
  'series', 'species', 'chess', 'watercress', 'cress', 'lemongrass', 'mars',
  'gas', 'harissa', 'bitters', 'schnapps', 'pastis',
])

/** Irregular plurals, and spellings folded to one form. */
const IRREGULAR: Record<string, string> = {
  leaves: 'leaf', loaves: 'loaf', halves: 'half', knives: 'knife', calves: 'calf',
  geese: 'goose', mice: 'mouse', teeth: 'tooth', feet: 'foot',
  // chile / chili / chilli are one word with three spellings.
  chile: 'chili', chiles: 'chili', chilies: 'chili', chillies: 'chili', chilis: 'chili',
  chilli: 'chili', chillis: 'chili',
}

/** -ies plurals whose singular ends in -ie, not -y. */
const IE_SINGULAR = new Set([
  'cookies', 'pies', 'brownies', 'smoothies', 'veggies', 'calories', 'ties',
  'lies', 'magpies', 'prairies', 'sweeties', 'zombies', 'hoagies', 'pierogies',
  'birdies', 'goalies', 'beanies',
])

/** -oes plurals whose singular ends in -oe, not -o. */
const OE_SINGULAR = new Set(['sloes', 'shoes', 'toes', 'floes', 'hoes', 'oboes', 'aloes', 'roes', 'does'])

/** -ches / -shes plurals whose singular keeps the final e. */
const CHE_SINGULAR = new Set(['quiches', 'brioches', 'ganaches', 'cloches', 'niches', 'pastiches'])

function endsWithAny(word: string, suffixes: readonly string[]): boolean {
  for (const s of suffixes) if (word.endsWith(s)) return true
  return false
}

/** Singularise one lowercase word. Idempotent. A possessive ("reese's") is returned unchanged. */
export function singularizeWord(word: string): string {
  // Own properties only: "constructor", "__proto__" and "toString" are words too.
  if (Object.prototype.hasOwnProperty.call(IRREGULAR, word)) return IRREGULAR[word]
  if (word.includes("'")) return word
  if (word.length <= 3 || NOT_PLURAL.has(word) || !word.endsWith('s')) return word
  if (endsWithAny(word, ['ss', 'us'])) return word
  if (word.endsWith('ies')) return IE_SINGULAR.has(word) ? word.slice(0, -1) : `${word.slice(0, -3)}y`
  if (word.endsWith('oes')) return OE_SINGULAR.has(word) ? word.slice(0, -1) : word.slice(0, -2)
  if (CHE_SINGULAR.has(word)) return word.slice(0, -1)
  if (endsWithAny(word, ['xes', 'zes', 'ches', 'shes', 'sses'])) return word.slice(0, -2)
  return word.slice(0, -1)
}

/** Singularise the last part of a hyphenated word ("sun-dried tomatoes" keeps its compound). */
function singularizeToken(token: string): string {
  const i = token.lastIndexOf('-')
  return i < 0 ? singularizeWord(token) : token.slice(0, i + 1) + singularizeWord(token.slice(i + 1))
}

function isWordChar(c: string): boolean {
  return /[\p{L}\p{N}]/u.test(c)
}

/**
 * Lowercase tokens: diacritics removed, apostrophes dropped, other
 * punctuation a separator. Hyphens inside a word are kept when keepHyphens
 * ("thick-cut"), otherwise they separate words too.
 */
function tokenize(name: string, keepHyphens: boolean): string[] {
  const folded = name
    .slice(0, MAX_NAME_LENGTH)
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
  const tokens: string[] = []
  let cur = ''
  const flush = () => {
    // Trim hyphens at the ends of a token with a loop (no anchored-at-end regex).
    let a = 0
    let b = cur.length
    while (a < b && cur[a] === '-') a++
    while (b > a && cur[b - 1] === '-') b--
    // Collapse runs of hyphens.
    let t = ''
    for (let i = a; i < b; i++) if (cur[i] !== '-' || t[t.length - 1] !== '-') t += cur[i]
    if (t) tokens.push(t)
    cur = ''
  }
  const chars = Array.from(folded)
  for (let i = 0; i < chars.length; i++) {
    const c = chars[i]
    if (c === "'" || c === '’' || c === '‘' || c === '`') {
      // A possessive 's stays part of its word ("reese's"), so the word is
      // neither split nor singularised; any other apostrophe is dropped.
      if (cur && chars[i + 1] === 's' && !isWordChar(chars[i + 2])) cur += "'"
      continue
    }
    if (isWordChar(c) || (keepHyphens && c === '-')) cur += c
    else flush()
  }
  flush()
  return tokens
}

/** Plain words in lower case with nothing but spaces between them, as in nearly every list of names in the app. */
const PLAIN_WORDS = /^[a-z0-9 ]*$/

/** Lowercase words with every separator (hyphens included) collapsed. */
export function nameWords(name: string): string[] {
  // The same result as `tokenize`, without the work of going through it letter by letter.
  if (name.length <= MAX_NAME_LENGTH && PLAIN_WORDS.test(name)) return name.split(' ').filter((w) => w !== '')
  return tokenize(name, false)
}

// ---------------------------------------------------------------------------
// Synonyms

/** True equivalents: safe for the storage key. canonical -> other names. */
const STORAGE_SYNONYMS: Record<string, string[]> = {
  'green onion': ['scallion', 'spring onion', 'salad onion'],
  cilantro: ['coriander leaves', 'fresh coriander', 'coriander leaf', 'chinese parsley'],
  'cilantro stem': ['coriander stem', 'coriander stalk'],
  'bell pepper': ['capsicum'],
  'red bell pepper': ['red capsicum'],
  'green bell pepper': ['green capsicum'],
  'yellow bell pepper': ['yellow capsicum'],
  zucchini: ['courgette'],
  eggplant: ['aubergine'],
  chickpea: ['garbanzo bean', 'garbanzo', 'chick pea'],
  'powdered sugar': ["confectioners' sugar", 'confectioner sugar', 'icing sugar'],
  'all purpose flour': ['plain flour', 'ap flour'],
  'superfine sugar': ['caster sugar', 'castor sugar'],
  cornstarch: ['corn starch', 'cornflour'],
  arugula: ['rocket', 'roquette'],
  shrimp: ['prawn'],
  'baking soda': ['bicarbonate of soda', 'bicarb soda', 'bicarb', 'sodium bicarbonate'],
  yogurt: ['yoghurt', 'yogourt'],
  beet: ['beetroot'],
  'snow pea': ['mangetout'],
  'ground beef': ['minced beef', 'beef mince'],
  'ground pork': ['minced pork', 'pork mince'],
  garlic: ['garlic clove'],
  'olive oil': ['evoo'],
}

/** Near-equivalents: only for matching and grocery merging, never storage. */
const MATCH_SYNONYMS: Record<string, string[]> = {
  salt: ['kosher salt', 'sea salt', 'table salt', 'fine salt', 'flaky salt', 'flaky sea salt', 'fine sea salt'],
  'olive oil': ['extra virgin olive oil', 'virgin olive oil'],
  'brown sugar': ['light brown sugar', 'dark brown sugar'],
  'heavy cream': ['double cream', 'heavy whipping cream', 'whipping cream'],
  'dark chocolate': ['bittersweet chocolate', 'plain chocolate'],
  shrimp: ['king prawn', 'tiger prawn'],
  'all purpose flour': ['all purpose white flour', 'plain white flour'],
}

const MAX_PHRASE = 4

function buildSynonyms(...groups: Array<Record<string, string[]>>): Map<string, string[]> {
  const map = new Map<string, string[]>()
  for (const group of groups) {
    for (const [canonical, others] of Object.entries(group)) {
      const target = nameWords(canonical).map(singularizeWord)
      // The canonical form maps to itself, so a hyphenated spelling
      // ("all-purpose flour") leaves its compound and meets the plain one.
      if (target.length > 1) map.set(target.join(' '), target)
      for (const other of others) {
        const key = nameWords(other).map(singularizeWord)
        if (key.length <= MAX_PHRASE) map.set(key.join(' '), target)
      }
    }
  }
  return map
}

const STORAGE_MAP = buildSynonyms(STORAGE_SYNONYMS)
const MATCH_MAP = buildSynonyms(STORAGE_SYNONYMS, MATCH_SYNONYMS)

/** A word in the match pipeline; group links the parts of one hyphenated compound. */
export interface Word {
  w: string
  group: number | null
}

/** Longest-match phrase replacement; linear in the word count. Replacements leave their compound. */
function applySynonyms<T extends string | Word>(words: T[], map: Map<string, string[]>, wrap: (w: string) => T): T[] {
  const text = (x: T) => (typeof x === 'string' ? x : (x as Word).w)
  const out: T[] = []
  let i = 0
  while (i < words.length) {
    let matched = false
    for (let len = Math.min(MAX_PHRASE, words.length - i); len >= 1; len--) {
      let key = text(words[i])
      for (let k = 1; k < len; k++) key += ` ${text(words[i + k])}`
      const target = map.get(key)
      if (target) {
        for (const t of target) out.push(wrap(t))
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
// Prep and size words (match key and parser only)

/**
 * Words that say how an ingredient is cut, sized or handled, not what it is.
 * The match key drops them; the parser moves them to the note. Words that
 * change the product are deliberately absent: ground, crushed, diced,
 * shredded, grated, mashed, dried, smoked, cooked, boneless, skinless,
 * whole, unsalted, light, dark...
 */
export const PREP_WORDS = new Set([
  'chopped', 'minced', 'sliced', 'cubed', 'julienned', 'halved', 'quartered',
  'peeled', 'seeded', 'deseeded', 'pitted', 'cored', 'trimmed', 'rinsed',
  'drained', 'washed', 'beaten', 'whisked', 'sifted', 'softened', 'melted',
  'divided', 'packed', 'zested', 'torn', 'snipped', 'separated', 'stemmed',
  'hulled', 'chilled', 'fresh', 'freshly', 'large', 'small', 'medium', 'jumbo',
  'extra', 'finely', 'thinly', 'roughly', 'coarsely', 'lightly', 'firmly',
  'loosely', 'very', 'well', 'room', 'temperature', 'heaping', 'heaped',
  'scant', 'level', 'generous', 'rounded', 'about', 'approximately', 'approx',
  'thick', 'thin', 'optional',
])

/** Dropped only as part of a phrase below, never alone. */
const ONLY_IN_PHRASE = new Set(['room', 'temperature', 'extra', 'well', 'very'])

const PREP_PHRASES: ReadonlyArray<readonly string[]> = [
  ['at', 'room', 'temperature'], ['room', 'temperature'], ['extra', 'large'],
  ['extra', 'small'], ['very', 'finely'], ['very', 'thinly'], ['well', 'beaten'],
]

/** "fresh" is kept before these: fresh and dried (or block) forms are different purchases. */
const FRESH_KEEPS = new Set([
  'basil', 'parsley', 'cilantro', 'coriander', 'mint', 'dill', 'thyme', 'rosemary',
  'sage', 'oregano', 'chive', 'tarragon', 'marjoram', 'herb', 'bay', 'lemongrass',
  'ginger', 'turmeric', 'cheese', 'mozzarella', 'ricotta', 'burrata', 'parmesan',
  'yeast', 'pasta', 'chili', 'garlic', 'breadcrumb',
])

/**
 * "chopped" is kept before these: chopped tomatoes are the canned product
 * (the UK name for diced tomatoes), not fresh tomatoes cut up.
 */
const CHOPPED_KEEPS = new Set(['tomato'])

/** Prep words that name the product form of canned goods ("1 can sliced peaches"). */
export const FORM_WORDS = new Set(['chopped', 'sliced', 'halved', 'quartered', 'cubed', 'peeled', 'pitted', 'whole'])

/** Size words stay in "medium grain rice". */
const SIZE_WORDS = new Set(['large', 'small', 'medium', 'jumbo'])

/** True when a hyphenated token is made only of prep words ("finely-chopped", "extra-large"). */
export function isPrepCompound(token: string): boolean {
  if (!token.includes('-')) return false
  const parts = token.split('-').filter(Boolean)
  return parts.length > 0 && parts.every((p) => PREP_WORDS.has(p))
}

/**
 * Split words into kept and dropped prep words (order kept). If every word
 * would be dropped, keeps them all. Words in a compound (group !== null) are
 * never dropped on their own. keepForms keeps FORM_WORDS (used for canned
 * goods, where "sliced peaches" is the product).
 */
export function splitPrepWords<T extends string | Word>(words: readonly T[], keepForms = false): { kept: T[]; dropped: T[] } {
  const text = (x: T | undefined) => (x === undefined ? undefined : typeof x === 'string' ? x : (x as Word).w)
  const inCompound = (x: T) => typeof x !== 'string' && (x as Word).group !== null
  const kept: T[] = []
  const dropped: T[] = []
  let i = 0
  outer: while (i < words.length) {
    for (const phrase of PREP_PHRASES) {
      if (i + phrase.length <= words.length && phrase.every((p, k) => text(words[i + k]) === p && !inCompound(words[i + k]))) {
        dropped.push(...words.slice(i, i + phrase.length))
        i += phrase.length
        continue outer
      }
    }
    const x = words[i]
    const w = text(x)!
    const next = text(words[i + 1])
    const keep =
      inCompound(x) ||
      !PREP_WORDS.has(w) ||
      ONLY_IN_PHRASE.has(w) ||
      (w === 'fresh' && next !== undefined && FRESH_KEEPS.has(singularizeWord(next))) ||
      (w === 'chopped' && next !== undefined && CHOPPED_KEEPS.has(singularizeWord(next))) ||
      (keepForms && FORM_WORDS.has(w)) ||
      (SIZE_WORDS.has(w) && next === 'grain')
    ;(keep ? kept : dropped).push(x)
    i++
  }
  if (kept.length === 0) return { kept: words.slice(), dropped: [] }
  return { kept, dropped }
}

export const CONNECTIVES = new Set(['and', 'or', 'of', 'plus', 'with', '&', 'a', 'an', 'the'])

/** Drop connectives left dangling at either end ("peeled and diced onion"). Empty when only connectives remain. */
export function trimConnectives<T extends string | Word>(words: T[]): T[] {
  const text = (x: T) => (typeof x === 'string' ? x : (x as Word).w)
  let start = 0
  let end = words.length
  while (start < end && CONNECTIVES.has(text(words[start]))) start++
  while (end > start && CONNECTIVES.has(text(words[end - 1]))) end--
  return words.slice(start, end)
}

/** Trailing words the match key drops: "pecan halves" -> pecan, "broccoli florets" -> broccoli, "basil leaves" -> basil. */
const TRAILING_MATCH_DROPS = new Set(['half', 'piece', 'floret', 'leaf'])

// ---------------------------------------------------------------------------
// Keys

/**
 * The STORAGE key of a pantry or ingredient name (see the file comment).
 * '' when the name has no letters or digits. Idempotent.
 *
 *   ingredientStorageKey('Spring Onions') === 'green onion'
 *   ingredientStorageKey('Kosher salt') === 'kosher salt'   (not 'salt')
 *   ingredientStorageKey('Diced tomatoes') === 'diced tomato'
 */
export function ingredientStorageKey(name: unknown): string {
  if (name === null || name === undefined) return ''
  const words = nameWords(String(name)).map(singularizeWord)
  return applySynonyms(words, STORAGE_MAP, (w) => w).join(' ')
}

/**
 * The MATCH key of an ingredient name (see the file comment). For a recipe
 * line use ingredientMatchKey, which parses the line first. '' when the
 * name has no letters or digits. Idempotent.
 *
 *   normalizeIngredientName('Chopped fresh cilantro') === 'fresh cilantro'
 *   normalizeIngredientName('Large Eggs') === 'egg'
 *   normalizeIngredientName('Kosher salt') === 'salt'
 *   normalizeIngredientName('thick-cut bacon') === 'thick-cut bacon'
 */
export function normalizeIngredientName(name: unknown): string {
  if (name === null || name === undefined) return ''
  const tokens = tokenize(String(name), true).map(singularizeToken)
  // Whole prep compounds ("finely-chopped") go; other compounds are kept and protected.
  let group = 0
  let words: Word[] = []
  for (const t of tokens) {
    if (isPrepCompound(t)) continue
    if (t.includes('-')) {
      group++
      for (const part of t.split('-')) if (part) words.push({ w: part, group })
    } else words.push({ w: t, group: null })
  }
  if (words.length === 0) return tokens.join(' ').replace(/-/g, ' ')
  const wrap = (w: string): Word => ({ w, group: null })
  words = applySynonyms(words, MATCH_MAP, wrap)
  words = trimConnectives(splitPrepWords(words).kept)
  if (words.length >= 2) {
    const last = words[words.length - 1]
    const prev = words[words.length - 2]
    // ...but not after a connective ("half and half") or a possessive brand ("reese's pieces").
    if (last.group === null && TRAILING_MATCH_DROPS.has(last.w) && !CONNECTIVES.has(prev.w) && !prev.w.includes("'")) {
      words = words.slice(0, -1)
    }
  }
  if (words.length === 0) return ''
  words = applySynonyms(words, MATCH_MAP, wrap)
  // A compound that contains a prep word ("thick-cut") keeps its hyphen so
  // the key is a fixed point (a second pass must not drop "thick"); any other
  // compound is joined with spaces, so "half-and-half" meets "half and half".
  const hyphenGroups = new Set<number>()
  for (const x of words) if (x.group !== null && PREP_WORDS.has(x.w)) hyphenGroups.add(x.group)
  let out = ''
  for (let i = 0; i < words.length; i++) {
    const g = words[i].group
    const joined = i > 0 && g !== null && g === words[i - 1].group && hyphenGroups.has(g)
    out += i === 0 ? words[i].w : joined ? `-${words[i].w}` : ` ${words[i].w}`
  }
  return out
}
