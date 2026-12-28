/**
 * Evidence that a recipe is not vegetarian or not vegan.
 *
 * One linear pass over every word of the title, ingredients and steps (no
 * per-line cap, so a contradicting word cannot hide in a long line). Words and
 * phrases are looked up in sets, so the cost does not grow with the number of
 * keywords. The word lists below are plain lowercase words; plural forms are
 * generated. The meal planner's allergen alias groups (fish, shellfish, dairy,
 * egg) and its safe forms (plant milks, "cream of tartar", "butter beans") are
 * reused.
 *
 * Fails closed: the caller treats a recipe it could not read completely as
 * "no diet tags" (see `overBudget`).
 */

import { ALLERGEN_ALIASES, ALLERGEN_SAFE_FORMS } from '../meal-planner/analyze'
import { lazySet, once, type WordSet } from '../meal-planner/lazy'
import { MORE_MEAT, MORE_NAMES, STAND_INS } from '../meal-planner/more-names'

/** Most characters scanned; more than this and the answer is "unknown". */
export const MAX_DIET_SCAN_CHARS = 100_000

/** Meat, poultry, fish, shellfish and hidden animal ingredients: never vegetarian, never vegan. */
const BLOCKS_BOTH = [
  // meat
  'chicken', 'beef', 'pork', 'bacon', 'sausage', 'turkey', 'ham', 'lamb', 'steak', 'veal', 'duck', 'goose', 'quail', 'rabbit',
  'venison', 'bison', 'pheasant', 'brisket', 'rib', 'sirloin', 'flank', 'pot roast', 'rump roast', 'arm roast', 'shoulder roast', 'chuck roast', 'prime roast', 'ribeye', 'tenderloin', 'porterhouse', 'chuck', 'oxtail',
  'hamburger', 'pepperoni', 'salami', 'prosciutto', 'chorizo', 'pancetta', 'bratwurst', 'kielbasa', 'andouille', 'mortadella',
  'bologna', 'pastrami', 'frankfurter', 'jerky', 'lardon', 'meatball', 'meatloaf', 'meat', 'mince', 'drumstick', 'liver',
  'mutton', 'goat', 'guanciale', 'hotdog', 'wiener', 'giblet', 'gizzard', 'tripe', 'baloney', 'capon',
  'burger patty', 'beef patty', 'hot dog', 'filet mignon', 't bone', 'foie gras', 'bone marrow', 'bone broth', 'short rib',
  'pork rind', 'chicharron',
  // fish and shellfish
  'salmon', 'tuna', 'shrimp', 'prawn', 'cod', 'tilapia', 'fish', 'crab', 'lobster', 'anchovy', 'scallop', 'clam', 'mussel', 'halibut',
  'trout', 'sardine', 'oyster', 'haddock', 'mahi', 'swordfish', 'calamari', 'squid', 'octopus', 'seafood', 'shellfish', 'crawfish',
  'crayfish', 'eel', 'bass', 'snapper', 'catfish', 'mackerel', 'herring', 'sole', 'flounder', 'perch', 'pollock', 'bonito', 'dashi',
  'katsuobushi', 'caviar', 'roe', 'worcestershire', 'nam pla', 'shrimp paste', 'surimi', 'anchovies',
  // hidden animal ingredients
  'gelatin', 'gelatine', 'lard', 'suet', 'tallow', 'schmaltz', 'marshmallow', 'rennet', 'isinglass', 'jello', 'jell o', 'aspic',
  'caesar dressing',
  // more meat, game, offal, cured and cooked meat dishes, fish products
  'hen', 'poussin', 'pigeon', 'squab', 'partridge', 'ostrich', 'emu', 'kangaroo', 'alligator', 'frog', 'boar', 'elk', 'moose', 'reindeer', 'snail', 'escargot',
  'carnitas', 'barbacoa', 'shawarma', 'gyro', 'doner', 'kebab', 'demi glace', 'demiglace', 'glace de viande', 'pate', 'terrine', 'rillettes', 'speck', 'nduja',
  'spam', 'bresaola', 'soppressata', 'capicola', 'capocollo', 'coppa', 'culatello', 'jamon', 'lardo', 'fatback', 'cracklings', 'chitterling', 'chitlin', 'trotter',
  'pig', 'hog', 'piglet', 'haggis', 'black pudding', 'scrapple', 'biltong', 'sweetbread', 'tongue', 'cutlet', 'consomme', 'liverwurst', 'braunschweiger',
  'merguez', 'morcilla', 'boudin', 'saucisson', 'sobrasada', 'linguica', 'longaniza', 'lap cheong', 'wurst', 'salumi',
  'bottarga', 'uni', 'sea urchin', 'ikura', 'patis', 'colatura', 'garum', 'gummy bear', 'gummy worm', 'gummy candy', 'gummies', 'fish stock', 'fish bone',
]

