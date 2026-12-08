/**
 * Tag suggestions for an imported recipe.
 *
 * Pure keyword rules over the title, ingredients and steps. The output is always
 * a subset of COMMON_RECIPE_TAGS (the same list the mobile recipe form offers as
 * default chips), in that list's order, so the UI can pre-select matching chips.
 *
 * The rules lean cautious on dietary tags: Gluten-free is only suggested when
 * the text says so, and Vegetarian/Vegan only when the ingredient list is known
 * and contains no meat, fish or (for vegan) animal product.
 */

import { ALLERGEN_ALIASES, ALLERGEN_SAFE_FORMS } from '../meal-planner'
import { durationToMinutes } from './text'

export const COMMON_RECIPE_TAGS = [
  'Breakfast',
  'Lunch',
  'Dinner',
  'Snack',
  'Dessert',
  'Quick',
  'Vegetarian',
  'Vegan',
  'Gluten-free',
  'Kid-friendly',
  'Healthy',
  'Comfort food',
  'Slow cooker',
  'Grill',
] as const

/**
 * Tags that state a dietary or allergen claim. Suggested, never pre-selected:
 * the UI must make the user turn these on after checking the recipe themselves.
 */
export const DIETARY_TAGS = ['Vegetarian', 'Vegan', 'Gluten-free'] as const

export function isDietaryTag(tag: string): boolean {
  return DIETARY_TAGS.some((t) => t.toLowerCase() === tag.trim().toLowerCase())
}

export type CommonRecipeTag = (typeof COMMON_RECIPE_TAGS)[number]

export interface TaggableRecipe {
  title?: string | null
  /** Plain lines, or structured ingredients as the web form stores them. */
  ingredients?: ReadonlyArray<string | { item?: string; quantity?: string; unit?: string }> | null
  steps?: ReadonlyArray<string> | null
  /** Minutes as a number, or text such as "15 minutes". */
  prepTime?: string | number | null
  cookTime?: string | number | null
  totalTime?: string | number | null
  /** Keywords or categories supplied by a source (for example a recipe web page). */
  keywords?: ReadonlyArray<string> | null
}

const MEAT = [
  'chicken', 'beef', 'pork', 'bacon', 'sausages?', 'turkey', 'ham', 'lamb', 'steaks?', 'veal', 'duck',
  'goose', 'quail', 'rabbit', 'venison', 'bison', 'pheasant', 'brisket', 'ribs', 'short ribs?',
  'sirloin', 'ribeye', 'rib[\\s-]eye', 'tenderloin', 'filet mignon', 't[\\s-]bone',
  'porterhouse', 'chuck', 'oxtail', 'hamburger', 'burger patt(?:y|ies)', 'beef patt(?:y|ies)',
  'pot roast', 'roast beef', 'roast pork', 'roast chicken', 'roast lamb', 'roast turkey',
  '(?:chuck|rib|prime|sirloin|pork|beef|lamb|shoulder|arm|rump) roast', 'pulled pork',
  'pepperoni', 'salami', 'prosciutto', 'chorizo', 'pancetta', 'bratwurst', 'kielbasa', 'andouille',
  'mortadella', 'bologna', 'pastrami', 'corned beef', 'frankfurters?', 'hot dogs?', 'jerky', 'lardons?',
  'meatballs?', 'meatloaf', 'meat', 'mince', 'minced (?:beef|pork|lamb)', 'ground (?:meat|beef|pork|lamb|turkey|chicken|chuck|sirloin)',
  'drumsticks?', 'chicken wings?', 'liver', 'foie gras', 'bone marrow', 'bone broth', '(?:chicken|beef) bouillon',
]
/** Not a main ingredient, but still rules out Vegetarian and Vegan. */
const HIDDEN_ANIMAL = ['gelatine?', 'lard', 'suet', 'tallow', 'schmaltz', 'marshmallows?', 'rennet', 'isinglass']
const FISH = [
  'salmon', 'tuna', 'shrimp', 'prawns?', 'cod', 'tilapia', 'fish', 'crab', 'lobster', 'anchov(?:y|ies)',
  'scallops?', 'clams?', 'mussels?', 'halibut', 'trout', 'sardines?', 'oysters?', 'haddock', 'mahi',
  'swordfish', 'calamari', 'squid', 'octopus', 'seafood', 'shellfish', 'crawfish', 'crayfish', 'eel',
  'bass', 'snapper', 'catfish', 'mackerel', 'herring', 'sole', 'flounder', 'perch', 'pollock', 'bonito',
  'dashi', 'katsuobushi', 'caviar', 'roe', 'worcestershire', 'fish sauce', 'oyster sauce', 'shrimp paste',
]
const STOCK = ['chicken (?:stock|broth)', 'beef (?:stock|broth)', 'fish (?:stock|broth)', 'meat (?:stock|broth)']

