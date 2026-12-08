import type { PlannerPantryItem, PlannerRecipe } from '../../meal-planner'

/** Realistic recipes: free-text ingredient lines as the mobile app stores them. */
export const RECIPES: PlannerRecipe[] = [
  {
    id: 'chicken-tikka', title: 'Chicken tikka masala', servings: 4, prepMinutes: 45, tags: ['dinner', 'indian', 'chicken'], favorite: true,
    ingredients: ['1.5 lb boneless chicken thighs, cubed', '1 cup plain yogurt', '2 tbsp garam masala', '1 can (14 oz) crushed tomatoes', '1 cup heavy cream', '3 cloves garlic, minced', '1 onion, diced', 'salt to taste'],
  },
  {
    id: 'spaghetti-bolognese', title: 'Spaghetti bolognese', servings: 4, prepMinutes: 50, tags: ['dinner', 'italian', 'beef'], rating: 4,
    ingredients: ['1 lb ground beef', '12 oz spaghetti', '1 can (28 oz) crushed tomatoes', '1 onion, finely chopped', '2 cloves garlic', '1 carrot, grated', '2 tbsp olive oil', 'salt and pepper'],
  },
  {
    id: 'veggie-stir-fry', title: 'Veggie tofu stir fry', servings: 3, prepMinutes: 25, tags: ['dinner', 'asian', 'vegetarian', 'vegan', 'quick'],
    ingredients: ['14 oz firm tofu, cubed', '2 cups broccoli florets', '1 red bell pepper, sliced', '3 tbsp soy sauce', '1 tbsp sesame oil', '1 tbsp fresh ginger, grated', '2 cups cooked rice', '2 scallions'],
  },
  {
    id: 'black-bean-tacos', title: 'Black bean tacos', servings: 4, prepMinutes: 20, tags: ['dinner', 'mexican', 'vegetarian', 'quick'],
    ingredients: ['2 cans (15 oz) black beans, drained', '8 corn tortillas', '1 avocado', '1 lime, juiced', '1 tsp ground cumin', '1/2 cup salsa', '1/4 cup cilantro, chopped', '1 cup shredded cheddar'],
  },
  {
    id: 'salmon-rice', title: 'Teriyaki salmon with rice', servings: 2, prepMinutes: 30, tags: ['dinner', 'asian', 'fish', 'dairy-free'], rating: 5,
    ingredients: ['2 salmon fillets', '1/4 cup teriyaki sauce', '1 cup jasmine rice', '2 cups broccoli', '1 tsp sesame seeds, optional'],
  },
  {
    id: 'mushroom-risotto', title: 'Mushroom risotto', servings: 4, prepMinutes: 55, tags: ['dinner', 'italian', 'vegetarian', 'gluten-free'],
    ingredients: ['1.5 cups arborio rice', '8 oz cremini mushrooms, sliced', '4 cups vegetable broth', '1/2 cup white wine', '1/2 cup grated parmesan', '1 shallot, minced', '2 tbsp butter'],
  },
  {
    id: 'lentil-soup', title: 'Red lentil soup', servings: 6, prepMinutes: 35, tags: ['dinner', 'lunch', 'soup', 'vegan', 'vegetarian', 'gluten-free'],
    ingredients: ['1 1/2 cups red lentils', '1 onion, diced', '2 carrots, diced', '3 cloves garlic', '1 tsp ground cumin', '6 cups vegetable broth', '1 lemon, juiced', '2 tbsp olive oil'],
  },
  {
    id: 'chicken-caesar', title: 'Chicken caesar salad', servings: 2, prepMinutes: 25, tags: ['lunch', 'dinner', 'salad', 'chicken'],
    ingredients: ['2 chicken breasts', '1 head romaine lettuce', '1/2 cup caesar dressing', '1/4 cup parmesan, shaved', '1 cup croutons'],
  },
  {
    id: 'pancakes', title: 'Buttermilk pancakes', servings: 4, prepMinutes: 25, tags: ['breakfast', 'vegetarian'], favorite: true,
    ingredients: ['2 cups all-purpose flour', '2 tbsp sugar', '2 tsp baking powder', '1 1/2 cups buttermilk', '2 eggs', '3 tbsp melted butter', 'maple syrup, for serving'],
  },
  {
    id: 'overnight-oats', title: 'Overnight oats', servings: 1, prepMinutes: 5, tags: ['breakfast', 'vegetarian', 'quick'],
    ingredients: ['1/2 cup rolled oats', '1/2 cup milk', '1/4 cup greek yogurt', '1 tbsp honey', '1/2 cup blueberries'],
  },
  {
    id: 'veggie-omelette', title: 'Veggie omelette', servings: 1, prepMinutes: 10, tags: ['breakfast', 'vegetarian', 'quick', 'gluten-free'],
    ingredients: ['3 eggs', '1/4 cup shredded cheddar', '1/2 cup spinach', '1/4 red onion, diced', '1 tbsp butter'],
  },
  {
    id: 'grilled-cheese', title: 'Grilled cheese and tomato soup', servings: 2, prepMinutes: 20, tags: ['lunch', 'vegetarian', 'quick'],
    ingredients: ['4 slices sourdough bread', '4 slices cheddar cheese', '2 tbsp butter', '1 can (14 oz) tomato soup'],
  },
  {
    id: 'peanut-noodles', title: 'Peanut noodles', servings: 3, prepMinutes: 20, tags: ['lunch', 'dinner', 'asian', 'vegan', 'vegetarian', 'quick'],
    ingredients: ['8 oz rice noodles', '1/3 cup peanut butter', '2 tbsp soy sauce', '1 tbsp lime juice', '1 cucumber, sliced', '1/4 cup roasted peanuts'],
  },
  {
    id: 'beef-chili', title: 'Beef and bean chili', servings: 6, prepMinutes: 90, tags: ['dinner', 'beef', 'gluten-free'],
    ingredients: ['1.5 lb ground beef', '1 can (15 oz) kidney beans', '1 can (28 oz) diced tomatoes', '1 onion, diced', '2 tbsp chili powder', '1 tsp ground cumin', '2 cloves garlic'],
  },
  {
    id: 'shakshuka', title: 'Shakshuka', servings: 3, prepMinutes: 30, tags: ['breakfast', 'dinner', 'vegetarian', 'gluten-free'],
    ingredients: ['6 eggs', '1 can (28 oz) crushed tomatoes', '1 red bell pepper, diced', '1 onion, diced', '2 tsp paprika', '1 tsp ground cumin', 'fresh parsley, for garnish'],
  },
  {
    id: 'fish-tacos', title: 'Fish tacos', servings: 4, prepMinutes: 30, tags: ['dinner', 'mexican', 'fish'],
    ingredients: ['1 lb cod fillets', '8 corn tortillas', '2 cups shredded cabbage', '1 lime, juiced', '1/2 cup sour cream', '1 tsp chili powder'],
  },
  {
    id: 'margherita-pizza', title: 'Margherita pizza', servings: 2, prepMinutes: 60, tags: ['dinner', 'italian', 'vegetarian'],
    ingredients: ['1 lb pizza dough', '1/2 cup tomato sauce', '8 oz fresh mozzarella', 'fresh basil leaves', '1 tbsp olive oil'],
  },
  {
    id: 'mystery-box', title: 'Pantry clear-out (bad lines)', servings: 2, prepMinutes: 15, tags: ['dinner'],
    ingredients: ['1 lb and 4 oz', '', '   ', '2 cups rice', '!!!'],
  },
  {
    id: 'plain-toast', title: 'Toast and jam', servings: 1, tags: [],
    ingredients: ['2 slices bread', '1 tbsp jam', '1 tsp butter'],
  },
  {
    id: 'egg-fried-rice', title: 'Egg fried rice', servings: 3, prepMinutes: 15, tags: ['dinner', 'lunch', 'asian', 'vegetarian', 'quick'],
    ingredients: ['3 cups cooked rice', '3 eggs', '1 cup frozen peas and carrots', '2 tbsp soy sauce', '2 scallions, sliced', '1 tbsp sesame oil'],
  },
]

