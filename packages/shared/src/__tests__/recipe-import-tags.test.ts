import { describe, it, expect } from 'vitest'
import { suggestTags, COMMON_RECIPE_TAGS, parseRecipeText } from '../recipe-import'
import { RECIPE_FIXTURES } from './fixtures/recipe-text'

const tags = (r: Parameters<typeof suggestTags>[0]) => suggestTags(r)

describe('suggestTags', () => {
  it('only ever returns tags from the common list, in list order', () => {
    for (const fx of RECIPE_FIXTURES) {
      const p = parseRecipeText(fx.text)
      const out = tags(p)
      for (const t of out) expect(COMMON_RECIPE_TAGS).toContain(t)
      const order = out.map((t) => COMMON_RECIPE_TAGS.indexOf(t))
      expect([...order].sort((a, b) => a - b)).toEqual(order)
      expect(new Set(out).size).toBe(out.length)
    }
  })

  it('returns an empty list for an empty recipe', () => {
    expect(tags({})).toEqual([])
    expect(tags({ title: '', ingredients: [], steps: [] })).toEqual([])
  })

  it('pasta plus meat is Dinner', () => {
    const out = tags({
      title: 'Spaghetti Bolognese',
      ingredients: ['1 lb ground beef', '12 oz spaghetti', '1 jar tomato sauce'],
      steps: ['Brown the beef.', 'Boil the pasta.'],
    })
    expect(out).toContain('Dinner')
    expect(out).not.toContain('Vegetarian')
  })

  it('rice plus meat is Dinner even without a dinner word in the title', () => {
    expect(tags({ title: 'Chicken and Rice', ingredients: ['2 chicken breasts', '1 cup rice'] })).toContain('Dinner')
  })

  it.each([
    ['Fluffy Pancakes', ['2 cups flour', '2 eggs', '1 cup milk']],
    ['Creamy Oatmeal', ['1 cup rolled oats', '2 cups milk']],
    ['Scrambled Eggs', ['4 eggs', '1 tbsp butter']],
  ])('%s is Breakfast', (title, ingredients) => {
    expect(tags({ title, ingredients })).toContain('Breakfast')
  })

  it('eggs inside a cake do not make it Breakfast, it is Dessert', () => {
    const out = tags({
      title: 'Vanilla Cake',
      ingredients: ['3 eggs', '2 cups flour', '1 cup sugar', '1 tsp vanilla extract'],
    })
    expect(out).toContain('Dessert')
    expect(out).not.toContain('Breakfast')
  })

  it('oatmeal cookies are Dessert, not Breakfast', () => {
    const out = tags({ title: 'Oatmeal Cookies', ingredients: ['2 cups rolled oats', '1 cup sugar', '1 egg'] })
    expect(out).toContain('Dessert')
    expect(out).not.toContain('Breakfast')
  })

  it('no meat or fish gives Vegetarian', () => {
    const out = tags({ title: 'Garden Salad', ingredients: ['1 head lettuce', '2 tomatoes', '1 cucumber'] })
    expect(out).toContain('Vegetarian')
  })

  it('meat, fish or meat stock blocks Vegetarian and Vegan', () => {
    for (const ing of ['1 lb salmon', '2 slices bacon', '2 cups chicken broth']) {
      const out = tags({ title: 'Plate', ingredients: [ing, '1 onion', '1 tbsp oil'] })
      expect(out).not.toContain('Vegetarian')
      expect(out).not.toContain('Vegan')
    }
  })

  it('Vegan needs the ingredients to be free of animal products', () => {
    const vegan = tags({ title: 'Chickpea Curry', ingredients: ['1 can chickpeas', '1 can coconut milk', '2 tbsp curry paste'] })
    expect(vegan).toEqual(expect.arrayContaining(['Vegetarian', 'Vegan']))
    const dairy = tags({ title: 'Chickpea Curry', ingredients: ['1 can chickpeas', '1 cup yogurt', '2 tbsp curry paste'] })
    expect(dairy).toContain('Vegetarian')
    expect(dairy).not.toContain('Vegan')
  })

  it('plant based butter and milk names do not count as dairy', () => {
    const out = tags({
      title: 'Peanut Noodles',
      ingredients: ['8 oz noodles', '3 tbsp peanut butter', '1/2 cup almond milk'],
    })
    expect(out).toContain('Vegan')
  })

  it('does not guess dietary tags when there are no ingredients', () => {
    const out = tags({ title: 'Mystery Dish', steps: ['Stir.'] })
    expect(out).not.toContain('Vegetarian')
    expect(out).not.toContain('Vegan')
  })

  it('Gluten-free only when the text says so', () => {
    expect(tags({ title: 'Rice Bowl', ingredients: ['1 cup rice', '1 egg', '1 tbsp oil'] })).not.toContain('Gluten-free')
    expect(tags({ title: 'Gluten-Free Brownies', ingredients: ['1 cup almond flour', '2 eggs', '1 cup sugar'] })).toContain('Gluten-free')
  })

  it('total time under 30 minutes is Quick', () => {
    expect(tags({ title: 'Stir Fry', ingredients: ['1 onion'], prepTime: '10 minutes', cookTime: '15 minutes' })).toContain('Quick')
    expect(tags({ title: 'Stew', ingredients: ['1 onion'], prepTime: '10 minutes', cookTime: '2 hours' })).not.toContain('Quick')
    expect(tags({ title: 'Soup', ingredients: ['1 onion'], totalTime: '25 min' })).toContain('Quick')
    expect(tags({ title: 'Soup', ingredients: ['1 onion'], totalTime: 45 })).not.toContain('Quick')
  })

  it('prep time alone is not enough for Quick', () => {
    expect(tags({ title: 'Roast', ingredients: ['1 roast'], prepTime: '10 minutes' })).not.toContain('Quick')
  })

  it('"15 minute" in the title is Quick', () => {
    expect(tags({ title: '15-Minute Tomato Pasta' })).toContain('Quick')
  })

  it('slow cooker and crockpot', () => {
    expect(tags({ title: 'Slow Cooker Chili', ingredients: ['1 lb beef'] })).toContain('Slow cooker')
    expect(tags({ title: 'Pulled Pork', steps: ['Place everything in the crockpot on low.'] })).toContain('Slow cooker')
    expect(tags({ title: 'Pulled Pork', steps: ['Place in the Crock-Pot.'] })).toContain('Slow cooker')
  })

  it('grill, but not grilled cheese made in a pan', () => {
    expect(tags({ title: 'Burgers', steps: ['Preheat the grill to high.'] })).toContain('Grill')
    expect(tags({ title: 'Grilled Cheese', ingredients: ['2 slices bread', '2 slices cheddar'] })).not.toContain('Grill')
  })

  it('snack words', () => {
    expect(tags({ title: 'Hummus Dip', ingredients: ['1 can chickpeas'] })).toContain('Snack')
  })

  it('soup and sandwiches are Lunch', () => {
    expect(tags({ title: 'Turkey Sandwich', ingredients: ['2 slices bread', '4 slices turkey'] })).toContain('Lunch')
  })

  it('casserole and stew are Comfort food', () => {
    expect(tags({ title: 'Chicken Casserole', ingredients: ['2 chicken breasts'] })).toContain('Comfort food')
  })

  it('explicit healthy and kid wording', () => {
    expect(tags({ title: 'Healthy Quinoa Bowl', ingredients: ['1 cup quinoa'] })).toContain('Healthy')
    expect(tags({ title: 'Mac and Cheese', ingredients: ['8 oz macaroni', '2 cups cheddar'] })).toContain('Kid-friendly')
  })

  it('accepts structured ingredients and site keywords', () => {
    const out = tags({
      title: 'Veggie Chili',
      ingredients: [
        { item: 'kidney beans', quantity: '1', unit: 'cans' },
        { item: 'tomatoes', quantity: '2', unit: 'cups' },
      ],
      keywords: ['Dinner', 'vegan'],
    })
    expect(out).toContain('Vegan')
  })

  it('end to end: parse a fixture and suggest tags', () => {
    const fx = RECIPE_FIXTURES.find((f) => f.expect.title === 'Classic Banana Pancakes')!
    const out = tags(parseRecipeText(fx.text))
    expect(out).toContain('Breakfast')
    expect(out).toContain('Vegetarian')
  })
})