/** Dairy, egg and honey: not vegan (vegetarian is fine). */
const BLOCKS_VEGAN = [
  'egg', 'egg white', 'yolk', 'milk', 'butter', 'cheese', 'cream', 'cream cheese', 'creme fraiche', 'crème fraîche', 'yogurt', 'yoghurt',
  'kefir', 'honey', 'mayo', 'mayonnaise', 'parmesan', 'ghee', 'whey', 'buttermilk', 'casein', 'custard', 'mozzarella', 'cheddar', 'feta',
  'ricotta', 'paneer', 'half and half', 'ice cream', 'curd', 'creamer', 'collagen', 'nutella', 'meringue', 'aioli', 'quark', 'skyr',
  'mascarpone', 'brie', 'gouda', 'halloumi', 'lactose', 'caseinate',
  'royal jelly', 'bee pollen', 'propolis', 'beeswax', 'carmine', 'cochineal', 'brioche', 'challah', 'ladyfinger', 'savoiardi',
]

/**
 * Plant based forms are only the exact phrases of `ALLERGEN_SAFE_FORMS` ("coconut milk",
 * "oat milk", "almond butter", "cream of tartar"...), plus a dairy or egg word right
 * after one of these ("vegan mayo", "flax egg", "plant based milk"). Nothing else:
 * "coconut custard", "apple cheddar", "vegetable cream cheese" and "cage-free eggs"
 * are still animal products.
 */
const VEGAN_BEFORE = new Set(['vegan', 'flax', 'chia'])
/** "dairy free milk", "egg-free mayo": "free" only counts after the allergen itself. */
const FREE_OF = new Set(['dairy', 'milk', 'egg', 'casein'])
/** The word after "egg" in "egg replacer", "egg plant". */
const PLANT_AFTER_EGG = new Set(['replacer', 'replacement', 'substitute', 'plant', 'plants'])
/** A celery rib is not a rib. */
const isCeleryRib = (t: string[], i: number) =>
  t[i - 1] === 'celery' || t[i + 1] === 'celery' || (t[i + 1] === 'of' && t[i + 2] === 'celery')
/** "goat cheese" and "goat milk" are not meat (cheese is still not vegan). */
const GOAT_DAIRY = new Set(['cheese', 'cheeses', 'milk', 'yogurt', 'yoghurt', 'butter', 'curd'])

const WORD_RE = /[a-zà-ÿ]+/g

function forms(term: string): string[] {
  const parts = term.split(' ')
  const last = parts.pop() as string
  const lasts = [last, `${last}s`, `${last}es`]
  if (last.endsWith('y')) lasts.push(`${last.slice(0, -1)}ies`)
  if (last.endsWith('f')) lasts.push(`${last.slice(0, -1)}ves`)
  return lasts.map((l) => [...parts, l].join(' '))
}

function tokens(text: string): string[] {
  // "crème fraîche" arrives with its accents; strip them so "creme fraiche" and "crème fraîche" meet.
  return (text.toLowerCase().match(WORD_RE) ?? []).map((w) => (/[à-ÿ]/.test(w) ? w.replace(/[à-å]/g, 'a').replace(/ç/g, 'c').replace(/[è-ë]/g, 'e').replace(/[ì-ï]/g, 'i').replace(/[ò-ö]/g, 'o').replace(/[ù-ü]/g, 'u') : w))
}

function wordSet(terms: readonly string[]): Set<string> {
  const out = new Set<string>()
  for (const t of terms) for (const f of forms(tokens(t).join(' '))) out.add(f)
  return out
}

const aliasTerms = (...groups: string[]) => groups.flatMap((g) => ALLERGEN_ALIASES[g] ?? [])

const BOTH = wordSet([...BLOCKS_BOTH, ...aliasTerms('fish', 'shellfish'), 'fish', 'shellfish'])
const VEGAN_ONLY = wordSet([...BLOCKS_VEGAN, ...aliasTerms('dairy', 'egg')])
/** Pastry doughs whose name contains "pâte", which would read as "pâté" once the accents are gone. */
const NOT_PATE = ['pate brisee', 'pate sucree', 'pate sablee', 'pate a choux', 'pate feuilletee', 'pate brisee', 'pate de fruit', 'pate de fruits']
const SAFE = wordSet([...ALLERGEN_SAFE_FORMS.dairy.phrases, ...NOT_PATE])

// The added names (`more-names.ts`) and what they do not mean. An exception takes back an added name only, and never one of the names above.
const MORE_BOTH: WordSet = lazySet(() => wordSet([MORE_MEAT, MORE_NAMES.fish, MORE_NAMES.shellfish].flatMap((m) => m.names)))
const MORE_VEGAN: WordSet = lazySet(() => wordSet([MORE_NAMES.dairy, MORE_NAMES.egg].flatMap((m) => m.names)))
const exceptions = once(() => [MORE_MEAT, MORE_NAMES.fish, MORE_NAMES.shellfish, MORE_NAMES.dairy, MORE_NAMES.egg].flatMap((m) => [...wordSet(m.except)]).map((e) => e.split(' ')))