export const PANTRY: PlannerPantryItem[] = [
  { name: 'Eggs', expiresOn: '2026-12-10' },
  { name: 'Rice' },
  { name: 'Soy sauce' },
  { name: 'Olive oil' },
  { name: 'Salt' },
  { name: 'Butter', expiresOn: '2026-12-20' },
  { name: 'Spinach', expiresOn: '2026-12-09' },
  { name: 'Cheddar cheese', expiresOn: '2026-12-25' },
  { name: 'Ground cumin' },
  { name: 'Onions' },
  { name: 'Garlic' },
  { name: 'Milk', expiresOn: '2026-12-08' },
]

/** Small deterministic generator for fixtures (not the planner's PRNG). */
function lcg(seed: number): () => number {
  let s = seed >>> 0
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0
    return s / 4294967296
  }
}

const PROTEINS = ['chicken thighs', 'ground beef', 'salmon fillets', 'firm tofu', 'pork loin', 'shrimp', 'chickpeas', 'black beans', 'lentils', 'eggs', 'turkey breast', 'cod fillets']
const VEG = ['broccoli', 'carrots', 'bell pepper', 'zucchini', 'spinach', 'mushrooms', 'cauliflower', 'green beans', 'sweet potato', 'kale', 'cabbage', 'corn', 'peas', 'tomatoes', 'eggplant', 'celery']
const STAPLES = ['salt', 'black pepper', 'olive oil', 'garlic', 'onion', 'soy sauce', 'rice', 'pasta', 'flour', 'butter', 'chicken broth', 'lemon juice', 'cumin', 'paprika', 'cheddar', 'yogurt']
const TAGS = ['italian', 'mexican', 'asian', 'indian', 'american', 'mediterranean', 'soup', 'salad', 'bowl', 'bake']
const MEAL = ['dinner', 'dinner', 'dinner', 'lunch', 'breakfast']
const UNITS = ['cup', 'cups', 'tbsp', 'tsp', 'oz', 'lb', 'g', 'can', 'clove', '']
const NOTES = ['optional', 'for serving', 'or substitute', 'divided', 'room temperature', 'such as']
const NON_MEAL = ['dessert', 'Side', 'drink', 'Side Dish', 'DESSERT', 'Appetizer', 'dip', 'Smoothie', 'cocktail']

