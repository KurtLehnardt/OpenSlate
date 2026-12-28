/**
 * What a family means with an entry in its foods to leave out. The entry is free text: "nuts", "peanut
 * allergy", "milk products", "peanuts, eggs". The words as they were typed are always looked for, and an
 * entry that names an allergen group asks for the whole group too.
 *
 * An entry that names nothing any list knows ("meat", "penuts", "E numbers") can only be compared as it is.
 * It is returned in `unknown`, and the family is told that such an entry does nearly nothing.
 */
import { animalWords } from '../recipe-import/diet'
import { ALLERGEN_ALIASES, allergenGroup } from './analyze'
import { DISHES, FOODS, MIXED_PRODUCTS, wordsIn } from './foods'
import { MORE_NAMES } from './more-names'

/** A name to look for, and the word for it in a message to the family. */
export interface FoodTerm {
  name: string
  shown: string
}

export interface FoodEntry {
  terms: FoodTerm[]
  /** The parts of the entry that no list knows. */
  unknown: string[]
}

/** Words around the food: "allergic to", "no", "products", "anything with". */
const AROUND = new Set(
  wordsIn('allergy allergies allergic allergen intolerance intolerant sensitivity sensitive disease product products anything everything any all no not without free avoid contains containing contain with food foods stuff kind kinds type types of to the a severe mild please never'),
)

/** Other words for a group, and names that mean more than one. "Nuts" in a family's settings are peanuts too: most people do not keep them apart. */
const MEANS: ReadonlyMap<string, readonly string[]> = new Map(Object.entries({
  nut: ['tree nut', 'peanut'], 'mixed nut': ['tree nut', 'peanut'], treenut: ['tree nut'], groundnut: ['peanut'], 'ground nut': ['peanut'],
  seed: ['seed', 'sesame'], 'sesame seed': ['sesame'],
  seafood: ['fish', 'shellfish'], crustacean: ['shellfish'], mollusc: ['shellfish'], mollusk: ['shellfish'],
  "cow's milk": ['dairy'], 'cow milk': ['dairy'], cowsmilk: ['dairy'], 'milk protein': ['dairy'], casein: ['dairy'], whey: ['dairy'], 'milk sugar': ['lactose'],
  'egg white': ['egg'], 'egg yolk': ['egg'], 'hen egg': ['egg'],
  // The words for a whole group on a foreign package.
  erdnuss: ['peanut'], erdnusse: ['peanut'], cacahuete: ['peanut'], cacahuate: ['peanut'], cacahouete: ['peanut'], mani: ['peanut'], amendoim: ['peanut'], arachide: ['peanut'], arachidi: ['peanut'],
  nuss: ['tree nut', 'peanut'], nusse: ['tree nut', 'peanut'], nuez: ['tree nut'], nueces: ['tree nut'], noix: ['tree nut'], noci: ['tree nut'],
  leche: ['dairy'], lait: ['dairy'], milch: ['dairy'], leite: ['dairy'], huevo: ['egg'], oeuf: ['egg'], uovo: ['egg'], uova: ['egg'], ovo: ['egg'], ei: ['egg'], eier: ['egg'],
  trigo: ['gluten'], weizen: ['gluten'], froment: ['gluten'], ble: ['gluten'], frumento: ['gluten'], soja: ['soy'], sesamo: ['sesame'], ajonjoli: ['sesame'], sesam: ['sesame'],
  pescado: ['fish'], poisson: ['fish'], pesce: ['fish'], peixe: ['fish'], fisch: ['fish'], marisco: ['shellfish'],
  celiac: ['gluten'], coeliac: ['gluten'], soybean: ['soy'], 'soy bean': ['soy'], 'soya bean': ['soy'],
}).map(([name, meant]) => [wordsIn(name).join(' '), meant]))

const KNOWN_FOODS: ReadonlySet<string> = new Set([
  ...FOODS, ...MIXED_PRODUCTS, ...DISHES,
  ...[Object.values(ALLERGEN_ALIASES).flat(), Object.values(MORE_NAMES).flatMap((m) => m.names), [...animalWords('vegan')]].flat().map((n) => wordsIn(n).join(' ')),
])
/** Kinds of food. A recipe names the food and not its kind, so such an entry finds nearly nothing. */
const KINDS = new Set(['meat', 'seafood', 'poultry', 'dairy'])

/** "Red onions" are known because onions are. */
const isKnownFood = (words: readonly string[]): boolean => words.some((_, i) => i >= words.length - 3 && KNOWN_FOODS.has(words.slice(i).join(' '))) && !KINDS.has(words[words.length - 1])

const foodWords = (text: string): string[] => wordsIn(text).filter((w) => !AROUND.has(w))
const cut = (text: string, at: RegExp): string[] => text.split(at).filter((p) => foodWords(p).length > 0)

/** The names one part of an entry asks for, or null when no list knows it. */
function meaning(part: string): FoodTerm[] | null {
  const words = foodWords(part)
  const name = words.join(' ')
  const group = MEANS.get(name) ?? (allergenGroup(name) === undefined ? undefined : [name])
  if (group !== undefined) return group.map((g) => ({ name: g, shown: name }))
  const both = cut(part, /[&+]|\band\b|\bplus\b/i)
  if (both.length < 2) return isKnownFood(words) ? [{ name, shown: name }] : null
  if (KNOWN_FOODS.has(wordsIn(part).join(' '))) return [{ name: part, shown: part.trim() }]
  // "Eggs and milk" is a list, but "fish and chips" is a dish, and leaving out all fish would be wrong. So all parts must be allergens.
  const terms = both.flatMap((p) => meaning(p) ?? [{ name: '', shown: '' }])
  return terms.every((t) => allergenGroup(t.name) !== undefined || t.name === 'seed') ? terms : null
}

/** What to tell a family about an entry that is `unknown`. */
export const unknownFoodText = (name: string): string => `"${name}" is not a food this app knows. Only recipes with exactly this name are left out.`

export function readFoodEntry(entry: string): FoodEntry {
  const shown = entry.trim()
  const all = wordsIn(entry).length
  const terms: FoodTerm[] = [{ name: entry, shown }]
  const unknown: string[] = []
  for (const part of all === 0 ? [] : cut(entry, /[,;/|\n]|\bor\b/i)) {
    const found = meaning(part)
    if (found === null) unknown.push(part.trim())
    // The family's own spelling, when the entry is nothing but the name.
    else terms.push(...found.map((t) => (wordsIn(t.shown).length === all ? { ...t, shown } : t)))
  }
  if (all > 0 && terms.length === 1 && unknown.length === 0) unknown.push(shown)
  return { terms, unknown }
}

/** The parts of a family's foods to leave out that no list knows, for the screen where they are typed. */
export const unknownFoods = (entries: readonly string[]): string[] => [...new Set(entries.flatMap((e) => readFoodEntry(e).unknown))]