const EVERY_BOTH: WordSet = lazySet(() => [...BOTH, ...MORE_BOTH])
const EVERY_VEGAN: WordSet = lazySet(() => [...EVERY_BOTH, ...VEGAN_ONLY, ...MORE_VEGAN])
/** The words and phrases that make a text not vegetarian, or not vegan. For `recipe-check.ts`, which also looks for them misspelled. */
export const animalWords = (mode: 'vegetarian' | 'vegan'): WordSet => (mode === 'vegetarian' ? EVERY_BOTH : EVERY_VEGAN)

/** Whether a word of a text belongs to an exception ("sin carne", "leche de coco"). */
const isExcepted = (t: readonly string[], i: number): boolean =>
  exceptions().some((e) => e.some((_, k) => k <= i && e.every((w, j) => t[i - k + j] === w)))

/** Whether an added name starts at a word, and which diets it breaks. `names` are the one, two and three words from there on. */
function addedNameAt(t: readonly string[], i: number, names: readonly string[]): 'both' | 'vegan' | null {
  const n = names.findIndex((name) => MORE_BOTH.has(name) || MORE_VEGAN.has(name))
  if (n < 0 || isExcepted(t, i)) return null
  const before = t[i - 1] ?? ''
  for (let k = n; k < names.length; k++) {
    if (MORE_BOTH.has(names[k]) && !STAND_INS.noMeat.has(before)) return 'both'
    if (MORE_VEGAN.has(names[k]) && !STAND_INS.plants.has(before) && t[i + k + 1] !== 'free') return 'vegan'
  }
  return null
}

export interface DietEvidence {
  /** Meat, fish or a hidden animal ingredient was found: neither Vegetarian nor Vegan. */
  blocksVegetarian: boolean
  /** Anything above, or dairy, egg or honey. */
  blocksVegan: boolean
  /** More text than MAX_DIET_SCAN_CHARS: not everything was read, so no diet claim is safe. */
  overBudget: boolean
}

/**
 * Scan `texts` (title, ingredient lines, steps) for animal products.
 * The first `titleCount` texts (the title) count for meat and fish
 * but not for dairy and egg ("Vegan Buttermilk Pancakes").
 */
export function scanDiet(texts: readonly string[], titleCount = 1): DietEvidence {
  let budget = MAX_DIET_SCAN_CHARS
  const result: DietEvidence = { blocksVegetarian: false, blocksVegan: false, overBudget: false }
  for (let n = 0; n < texts.length; n++) {
    const text = texts[n]
    if (typeof text !== 'string' || text === '') continue
    if (text.length > budget) {
      result.overBudget = true
      return result
    }
    budget -= text.length
    const inTitle = n < titleCount
    const t = tokens(text)
    for (let i = 0; i < t.length; i++) {
      const w = t[i]
      const two = i + 1 < t.length ? `${w} ${t[i + 1]}` : ''
      const three = i + 2 < t.length ? `${two} ${t[i + 2]}` : ''
      // Plant based phrases ("almond milk", "cream of tartar", "butter beans") are skipped whole.
      if (three && SAFE.has(three)) {
        i += 2
        continue
      }
      if (two && SAFE.has(two)) {
        i += 1
        continue
      }
      if (BOTH.has(w) || (two && BOTH.has(two)) || (three && BOTH.has(three))) {
        if (w === 'goat' && GOAT_DAIRY.has(t[i + 1] ?? '')) {
          // Not meat, but still an animal product.
          if (!inTitle) result.blocksVegan = true
          continue
        }
        if ((w === 'rib' || w === 'ribs') && isCeleryRib(t, i)) continue
        result.blocksVegetarian = true
        result.blocksVegan = true
        return result
      }
      const added = addedNameAt(t, i, [w, two, three])
      if (added === 'both') return { blocksVegetarian: true, blocksVegan: true, overBudget: false }
      if (inTitle) continue
      if (t[i + 1] === 'free' && FREE_OF.has(w)) {
        // "dairy-free", "egg free mayo": skip the claim and the product it describes.
        i += 1
        if (VEGAN_ONLY.has(t[i + 1] ?? '') || MORE_VEGAN.has(t[i + 1] ?? '')) i += 1
        continue
      }
      if (added === 'vegan') result.blocksVegan = true
      if (VEGAN_ONLY.has(w) || (two && VEGAN_ONLY.has(two)) || (three && VEGAN_ONLY.has(three))) {
        if (i > 0 && VEGAN_BEFORE.has(t[i - 1])) continue
        if (i > 1 && t[i - 1] === 'based' && t[i - 2] === 'plant') continue
        if ((w === 'egg' || w === 'eggs') && PLANT_AFTER_EGG.has(t[i + 1] ?? '')) continue
        result.blocksVegan = true
      }
    }
  }
  return result
}