const ANIMAL_PRODUCTS = [
  'eggs?', 'egg whites?', 'yolks?', 'milk', 'butter', 'cheese', 'cream', 'cream cheese', 'creme fraiche',
  'yogurt', 'yoghurt', 'kefir', 'honey', 'mayo', 'mayonnaise', 'parmesan', 'ghee', 'whey', 'buttermilk',
  'sour cream', 'casein', 'custard', 'mozzarella', 'cheddar', 'feta', 'ricotta', 'paneer', 'half and half',
  'half-and-half', 'ice cream', 'curds?', 'creamer', 'collagen',
]

/** Plant based things whose names contain an animal product word. */
const PLANT_PHRASES = new RegExp(
  [
    '(?:coconut|almond|soy|soya|oat|rice|cashew|hemp|plant)\\s+(?:milk|cream|yogurt|yoghurt|butter)',
    '(?:peanut|nut|cocoa|apple|sunflower|seed|vegan|shea)\\s+butter',
    'butter\\s*beans?', 'butternut', 'buttercup', 'eggplants?', 'cream of tartar', 'vegan\\s+(?:cheese|mayo|mayonnaise|egg)s?',
    'nutritional yeast', 'coconut cream', 'egg(?:less)?\\s+replacer', 'flax\\s*eggs?', 'chia\\s*eggs?',
  ].join('|'),
  'gi'
)

function anyOf(words: readonly string[]): RegExp {
  return new RegExp(`\\b(?:${words.join('|')})\\b`, 'i')
}

