import { describe, it, expect } from 'vitest'
import { suggestTags, COMMON_RECIPE_TAGS, DIETARY_TAGS, isDietaryTag, parseRecipeText } from '../recipe-import'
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

  describe('dietary tags are never guessed', () => {
    const hasDiet = (out: string[]) => out.filter((t) => DIETARY_TAGS.includes(t as (typeof DIETARY_TAGS)[number]))

    it('a missing meat word is not evidence: salads and plain vegetable lists get no diet tag', () => {
      expect(hasDiet(tags({ title: 'Garden Salad', ingredients: ['1 head lettuce', '2 tomatoes', '1 cucumber'] }))).toEqual([])
      expect(hasDiet(tags({ title: 'Rice Bowl', ingredients: ['1 cup rice', '1 can beans', '1 onion'] }))).toEqual([])
    })

    it.each([
      ['sirloin', '1 lb sirloin steak tips'],
      ['hamburger', '1 lb hamburger meat'],
      ['chuck roast', '3 lb chuck roast'],
      ['OCR misread chicken', '2 chlcken breasts'],
      ['OCR misread butter', '2 tbsp buttcr'],
    ])('%s: no Vegetarian or Vegan', (_name, line) => {
      const out = tags({ title: 'Supper', ingredients: [line, '1 onion', '1 tbsp oil', '1 tsp salt'] })
      expect(hasDiet(out)).toEqual([])
    })

    it('a bare mention of vegan in the steps does not add Vegan or Vegetarian', () => {
      const out = tags({
        title: 'Chicken Soup',
        ingredients: ['1 chicken', '2 carrots', '1 onion'],
        steps: ['For a vegan version use tofu and vegetable broth.'],
      })
      expect(hasDiet(out)).toEqual([])
    })

    it('a mention of vegan in the steps does not count even with no meat words', () => {
      const out = tags({ title: 'Soup', ingredients: ['2 carrots', '1 onion', '4 cups water'], steps: ['Serve with a vegan topping.'] })
      expect(hasDiet(out)).toEqual([])
    })

    it.each(['Not Vegan', 'Non-vegan Brownies', 'Without vegan butter', 'Vegan version below'])(
      'negated or hypothetical title "%s" gets no diet tag',
      (title) => {
        expect(hasDiet(tags({ title, ingredients: ['1 cup flour', '1 cup sugar', '2 tbsp oil'] }))).toEqual([])
      }
    )

    it('"not vegan: uses fish sauce" in the keywords gets nothing', () => {
      const out = tags({
        title: 'Noodles',
        ingredients: ['8 oz noodles', '2 tbsp fish sauce', '1 lime'],
        keywords: ['not vegan: uses fish sauce'],
      })
      expect(hasDiet(out)).toEqual([])
    })

    it('a vegan title with meat or fish in the recipe is contradicted', () => {
      for (const ing of ['1 lb beef', '1 lb salmon', '2 tbsp fish sauce', '1 tbsp gelatin', '2 slices bacon', '1 lb sirloin', '1 lb hamburger']) {
        const out = tags({ title: 'Vegan Chili', ingredients: [ing, '1 can beans', '1 onion'] })
        expect(hasDiet(out)).toEqual([])
      }
    })

    it('a vegan title with dairy or egg is Vegetarian at most', () => {
      const out = tags({ title: 'Vegan Brownies', ingredients: ['1 cup flour', '2 eggs', '1 cup sugar'] })
      expect(out).toContain('Vegetarian')
      expect(out).not.toContain('Vegan')
    })

    it('a vegan title with no contradiction suggests Vegan and Vegetarian', () => {
      const out = tags({ title: 'Vegan Chickpea Curry', ingredients: ['1 can chickpeas', '1 can coconut milk', '2 tbsp curry paste'] })
      expect(out).toEqual(expect.arrayContaining(['Vegan', 'Vegetarian']))
    })

    it('plant based butter and milk names do not count as dairy for an explicit vegan recipe', () => {
      const out = tags({
        title: 'Vegan Peanut Noodles',
        ingredients: ['8 oz noodles', '3 tbsp peanut butter', '1/2 cup almond milk'],
      })
      expect(out).toContain('Vegan')
    })

    it('keywords from the source can claim Vegetarian when nothing contradicts it', () => {
      const out = tags({ title: 'Veggie Chili', ingredients: ['1 can kidney beans', '2 cups tomatoes'], keywords: ['Vegetarian'] })
      expect(out).toContain('Vegetarian')
      expect(out).not.toContain('Vegan')
    })

    it('meat in the steps contradicts a vegetarian claim', () => {
      const out = tags({ title: 'Vegetarian Stew', ingredients: ['2 carrots'], steps: ['Add the bacon.'] })
      expect(hasDiet(out)).toEqual([])
    })

    it('does not guess dietary tags when there are no ingredients and no claim', () => {
      expect(hasDiet(tags({ title: 'Mystery Dish', steps: ['Stir.'] }))).toEqual([])
    })

    it('exports the dietary tag set', () => {
      expect([...DIETARY_TAGS]).toEqual(['Vegetarian', 'Vegan', 'Gluten-free'])
      expect(isDietaryTag('vegan')).toBe(true)
      expect(isDietaryTag('Dinner')).toBe(false)
    })
  })

  describe('Gluten-free', () => {
    it('is not suggested without a claim', () => {
      expect(tags({ title: 'Rice Bowl', ingredients: ['1 cup rice', '1 egg', '1 tbsp oil'] })).not.toContain('Gluten-free')
    })
    it('is suggested for an explicit, un-negated claim with no gluten ingredient', () => {
      expect(tags({ title: 'Gluten-Free Brownies', ingredients: ['1 cup almond flour', '2 eggs', '1 cup sugar'] })).toContain('Gluten-free')
    })
    it.each(['Not Gluten-Free', 'Non gluten-free pasta bake', 'Gluten-free version below', 'Without gluten free flour'])(
      'negated "%s" does not get it',
      (title) => {
        expect(tags({ title, ingredients: ['1 cup rice', '1 egg'] })).not.toContain('Gluten-free')
      }
    )
    it('a gluten-free title with wheat flour or pasta in the ingredients is contradicted', () => {
      expect(tags({ title: 'Gluten-Free Muffins', ingredients: ['2 cups all-purpose flour', '1 egg'] })).not.toContain('Gluten-free')
      expect(tags({ title: 'Gluten-Free Dinner', ingredients: ['8 oz spaghetti', '1 jar sauce'] })).not.toContain('Gluten-free')
    })
    it('gluten free flour and pasta named as such are fine', () => {
      expect(tags({ title: 'Gluten-Free Pancakes', ingredients: ['1 cup gluten-free flour', '1 egg'] })).toContain('Gluten-free')
    })
  })

  it('meat, fish or meat stock never yields diet tags', () => {
    for (const ing of ['1 lb salmon', '2 slices bacon', '2 cups chicken broth']) {
      const out = tags({ title: 'Plate', ingredients: [ing, '1 onion', '1 tbsp oil'] })
      expect(out).not.toContain('Vegetarian')
      expect(out).not.toContain('Vegan')
    }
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
    expect(out).not.toContain('Vegetarian')
  })
})