/** `count` generated recipes with 6 to 11 lines each, mixed units and some ugly lines. */
export function generateRecipes(count: number, seed = 1): PlannerRecipe[] {
  const rnd = lcg(seed)
  const pick = <T,>(list: readonly T[]): T => list[Math.floor(rnd() * list.length)]
  const out: PlannerRecipe[] = []
  for (let i = 0; i < count; i++) {
    const lines: string[] = []
    const n = 6 + Math.floor(rnd() * 6)
    lines.push(`${1 + Math.floor(rnd() * 3)} lb ${pick(PROTEINS)}, cut up`)
    for (let k = 1; k < n; k++) {
      const pool = rnd() < 0.5 ? VEG : STAPLES
      const unit = pick(UNITS)
      const amount = pick(['1', '2', '1/2', '1 1/2', '3', '1/4'])
      lines.push(`${amount} ${unit} ${pick(pool)}${rnd() < 0.3 ? ', chopped' : ''}`.replace(/\s+/g, ' '))
    }
    if (rnd() < 0.05) lines.push('to taste')
    // Notes and "or" alternatives: an ingredient can hide in them.
    if (rnd() < 0.4) lines.push(`2 tbsp ${pick(STAPLES)} or ${pick(VEG)}`)
    if (rnd() < 0.3) lines.push(`1 cup ${pick(VEG)} (${pick(VEG)} or ${pick(STAPLES)})`)
    if (rnd() < 0.3) lines.push(`${pick(['1', '2'])} ${pick(STAPLES)}, ${pick(NOTES)} ${pick(VEG)}`)
    const tags = rnd() < 0.08 ? [pick(NON_MEAL)] : [pick(MEAL), pick(TAGS)]
    if (rnd() < 0.3) tags.push(pick(['vegetarian', 'Gluten Free', 'gluten_free']))
    out.push({
      id: `gen-${String(i).padStart(4, '0')}`,
      title: `Generated recipe ${i}`,
      ingredients: lines,
      servings: 2 + Math.floor(rnd() * 5),
      tags,
      prepMinutes: rnd() < 0.8 ? 10 + Math.floor(rnd() * 80) : null,
      favorite: rnd() < 0.1,
      rating: rnd() < 0.4 ? 1 + Math.floor(rnd() * 5) : null,
    })
  }
  return out
}

export function generatePantry(count: number, seed = 7): PlannerPantryItem[] {
  const rnd = lcg(seed)
  const names = [...VEG, ...STAPLES, ...PROTEINS]
  const out: PlannerPantryItem[] = []
  for (let i = 0; i < count; i++) {
    const name = names[Math.floor(rnd() * names.length)]
    out.push({ name, expiresOn: rnd() < 0.4 ? `2026-12-${String(8 + Math.floor(rnd() * 20)).padStart(2, '0')}` : null })
  }
  return out
}