function escapeRe(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

/**
 * The meal planner's allergen alias groups, reused as extra evidence that a recipe
 * is not vegetarian or vegan: fish and shellfish (so "mussels", "scampi" and
 * "surimi" count even though MEAT and FISH above do not list them), and dairy and
 * egg (parmesan, halloumi, aioli...). Plural forms are matched (`s?`, `es?`).
 * The group's own safe forms (plant milks, "cream of tartar", "butter beans") are
 * blanked out before scanning, the same way the planner does.
 */
const aliasWords = (...groups: string[]): string[] =>
  groups.flatMap((g) => [g, ...(ALLERGEN_ALIASES[g] ?? [])]).map((w) => `${escapeRe(w)}(?:e?s)?`)
const ANIMAL_FISH_ALIAS = anyOf(aliasWords('fish', 'shellfish'))
const ANIMAL_DAIRY_EGG_ALIAS = anyOf(aliasWords('dairy', 'egg'))
const DAIRY_SAFE_PHRASES = new RegExp(`\\b(?:${ALLERGEN_SAFE_FORMS.dairy.phrases.map((p) => `${escapeRe(p)}s?`).join('|')})\\b`, 'gi')

const RE = {
  meat: anyOf([...MEAT, ...STOCK]),
  hiddenAnimal: anyOf(HIDDEN_ANIMAL),
  fish: anyOf(FISH),
  animal: anyOf([...ANIMAL_PRODUCTS, ...HIDDEN_ANIMAL]),
  vegetarianWord: /\b(?:vegetarian|meatless|veggie)\b/gi,
  veganWord: /\bvegan\b/gi,
  glutenFreeWord: /\bgluten[\s-]?free\b/gi,
  glutenWord: /\b(?:wheat|flour|bread|breadcrumbs?|panko|pasta|spaghetti|noodles?|macaroni|penne|rigatoni|fettuccine|linguine|lasagna|orzo|couscous|barley|rye|semolina|farro|bulgur|seitan|malt|soy sauce|tortillas?|crackers?|croutons?|biscuits?|pita|bagels?|buns?|pizza dough|pie crust|cake mix|beer|ramen|udon)\b/i,

  slowCooker: /\b(?:slow[\s-]?cooker|crock[\s-]?pot|slow[\s-]cook(?:ed|ing)?)\b/i,
  grill: /\b(?:grill|grilled|grilling|barbecue|barbecued|bbq|barbeque)\b/i,

  breakfastTitle: /\b(?:breakfast|brunch|pancakes?|waffles?|oatmeal|porridge|omelet+e?s?|scrambled|frittata|french toast|granola|muffins?|scones?|bagels?|crepes?|hash browns?|eggs?|quiche|cereal|smoothie bowl|overnight oats|benedict|shakshuka)\b/i,
  breakfastIngredient: /\b(?:pancake mix|oatmeal|rolled oats|old[\s-]fashioned oats|steel[\s-]cut oats|granola|maple syrup)\b/i,
  dessertTitle: /\b(?:banana bread|zucchini bread|pumpkin bread|coffee cake|cakes?|cookies?|brownies?|pies?|cobbler|pudding|ice cream|cheesecake|fudge|cupcakes?|frosting|icing|tarts?|custard|mousse|candy|truffles?|dessert|sorbet|gelato|macarons?|biscotti|crisp|crumble|popsicles?|donuts?|doughnuts?|blondies|meringue|sundae|shortbread|baklava|tiramisu|s'mores|trifle)\b/i,
  dessertSweet: /\b(?:cocoa|chocolate chips?|chocolate|vanilla extract|powdered sugar|confectioners'? sugar|frosting|icing|whipped cream|marshmallows?|sprinkles)\b/i,
  sugar: /\bsugar\b/i,
  snackTitle: /\b(?:snacks?|dips?|hummus|popcorn|trail mix|energy (?:bites|balls)|chips|granola bars?|nachos|guacamole|salsa|appetizers?|finger food|bites|pretzels?|jerky|bruschetta|deviled eggs?|crackers?|party mix|spread)\b/i,
  lunchTitle: /\b(?:sandwich(?:es)?|wraps?|salads?|soups?|panini|quesadillas?|sub|subs|blt|grilledcheese|lunch|burritos?|pita|bowls?|club|slaw)\b/i,
  dinnerTitle: /\b(?:dinner|casserole|roast|stew|chili|curry|stir[\s-]?fry|lasagna|steak|tacos?|burgers?|pot roast|meatloaf|pizza|enchiladas?|fajitas?|risotto|pasta|spaghetti|fettuccine|alfredo|noodles?|paella|jambalaya|gumbo|chops?|kebabs?|pot pie|shepherd'?s pie|stroganoff|pad thai|ramen|mac and cheese|macaroni|biryani|fried rice|meatballs?|schnitzel|bake)\b/i,
  pastaOrRice: /\b(?:pasta|spaghetti|penne|fettuccine|linguine|macaroni|rigatoni|lasagna|noodles?|rice|orzo|ziti|tortellini|ravioli|couscous|quinoa)\b/i,
  quickWord: /\b(?:quick|speedy|fast|easy)\b/i,
  minuteTitle: /\b(\d{1,2})[\s-]?(?:minute|min)s?\b/i,
  healthy: /\b(?:healthy|low[\s-]fat|low[\s-]cal(?:orie)?|nutritious|wholesome|skinny|clean[\s-]eating|light and healthy|heart[\s-]healthy|high[\s-]protein)\b/i,
  kid: /\b(?:kid[\s-]?friendly|kids?|children'?s?|family[\s-]friendly|picky eaters?|mac and cheese|macaroni and cheese|nuggets?|chicken tenders?|chicken fingers?|grilledcheese|grilled cheese|pb\s?(?:&|and)\s?j|peanut butter and jelly|hot dogs?|corn dogs?|fish sticks|pancakes?|waffles?|quesadillas?|pizza|spaghetti|meatballs?|french toast|sloppy joes?|tater tots?)\b/i,
  comfort: /\b(?:comfort|casserole|pot roast|meatloaf|pot pie|stew|chili|chicken noodle|mashed potatoes|lasagna|biscuits and gravy|shepherd'?s pie|chicken and dumplings|mac and cheese|macaroni and cheese|gumbo|stroganoff|fried chicken|pot luck|potluck|hearty)\b/i,
}

const HEALTHY_SKIP = /\b(?:high[\s-]protein)\b/i

/** A mention that is negated or hypothetical does not count as a claim. */
const NEGATED_BEFORE = /(?:\b(?:not|no|non|never|without|isn'?t|aren'?t|wasn'?t|nothing)\b[\s-]*(?:(?:a|really|strictly|quite|fully|entirely|100%)\s+)?|\b(?:for|make|making|made|into|as)\s+(?:a|an|it|this|them)?\s*|\bnot\s+(?:a\s+)?)$/i
const HYPOTHETICAL_AFTER = /^[\s-]*(?:version|option|variation|variant|adaptation|alternative|substitut|swap|friendly option|if\b|only\b if)/i

function hasClaim(text: string, wordRe: RegExp): boolean {
  const re = new RegExp(wordRe.source, 'gi')
  let m: RegExpExecArray | null
  while ((m = re.exec(text)) !== null) {
    const before = text.slice(Math.max(0, m.index - 30), m.index)
    const after = text.slice(m.index + m[0].length, m.index + m[0].length + 20)
    // "non-vegan" and "unvegan": the match starts after a negating prefix.
    if (/\b(?:non|un)-?$/i.test(before)) continue
    if (NEGATED_BEFORE.test(before)) continue
    if (HYPOTHETICAL_AFTER.test(after)) continue
    // "Vegan: no, uses fish sauce" / "vegan? no"
    if (/^\s*[:?-]\s*(?:no|nope|not)\b/i.test(after)) continue
    return true
  }
  return false
}

function containsGluten(text: string): boolean {
  // "gluten-free flour", "gluten free pasta", and flours that never contain gluten.
  const cleaned = text.replace(/gluten[\s-]?free\s+(?:[a-z-]+\s+)?[a-z-]+/gi, ' ').replace(/\b(?:almond|coconut|rice|corn|chickpea|tapioca|potato|buckwheat|cassava|oat)\s+flour\b/gi, ' ')
  return RE.glutenWord.test(cleaned)
}

function ingredientText(ing: NonNullable<TaggableRecipe['ingredients']>[number]): string {
  if (typeof ing === 'string') return ing
  return [ing.quantity, ing.unit, ing.item].filter(Boolean).join(' ')
}

function totalMinutes(r: TaggableRecipe): number | undefined {
  const total = durationToMinutes(r.totalTime)
  if (total !== undefined) return total
  const prep = durationToMinutes(r.prepTime)
  const cook = durationToMinutes(r.cookTime)
  // A prep time alone says nothing about how long the dish takes to cook.
  if (cook === undefined) return undefined
  return cook + (prep ?? 0)
}

/** Most lines, and most characters per line, that suggestTags reads (keeps it linear on huge input). */
const MAX_TAG_LINES = 500
const MAX_TAG_LINE_CHARS = 2000

function limited(list: unknown): string[] {
  if (!Array.isArray(list)) return []
  const out: string[] = []
  for (const item of list.slice(0, MAX_TAG_LINES)) {
    const text = typeof item === 'string' ? item : item && typeof item === 'object' ? ingredientText(item as { item?: string; quantity?: string; unit?: string }) : ''
    if (typeof text === 'string' && text.trim()) out.push(text.slice(0, MAX_TAG_LINE_CHARS))
  }
  return out
}

/**
 * Suggest tags from COMMON_RECIPE_TAGS, in that list's order. Never throws and
 * returns [] for an empty or malformed recipe. Reads at most 500 lines per list
 * and 2000 characters per line. The keyword rules are listed in README.md.
 */
export function suggestTags(recipe: TaggableRecipe): CommonRecipeTag[] {
  try {
    return suggestTagsUnsafe(recipe ?? {})
  } catch {
    return []
  }
}

function suggestTagsUnsafe(recipe: TaggableRecipe): CommonRecipeTag[] {
  const title = (typeof recipe.title === 'string' ? recipe.title : '').slice(0, MAX_TAG_LINE_CHARS)
  const ingredientLines = limited(recipe.ingredients)
  const steps = limited(recipe.steps)
  const keywords = limited(recipe.keywords).join(' ')

  const ingredientsRaw = ingredientLines.join('\n')
  // Remove plant based phrases so "almond milk" does not count as dairy.
  const ingredientsText = ingredientsRaw.replace(PLANT_PHRASES, ' ').replace(DAIRY_SAFE_PHRASES, ' ')
  const all = [title, ingredientsRaw, steps.join(' '), keywords].join('\n')
  const allLower = all.toLowerCase().replace(/grilled cheese/g, 'grilledcheese sandwich')
  const titleKeywords = `${title}\n${keywords}`
  const titleLower = titleKeywords.toLowerCase().replace(/grilled cheese/g, 'grilledcheese sandwich')

  const hasMeat = RE.meat.test(ingredientsText) || RE.meat.test(title)
  const hasFish = RE.fish.test(ingredientsText) || RE.fish.test(title)
  const out = new Set<CommonRecipeTag>()

  // Equipment
  if (RE.slowCooker.test(allLower)) out.add('Slow cooker')
  if (RE.grill.test(allLower)) out.add('Grill')

  // Course
  const isDessert =
    RE.dessertTitle.test(titleLower) ||
    (!hasMeat && !hasFish && RE.sugar.test(ingredientsRaw) && RE.dessertSweet.test(ingredientsRaw) && !/\b(?:chili|sauce|salad|soup|stew)\b/i.test(title))
  const isSnack = RE.snackTitle.test(titleLower)
  const explicitBreakfast = /\b(?:breakfast|brunch)\b/i.test(titleLower)

  if (isDessert) out.add('Dessert')
  if (isSnack) out.add('Snack')

  const breakfastByTitle = RE.breakfastTitle.test(titleLower)
  const breakfastByIngredients =
    RE.breakfastIngredient.test(ingredientsRaw) ||
    (/\beggs?\b/i.test(ingredientsRaw) && /\b(?:bacon|sausage|ham|hash browns?|toast)\b/i.test(ingredientsRaw) && !RE.pastaOrRice.test(ingredientsRaw))
  if (explicitBreakfast || (!isDessert && !isSnack && (breakfastByTitle || (breakfastByIngredients && !/\b(?:cookies?|bars?)\b/i.test(title))))) {
    out.add('Breakfast')
  }

  if (!isDessert && RE.lunchTitle.test(titleLower)) out.add('Lunch')
  if (/\blunch\b/i.test(titleLower)) out.add('Lunch')

  const mainDish = hasMeat || hasFish
  const dinnerByTitle = RE.dinnerTitle.test(titleLower)
  const pastaRiceMeat = RE.pastaOrRice.test(allLower) && mainDish
  const meatMain = mainDish && ingredientLines.length >= 3 && !isDessert && !isSnack && !out.has('Breakfast')
  if (/\bdinner\b/i.test(titleLower) || ((dinnerByTitle || pastaRiceMeat || meatMain) && !isDessert && !isSnack && !(out.has('Breakfast') && !dinnerByTitle))) {
    out.add('Dinner')
  }

  // Speed
  const minutes = totalMinutes(recipe)
  const minuteTitle = titleLower.match(RE.minuteTitle)
  if (
    (minutes !== undefined && minutes < 30) ||
    (minuteTitle && Number(minuteTitle[1]) < 30) ||
    /\b(?:quick|speedy)\b/i.test(title)
  ) {
    out.add('Quick')
  }

  // Diet. These are claims people rely on (they sit next to dietary restrictions in
  // the meal planner), so they are NEVER guessed from missing words. They are only
  // suggested when the recipe's own title or keywords say so, the mention is not
  // negated, and nothing in the ingredients or steps contradicts it. The UI leaves
  // them switched off until the user turns them on.
  const claimText = `${title}\n${keywords}`
  const bodyText = `${ingredientsText}\n${steps.join(' ').replace(PLANT_PHRASES, ' ').replace(DAIRY_SAFE_PHRASES, ' ')}`
  const contradictsVegetarian =
    RE.meat.test(bodyText) || RE.fish.test(bodyText) || RE.hiddenAnimal.test(bodyText) || RE.meat.test(title) || RE.fish.test(title) ||
    ANIMAL_FISH_ALIAS.test(bodyText) || ANIMAL_FISH_ALIAS.test(title)
  const contradictsVegan = contradictsVegetarian || RE.animal.test(bodyText) || ANIMAL_DAIRY_EGG_ALIAS.test(bodyText)
  const claimsVegan = hasClaim(claimText, RE.veganWord)
  const claimsVegetarian = claimsVegan || hasClaim(claimText, RE.vegetarianWord)
  if (claimsVegan && !contradictsVegan) {
    out.add('Vegan')
    out.add('Vegetarian')
  }
  if (claimsVegetarian && !contradictsVegetarian) out.add('Vegetarian')
  if (hasClaim(claimText, RE.glutenFreeWord) && !containsGluten(bodyText)) out.add('Gluten-free')

  // Character
  if (RE.healthy.test(allLower) && !(HEALTHY_SKIP.test(allLower) && !/\bhealthy\b/i.test(allLower))) out.add('Healthy')
  if (RE.kid.test(titleLower)) out.add('Kid-friendly')
  if (RE.comfort.test(titleLower) && !out.has('Snack')) out.add('Comfort food')

  return COMMON_RECIPE_TAGS.filter((t) => out.has(t))
}
