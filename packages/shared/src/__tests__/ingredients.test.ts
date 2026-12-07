import { describe, expect, it } from 'vitest'
import {
  addMeasure,
  canonicalUnit,
  convertQuantity,
  formatIngredient,
  formatQuantity,
  ingredientKey,
  mergeQuantities,
  normalizeIngredientName,
  parseIngredientLine,
  parseRecipeIngredient,
  singularizeWord,
  unitFamily,
  type CanonicalUnit,
  type Measure,
  type ParsedIngredient,
} from '../ingredients'
// The package entry point re-exports the module.
import * as shared from '../index'

type Expected = Partial<Omit<ParsedIngredient, 'raw'>>

/** [line, expected fields]. note is matched exactly when given; omitted notes must be absent when `note: undefined` is set. */
const PARSE_CASES: Array<[string, Expected]> = [
  // Plain quantities and units
  ['2 cups all-purpose flour', { quantity: 2, unit: 'cup', item: 'all-purpose flour' }],
  ['1 cup sugar', { quantity: 1, unit: 'cup', item: 'sugar', note: undefined }],
  ['1 tsp vanilla extract', { quantity: 1, unit: 'tsp', item: 'vanilla extract' }],
  ['2 Tbsp. soy sauce', { quantity: 2, unit: 'tbsp', item: 'soy sauce' }],
  ['1 T butter', { quantity: 1, unit: 'tbsp', item: 'butter' }],
  ['1 t salt', { quantity: 1, unit: 'tsp', item: 'salt' }],
  ['3 TABLESPOONS honey', { quantity: 3, unit: 'tbsp', item: 'honey' }],
  ['1 c. milk', { quantity: 1, unit: 'cup', item: 'milk' }],
  ['8 oz. cream cheese, softened', { quantity: 8, unit: 'oz', item: 'cream cheese', note: 'softened' }],
  ['1 fl oz vodka', { quantity: 1, unit: 'fl oz', item: 'vodka' }],
  ['2 fl. oz. lime juice', { quantity: 2, unit: 'fl oz', item: 'lime juice' }],
  ['1 lb ground beef', { quantity: 1, unit: 'lb', item: 'ground beef', note: undefined }],
  ['2 pounds russet potatoes', { quantity: 2, unit: 'lb', item: 'russet potatoes' }],
  ['400g spaghetti', { quantity: 400, unit: 'g', item: 'spaghetti' }],
  ['250 ml coconut milk', { quantity: 250, unit: 'ml', item: 'coconut milk' }],
  ['1 l chicken stock', { quantity: 1, unit: 'l', item: 'chicken stock' }],
  ['2 litres water', { quantity: 2, unit: 'l', item: 'water' }],
  ['1.5kg lamb shoulder', { quantity: 1.5, unit: 'kg', item: 'lamb shoulder' }],
  ['1 pint heavy cream', { quantity: 1, unit: 'pint', item: 'heavy cream' }],
  ['2 quarts vegetable broth', { quantity: 2, unit: 'quart', item: 'vegetable broth' }],
  ['1 gallon whole milk', { quantity: 1, unit: 'gallon', item: 'whole milk' }],
  ['1 stick butter', { quantity: 1, unit: 'stick', item: 'butter' }],
  ['1 bunch cilantro', { quantity: 1, unit: 'bunch', item: 'cilantro' }],
  ['1 head garlic', { quantity: 1, unit: 'head', item: 'garlic' }],
  ['2 sprigs thyme', { quantity: 2, unit: 'sprig', item: 'thyme' }],
  ['4 slices bacon', { quantity: 4, unit: 'slice', item: 'bacon' }],
  ['1 jar marinara sauce', { quantity: 1, unit: 'jar', item: 'marinara sauce' }],
  ['1 pkg active dry yeast', { quantity: 1, unit: 'package', item: 'active dry yeast' }],
  ['2 pieces star anise', { quantity: 2, unit: 'piece', item: 'star anise' }],
  ['1 dash hot sauce', { quantity: 1, unit: 'dash', item: 'hot sauce' }],
  ['2 cups of rice', { quantity: 2, unit: 'cup', item: 'rice' }],

  // Fractions, mixed numbers, decimals, words
  ['1/2 cup milk', { quantity: 0.5, unit: 'cup', item: 'milk' }],
  ['½ tsp salt', { quantity: 0.5, unit: 'tsp', item: 'salt' }],
  ['¼ cup maple syrup', { quantity: 0.25, unit: 'cup', item: 'maple syrup' }],
  ['¾ cup buttermilk', { quantity: 0.75, unit: 'cup', item: 'buttermilk' }],
  ['⅓ cup olive oil', { quantity: 1 / 3, unit: 'cup', item: 'olive oil' }],
  ['⅔ cup brown sugar', { quantity: 2 / 3, unit: 'cup', item: 'brown sugar' }],
  ['⅛ tsp cayenne', { quantity: 0.125, unit: 'tsp', item: 'cayenne' }],
  ['1½ tbsp fish sauce', { quantity: 1.5, unit: 'tbsp', item: 'fish sauce' }],
  ['1 ½ cups water', { quantity: 1.5, unit: 'cup', item: 'water' }],
  ['1 1/2 cups milk', { quantity: 1.5, unit: 'cup', item: 'milk' }],
  ['1-1/2 cups milk', { quantity: 1.5, unit: 'cup', item: 'milk' }],
  ['2 3/4 cups bread flour', { quantity: 2.75, unit: 'cup', item: 'bread flour' }],
  ['0.75 cup yogurt', { quantity: 0.75, unit: 'cup', item: 'yogurt' }],
  ['.5 cup milk', { quantity: 0.5, unit: 'cup', item: 'milk' }],
  ['1,5 kg potatoes', { quantity: 1.5, unit: 'kg', item: 'potatoes' }],
  ['1,000 g flour', { quantity: 1000, unit: 'g', item: 'flour' }],
  ['one onion', { quantity: 1, unit: null, item: 'onion' }],
  ['two cans chickpeas', { quantity: 2, unit: 'can', item: 'chickpeas' }],
  ['half a cup sugar', { quantity: 0.5, unit: 'cup', item: 'sugar' }],
  ['a pinch of salt', { quantity: 1, unit: 'pinch', item: 'salt' }],
  ['Pinch of nutmeg', { quantity: 1, unit: 'pinch', item: 'nutmeg' }],
  ['a handful of spinach', { quantity: 1, unit: 'handful', item: 'spinach' }],
  ['a couple of bay leaves', { quantity: 2, unit: null, item: 'bay leaves' }],
  ['1 dozen eggs', { quantity: 12, unit: null, item: 'eggs' }],
  ['a dozen clams', { quantity: 12, unit: null, item: 'clams' }],

  // Ranges: lower bound, upper in quantityMax, text in note
  ['2-3 cloves garlic, minced', { quantity: 2, quantityMax: 3, unit: 'clove', item: 'garlic', note: '2-3, minced' }],
  ['2 to 3 tbsp lemon juice', { quantity: 2, quantityMax: 3, unit: 'tbsp', item: 'lemon juice', note: '2 to 3' }],
  ['3 or 4 carrots', { quantity: 3, quantityMax: 4, unit: null, item: 'carrots' }],
  ['½-1 tsp chili flakes', { quantity: 0.5, quantityMax: 1, unit: 'tsp', item: 'chili flakes' }],
  ['1–2 jalapeños, seeded', { quantity: 1, quantityMax: 2, unit: null, item: 'jalapeños' }],

  // Packs multiply out
  ['2 (14 oz) cans diced tomatoes, drained', { quantity: 28, unit: 'oz', item: 'tomatoes', note: '2 (14 oz) cans, diced, drained' }],
  ['(14 oz) can tomatoes', { quantity: 14, unit: 'oz', item: 'tomatoes' }],
  ['1 (15-ounce) can black beans, rinsed', { quantity: 15, unit: 'oz', item: 'black beans' }],
  ['1 14-oz can coconut milk', { quantity: 14, unit: 'oz', item: 'coconut milk', note: '1 14-oz can' }],
  ['One 28-ounce can whole tomatoes', { quantity: 28, unit: 'oz', item: 'whole tomatoes' }],
  ['1 can (14 oz) coconut milk', { quantity: 14, unit: 'oz', item: 'coconut milk', note: '1 can (14 oz)' }],
  ['2 x 400g tins chopped tomatoes', { quantity: 800, unit: 'g', item: 'tomatoes' }],
  ['2 (8 oz) packages cream cheese', { quantity: 16, unit: 'oz', item: 'cream cheese' }],
  ['2-3 (14 oz) cans beans', { quantity: 28, quantityMax: 42, unit: 'oz', item: 'beans' }],
  ['1 cup plus 2 tbsp sugar', { quantity: 1.125, unit: 'cup', item: 'sugar' }],

  // Prep words, descriptors, notes
  ['1 large onion, finely chopped', { quantity: 1, unit: null, item: 'onion', note: 'large, finely chopped' }],
  ['2 large eggs, beaten', { quantity: 2, item: 'eggs', note: 'large, beaten' }],
  ['1 lb boneless skinless chicken breasts, cut into 1-inch pieces', { quantity: 1, unit: 'lb', item: 'chicken breasts', note: 'boneless skinless, cut into 1-inch pieces' }],
  ['2 bone-in chicken thighs', { quantity: 2, item: 'chicken thighs', note: 'bone-in' }],
  ['1/4 cup chopped fresh parsley', { quantity: 0.25, unit: 'cup', item: 'parsley', note: 'chopped fresh' }],
  ['1 cup packed brown sugar', { quantity: 1, unit: 'cup', item: 'brown sugar', note: 'packed' }],
  ['1/2 cup butter, melted and cooled', { quantity: 0.5, unit: 'cup', item: 'butter', note: 'melted and cooled' }],
  ['1 1/2 tsp ground cumin', { quantity: 1.5, unit: 'tsp', item: 'cumin', note: 'ground' }],
  ['3 cups grated parmesan cheese, divided', { quantity: 3, unit: 'cup', item: 'parmesan cheese', note: 'grated, divided' }],
  ['2 medium zucchini, sliced', { quantity: 2, item: 'zucchini', note: 'medium, sliced' }],
  ['1 heaping tbsp cocoa powder', { quantity: 1, unit: 'tbsp', item: 'cocoa powder', note: 'heaping' }],
  ['1 (2-inch) piece ginger, grated', { quantity: 1, unit: 'piece', item: 'ginger', note: '2-inch, grated' }],
  ['1 cup rice (long grain)', { quantity: 1, unit: 'cup', item: 'rice', note: 'long grain' }],
  ['2 tablespoons butter or margarine, softened', { quantity: 2, unit: 'tbsp', item: 'butter', note: 'or margarine, softened' }],
  ['3 garlic cloves, minced', { quantity: 3, unit: 'clove', item: 'garlic', note: 'minced' }],
  ['2 celery stalks', { quantity: 2, unit: 'stalk', item: 'celery' }],
  ['1 tsp whole cloves', { quantity: 1, unit: 'tsp', item: 'whole cloves' }],
  ['Juice of 1 lemon', { quantity: 1, unit: null, item: 'lemon', note: 'juice' }],
  ['zest and juice of 2 limes', { quantity: 2, item: 'limes', note: 'zest and juice' }],
  ['about 2 cups broccoli florets', { quantity: 2, unit: 'cup', item: 'broccoli florets', note: 'about' }],

  // No quantity, to taste, optional, for serving
  ['Salt and pepper to taste', { quantity: null, unit: null, item: 'salt and pepper', note: 'to taste' }],
  ['salt', { quantity: null, unit: null, item: 'salt', note: undefined }],
  ['Freshly ground black pepper', { quantity: null, item: 'black pepper', note: 'freshly ground' }],
  ['fresh parsley, for garnish (optional)', { quantity: null, item: 'parsley', optional: true }],
  ['1/2 cup walnuts (optional)', { quantity: 0.5, unit: 'cup', item: 'walnuts', note: 'optional', optional: true }],
  ['Optional: 1 tsp chili flakes', { optional: true }],
  ['Lime wedges, for serving', { quantity: null, item: 'lime wedges', note: 'for serving' }],
  ['Olive oil for frying', { quantity: null, item: 'olive oil', note: 'for frying' }],
  ['cooking spray', { quantity: null, item: 'cooking spray' }],
  ['1 cup half-and-half', { quantity: 1, unit: 'cup', item: 'half-and-half' }],
  ['half-and-half', { quantity: null, item: 'half-and-half' }],

  // Many cuisines
  ['2 tbsp gochujang', { quantity: 2, unit: 'tbsp', item: 'gochujang' }],
  ['1 tbsp garam masala', { quantity: 1, unit: 'tbsp', item: 'garam masala' }],
  ['200 g paneer, cubed', { quantity: 200, unit: 'g', item: 'paneer', note: 'cubed' }],
  ['1 cup basmati rice, rinsed', { quantity: 1, unit: 'cup', item: 'basmati rice', note: 'rinsed' }],
  ['2 tsp toasted sesame oil', { quantity: 2, unit: 'tsp', item: 'toasted sesame oil' }],
  ['3 corn tortillas', { quantity: 3, unit: null, item: 'corn tortillas' }],
  ['1 cup crumbled feta', { quantity: 1, unit: 'cup', item: 'crumbled feta' }],
  ['2 stalks lemongrass, bruised', { quantity: 2, unit: 'stalk', item: 'lemongrass' }],
  ['400 ml tin coconut milk', { quantity: 400, unit: 'ml', item: 'coconut milk', note: '400 ml tin' }],
  ['1 tbsp harissa', { quantity: 1, unit: 'tbsp', item: 'harissa' }],
  ['150g couscous', { quantity: 150, unit: 'g', item: 'couscous' }],
  ['2 cups cooked quinoa', { quantity: 2, unit: 'cup', item: 'quinoa', note: 'cooked' }],
  ['1 tbsp miso paste', { quantity: 1, unit: 'tbsp', item: 'miso paste' }],
  ['2 tsp herbes de Provence', { quantity: 2, unit: 'tsp', item: 'herbes de provence' }],
  ['4 Jalapeños', { quantity: 4, item: 'jalapeños' }],

  // Noise
  ['• 1 cup flour', { quantity: 1, unit: 'cup', item: 'flour' }],
  ['▢ 2 tbsp olive oil', { quantity: 2, unit: 'tbsp', item: 'olive oil' }],
  ['1 cup~ flour', { quantity: 1, unit: 'cup', item: 'flour' }],
  ['1 cup flour.', { quantity: 1, unit: 'cup', item: 'flour' }],
  ['  1   cup    flour  ', { quantity: 1, unit: 'cup', item: 'flour' }],
  ['1 cup (flour', { quantity: 1, unit: 'cup', item: 'flour' }],
  ['2% milk', { quantity: null, unit: null, item: '2% milk' }],
  ['7up', { quantity: null, unit: null, item: '7up' }],
  ['l cup flour', { quantity: null, unit: null, item: 'l cup flour' }],
  ['2 eggs', { quantity: 2, unit: null, item: 'eggs' }],
  ['2 cloves', { quantity: 2, unit: null, item: 'cloves' }],
]

describe('parseIngredientLine table', () => {
  it.each(PARSE_CASES)('%s', (line, expected) => {
    const got = parseIngredientLine(line)
    expect(got.raw).toBe(line)
    for (const [k, v] of Object.entries(expected) as Array<[keyof Expected, unknown]>) {
      if (k === 'quantity' && typeof v === 'number') expect(got.quantity, k).toBeCloseTo(v, 9)
      else expect(got[k], k).toEqual(v)
    }
  })

  it('has at least 80 parse cases', () => {
    expect(PARSE_CASES.length).toBeGreaterThanOrEqual(80)
  })
})

describe('garbage and odd input', () => {
  it.each([[''], ['   '], ['((((((']] as const)('%j keeps the raw text', (line) => {
    const got = parseIngredientLine(line)
    expect(got).toMatchObject({ quantity: null, unit: null, item: line.trim(), raw: line })
  })

  it('accepts non-string input without throwing', () => {
    for (const v of [null, undefined, 42, {}, [], NaN, Symbol.for('x')]) {
      const got = parseIngredientLine(v as unknown)
      expect(got.quantity === null || typeof got.quantity === 'number').toBe(true)
    }
    expect(parseIngredientLine(null)).toMatchObject({ item: '', raw: '' })
  })

  it('rejects a zero denominator rather than returning Infinity', () => {
    expect(parseIngredientLine('1/0 cup sugar').quantity).toBeNull()
  })
})

describe('OCR repair (opt-in)', () => {
  it.each([
    ['l cup flour', 1, 'cup', 'flour'],
    ['I cup sugar', 1, 'cup', 'sugar'],
    ['l/2 tsp salt', 0.5, 'tsp', 'salt'],
    ['l 1/2 cups milk', 1.5, 'cup', 'milk'],
    ['1O oz spinach', 10, 'oz', 'spinach'],
  ] as const)('%s', (line, quantity, unit, item) => {
    expect(parseIngredientLine(line, { ocrRepair: true })).toMatchObject({ quantity, unit, item })
  })

  it('leaves real words alone', () => {
    expect(parseIngredientLine('I love garlic', { ocrRepair: true }).quantity).toBeNull()
    expect(parseIngredientLine('l cup flour').quantity).toBeNull()
  })
})

describe('parseRecipeIngredient (stored shapes)', () => {
  it('parses the mobile shape (whole line in item)', () => {
    expect(parseRecipeIngredient({ item: '2 cups flour', quantity: '', unit: '' })).toMatchObject({ quantity: 2, unit: 'cup', item: 'flour' })
  })

  it('parses the structured web shape', () => {
    expect(parseRecipeIngredient({ item: 'chicken thighs', quantity: '1 1/2', unit: 'lbs' })).toMatchObject({ quantity: 1.5, unit: 'lb', item: 'chicken thighs' })
    expect(parseRecipeIngredient({ item: 'onion', quantity: '2', unit: 'whole' })).toMatchObject({ quantity: 2, unit: null, item: 'onion' })
    expect(parseRecipeIngredient({ item: 'salt', quantity: 'a pinch', unit: '' })).toMatchObject({ quantity: 1, unit: 'pinch', item: 'salt' })
    expect(parseRecipeIngredient({ item: 'garlic', quantity: 3, unit: 'cloves' })).toMatchObject({ quantity: 3, unit: 'clove', item: 'garlic' })
  })

  it('both shapes give the same key', () => {
    expect(ingredientKey({ item: '3 Tomatoes, diced', quantity: '', unit: '' })).toBe(ingredientKey({ item: 'tomatoes', quantity: '3', unit: '' }))
  })

  it('tolerates junk fields', () => {
    expect(parseRecipeIngredient({ item: null, quantity: {}, unit: 7 } as never).item).toBe('7')
    expect(parseRecipeIngredient(null).item).toBe('')
  })
})

describe('singularizeWord', () => {
  it.each([
    ['tomatoes', 'tomato'], ['potatoes', 'potato'], ['leaves', 'leaf'], ['loaves', 'loaf'],
    ['halves', 'half'], ['berries', 'berry'], ['cherries', 'cherry'], ['anchovies', 'anchovy'],
    ['cookies', 'cookie'], ['pies', 'pie'], ['brownies', 'brownie'], ['cloves', 'clove'],
    ['olives', 'olive'], ['chives', 'chive'], ['peaches', 'peach'], ['radishes', 'radish'],
    ['boxes', 'box'], ['glasses', 'glass'], ['quiches', 'quiche'], ['cheeses', 'cheese'],
    ['sauces', 'sauce'], ['eggs', 'egg'], ['lentils', 'lentil'], ['chickpeas', 'chickpea'],
    ['peas', 'pea'], ['chilies', 'chili'], ['chillies', 'chili'], ['avocados', 'avocado'],
    ['oats', 'oat'],
  ])('%s -> %s', (plural, single) => {
    expect(singularizeWord(plural)).toBe(single)
    expect(singularizeWord(single)).toBe(single)
  })

  it.each(['molasses', 'hummus', 'asparagus', 'couscous', 'swiss', 'brussels', 'citrus', 'grits', 'gas', 'harissa', 'watercress', 'lemongrass'])(
    '%s is not a plural',
    (w) => expect(singularizeWord(w)).toBe(w),
  )
})

describe('normalizeIngredientName and ingredientKey', () => {
  it.each([
    ['Tomatoes', 'tomato'],
    ['Cherry Tomatoes', 'cherry tomato'],
    ['Large Eggs', 'egg'],
    ['Scallions', 'green onion'],
    ['spring onions', 'green onion'],
    ['green onion', 'green onion'],
    ['Fresh coriander', 'cilantro'],
    ['coriander leaves', 'cilantro'],
    ['coriander', 'coriander'],
    ['Capsicum', 'bell pepper'],
    ['red capsicum', 'red bell pepper'],
    ['Courgettes', 'zucchini'],
    ['aubergine', 'eggplant'],
    ['garbanzo beans', 'chickpea'],
    ['chick peas', 'chickpea'],
    ["Confectioners' sugar", 'powdered sugar'],
    ['icing sugar', 'powdered sugar'],
    ['Plain flour', 'all purpose flour'],
    ['All-Purpose Flour', 'all purpose flour'],
    ['caster sugar', 'superfine sugar'],
    ['double cream', 'heavy cream'],
    ['bicarbonate of soda', 'baking soda'],
    ['Greek yoghurt', 'greek yogurt'],
    ['prawns', 'shrimp'],
    ['kosher salt', 'salt'],
    ['extra-virgin olive oil', 'olive oil'],
    ['garlic cloves', 'garlic'],
    ['ground beef', 'ground beef'],
    ['ground cinnamon', 'cinnamon'],
    ['Jalapeños', 'jalapeno'],
    ['Crème fraîche', 'creme fraiche'],
    ['bay leaves', 'bay leaf'],
    ['medium grain rice', 'medium grain rice'],
    ['finely chopped fresh parsley', 'parsley'],
    ['molasses', 'molasses'],
    ['Hummus', 'hummus'],
    ['', ''],
    [' !!! ', ''],
  ])('%j -> %j', (name, key) => {
    expect(normalizeIngredientName(name)).toBe(key)
    expect(normalizeIngredientName(key)).toBe(key)
  })

  it.each([
    ['3 scallions, thinly sliced', 'green onion'],
    ['2 (14 oz) cans diced tomatoes, drained', 'tomato'],
    ['1/4 cup chopped fresh coriander', 'cilantro'],
    ['2-3 cloves garlic, minced', 'garlic'],
    ['3 garlic cloves', 'garlic'],
    ['1 cup packed light brown sugar', 'brown sugar'],
    ['2 cups plain flour, sifted', 'all purpose flour'],
    ['Freshly ground black pepper', 'black pepper'],
    ['1 lb ground beef', 'ground beef'],
    ['1 tsp ground cumin', 'cumin'],
    ['2 Large Eggs', 'egg'],
    ['2 courgettes, grated', 'zucchini'],
  ])('ingredientKey(%j) === %j', (line, key) => {
    expect(ingredientKey(line)).toBe(key)
  })

  it('keeps different things apart', () => {
    expect(ingredientKey('rice')).not.toBe(ingredientKey('brown rice'))
    expect(ingredientKey('milk')).not.toBe(ingredientKey('oat milk'))
    expect(ingredientKey('coriander seeds')).not.toBe(ingredientKey('cilantro'))
    expect(ingredientKey('dried oregano')).not.toBe(ingredientKey('oregano'))
  })
})

describe('units', () => {
  it.each([
    ['tsp', 'tsp'], ['teaspoons', 'tsp'], ['t', 'tsp'], ['T', 'tbsp'], ['Tbsp.', 'tbsp'], ['tablespoon', 'tbsp'],
    ['cups', 'cup'], ['c', 'cup'], ['oz.', 'oz'], ['ounces', 'oz'], ['fl oz', 'fl oz'], ['fl. oz', 'fl oz'],
    ['lbs', 'lb'], ['pound', 'lb'], ['g', 'g'], ['grams', 'g'], ['kg', 'kg'], ['ml', 'ml'], ['mL', 'ml'],
    ['l', 'l'], ['litre', 'l'], ['liters', 'l'], ['pint', 'pint'], ['quarts', 'quart'], ['gallon', 'gallon'],
    ['cans', 'can'], ['tin', 'can'], ['jar', 'jar'], ['pkg', 'package'], ['packages', 'package'],
    ['cloves', 'clove'], ['slices', 'slice'], ['sticks', 'stick'], ['bunch', 'bunch'], ['head', 'head'],
    ['sprig', 'sprig'], ['pinches', 'pinch'], ['dash', 'dash'], ['pieces', 'piece'],
  ] as const)('canonicalUnit(%j) === %j', (word, unit) => {
    expect(canonicalUnit(word)).toBe(unit)
  })

  it('rejects non-units', () => {
    expect(canonicalUnit('onion')).toBeNull()
    expect(canonicalUnit('')).toBeNull()
    expect(canonicalUnit(null)).toBeNull()
  })

  it('assigns families', () => {
    expect(unitFamily('cup')).toBe('volume')
    expect(unitFamily('fl oz')).toBe('volume')
    expect(unitFamily('oz')).toBe('weight')
    expect(unitFamily('can')).toBe('count')
    expect(unitFamily(null)).toBeNull()
  })
})

describe('convertQuantity', () => {
  it.each([
    [1, 'cup', 'tbsp', 16],
    [1, 'tbsp', 'tsp', 3],
    [1, 'cup', 'fl oz', 8],
    [1, 'gallon', 'quart', 4],
    [1, 'quart', 'pint', 2],
    [1, 'pint', 'cup', 2],
    [1, 'l', 'ml', 1000],
    [1, 'cup', 'ml', 236.5882365],
    [1, 'tsp', 'ml', 4.92892159375],
    [1, 'lb', 'oz', 16],
    [1, 'kg', 'g', 1000],
    [1, 'oz', 'g', 28.349523125],
    [1, 'lb', 'g', 453.59237],
    [500, 'g', 'kg', 0.5],
    [2, 'can', 'can', 2],
  ] as const)('%d %s -> %s = %d', (q, from, to, expected) => {
    expect(convertQuantity(q, from, to)).toBeCloseTo(expected, 6)
  })

  it('returns null across families and for count units', () => {
    expect(convertQuantity(1, 'cup', 'g')).toBeNull()
    expect(convertQuantity(1, 'oz', 'fl oz')).toBeNull()
    expect(convertQuantity(1, 'can', 'oz')).toBeNull()
    expect(convertQuantity(1, 'clove', 'head')).toBeNull()
    expect(convertQuantity(Number.NaN, 'cup', 'tbsp')).toBeNull()
  })

  it('round-trips', () => {
    const units: CanonicalUnit[] = ['tsp', 'tbsp', 'fl oz', 'cup', 'pint', 'quart', 'gallon', 'ml', 'l']
    for (const a of units) for (const b of units) {
      expect(convertQuantity(convertQuantity(3, a, b)!, b, a), `${a}<->${b}`).toBeCloseTo(3, 6)
    }
  })
})

describe('mergeQuantities', () => {
  const m = (quantity: number | null, unit: CanonicalUnit | null): Measure => ({ quantity, unit })

  it.each<[Measure, Measure, Measure[]]>([
    // Merge rule: same family -> the larger of the two units.
    [m(1, 'cup'), m(2, 'tbsp'), [m(1.125, 'cup')]],
    [m(2, 'tbsp'), m(1, 'cup'), [m(1.125, 'cup')]],
    [m(1, 'tbsp'), m(1, 'tsp'), [m(4 / 3, 'tbsp')]],
    [m(500, 'g'), m(1, 'kg'), [m(1.5, 'kg')]],
    [m(8, 'oz'), m(1, 'lb'), [m(1.5, 'lb')]],
    [m(1, 'l'), m(250, 'ml'), [m(1.25, 'l')]],
    [m(1, 'cup'), m(1, 'cup'), [m(2, 'cup')]],
    [m(2, 'can'), m(1, 'can'), [m(3, 'can')]],
    [m(2, null), m(3, null), [m(5, null)]],
    // Unspecified amounts are absorbed.
    [m(null, null), m(1, 'tsp'), [m(1, 'tsp')]],
    [m(1, 'tsp'), m(null, null), [m(1, 'tsp')]],
    [m(null, null), m(null, null), [m(null, null)]],
    // Cannot add: both kept.
    [m(1, 'cup'), m(100, 'g'), [m(1, 'cup'), m(100, 'g')]],
    [m(1, 'can'), m(14, 'oz'), [m(1, 'can'), m(14, 'oz')]],
    [m(2, null), m(1, 'cup'), [m(2, null), m(1, 'cup')]],
    [m(1, 'oz'), m(1, 'fl oz'), [m(1, 'oz'), m(1, 'fl oz')]],
  ])('%j + %j', (a, b, expected) => {
    const got = mergeQuantities(a, b)
    expect(got).toHaveLength(expected.length)
    got.forEach((g, i) => {
      expect(g.unit).toBe(expected[i].unit)
      if (expected[i].quantity === null) expect(g.quantity).toBeNull()
      else expect(g.quantity).toBeCloseTo(expected[i].quantity!, 9)
    })
  })

  it('1 cup + 2 tbsp formats as 1 1/8 cups', () => {
    const [r] = mergeQuantities(m(1, 'cup'), m(2, 'tbsp'))
    expect(formatQuantity(r.quantity, r.unit)).toBe('1 1/8 cups')
  })

  it('addMeasure folds a list without mutating it', () => {
    const lines = ['1 cup milk', '2 tbsp milk', '1 can milk', '250 ml milk', 'milk']
    const list: Measure[] = []
    let acc: Measure[] = list
    for (const l of lines) {
      const p = parseIngredientLine(l)
      acc = addMeasure(acc, { quantity: p.quantity, unit: p.unit })
    }
    expect(list).toEqual([])
    expect(acc).toHaveLength(2)
    expect(acc[0].unit).toBe('cup')
    expect(acc[0].quantity).toBeCloseTo(1.125 + 250 / 236.5882365, 6)
    expect(acc[1]).toEqual({ quantity: 1, unit: 'can' })
  })
})

describe('formatQuantity', () => {
  it.each<[number | null, CanonicalUnit | null, string]>([
    [0.5, 'cup', '1/2 cup'],
    [1, 'cup', '1 cup'],
    [1.5, 'cup', '1 1/2 cups'],
    [2, 'cup', '2 cups'],
    [1.125, 'cup', '1 1/8 cups'],
    [1 / 3, 'cup', '1/3 cup'],
    [2 / 3, 'tsp', '2/3 tsp'],
    [0.3, 'cup', '1/3 cup'],
    [0.01, 'tsp', '1/8 tsp'],
    [0.97, 'cup', '1 cup'],
    [12.4, 'cup', '12 1/2 cups'],
    [3, null, '3'],
    [1.5, null, '1 1/2'],
    [2, 'clove', '2 cloves'],
    [1, 'clove', '1 clove'],
    [2, 'pinch', '2 pinches'],
    [2, 'bunch', '2 bunches'],
    [2, 'tbsp', '2 tbsp'],
    [2, 'fl oz', '2 fl oz'],
    [800, 'g', '800 g'],
    [7.5, 'g', '7.5 g'],
    [28.3495, 'g', '28 g'],
    [1.25, 'kg', '1.25 kg'],
    [1.5, 'l', '1.5 l'],
    [null, 'pinch', 'pinch'],
    [null, null, ''],
    [Number.NaN, 'cup', 'cup'],
  ])('(%j, %j) -> %j', (q, unit, text) => {
    expect(formatQuantity(q, unit)).toBe(text)
  })

  it('formatIngredient writes a parsable line', () => {
    expect(formatIngredient(parseIngredientLine('2 (14 oz) cans diced tomatoes, drained'))).toBe('28 oz tomatoes, 2 (14 oz) cans, diced, drained')
    expect(formatIngredient(parseIngredientLine('salt'))).toBe('salt')
  })
})

// ---------------------------------------------------------------------------
// Properties

/** Deterministic PRNG (mulberry32) so failures reproduce. */
function rng(seed: number): () => number {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

const PIECES = [
  '1', '2', '1/2', '1 1/2', '½', '¾', '2-3', '0.5', 'a', 'one', '(', ')', '(14 oz)', ',', ' ', '  ', '/', '-',
  'cup', 'cups', 'tbsp', 'T', 't', 'oz', 'fl oz', 'g', 'kg', 'ml', 'l', 'can', 'cans', 'clove', 'pinch', 'of',
  'flour', 'sugar', 'tomatoes', 'chopped', 'fresh', 'large', 'optional', 'to taste', 'for serving', 'or',
  'x', '×', '%', 'é', '🍅', '\t', '\n', '.', '..', '1,5', '1.2.3', '//', '((', '))', 'plus', 'dozen', 'juice of',
]

function randomLine(r: () => number): string {
  const n = Math.floor(r() * 12)
  let s = ''
  for (let i = 0; i < n; i++) {
    if (r() < 0.15) s += String.fromCharCode(Math.floor(r() * 0x2fff))
    else s += PIECES[Math.floor(r() * PIECES.length)] + (r() < 0.7 ? ' ' : '')
  }
  return s
}

const REALISTIC = PARSE_CASES.map(([line]) => line)

/** Plausible lines from a small grammar: amount, unit, descriptors, name, parenthesis, tail, stray noise. */
const G = {
  qty: ['', '1', '2', '3', '1/2', '1 1/2', '½', '1¼', '¾', '2-3', '0.5', '1.25', 'a', 'one', 'two', '1 to 2', '12', '250', '1,5'],
  unit: ['', '', 'cup', 'cups', 'tbsp', 'Tbsp.', 'T', 'tsp', 't', 'oz', 'fl oz', 'lb', 'lbs', 'g', 'kg', 'ml', 'l', 'can', 'cans', '(14 oz) can', '14-oz can', 'clove', 'cloves', 'pinch', 'bunch', 'sprigs', 'slices', 'stick', 'large', 'heaping tbsp'],
  desc: ['', '', 'chopped', 'fresh', 'large', 'finely chopped', 'ground', 'packed', 'boneless skinless', 'small', 'diced', 'melted', 'extra-large'],
  name: ['flour', 'all-purpose flour', 'sugar', 'brown sugar', 'tomatoes', 'cherry tomatoes', 'garlic', 'onion', 'red onions', 'chicken breasts', 'beef', 'cumin', 'scallions', 'coriander', 'olive oil', 'eggs', 'butter', 'milk', 'black beans', 'bay leaves', 'parsley', 'salt', 'black pepper', 'molasses', 'hummus', 'jalapeños', 'crème fraîche', 'rice', 'coconut milk', 'garlic cloves', 'celery stalks', 'lemon', 'zucchini', 'whole cloves', 'water'],
  paren: ['', '', '', '(optional)', '(about 2 cups)', '(14 oz)', '(long grain)', '(see note)'],
  tail: ['', '', ', chopped', ', divided', ', to taste', ', for serving', ', drained and rinsed', ', cut into 1-inch pieces', ', optional', ' to taste', ' for garnish', ' or margarine'],
  noise: ['', '', '', '', '•', '~', '*', '.', '▢', '  ', '\t'],
}

function grammarLine(r: () => number): string {
  const pick = (a: readonly string[]) => a[Math.floor(r() * a.length)]
  return [pick(G.noise), pick(G.qty), pick(G.unit), pick(G.desc), pick(G.name), pick(G.paren)].join(' ') + pick(G.tail) + pick(G.noise)
}

describe('properties', () => {
  it('never throws on 1000 random strings and always returns a sane shape', () => {
    const r = rng(75)
    for (let i = 0; i < 1000; i++) {
      const line = randomLine(r)
      let got: ParsedIngredient | undefined
      expect(() => { got = parseIngredientLine(line) }, line).not.toThrow()
      expect(() => ingredientKey(line), line).not.toThrow()
      expect(got!.raw).toBe(line)
      expect(typeof got!.item).toBe('string')
      if (line.trim()) expect(got!.item.length, JSON.stringify(line)).toBeGreaterThan(0)
      if (got!.quantity !== null) expect(Number.isFinite(got!.quantity), line).toBe(true)
      expect(() => formatIngredient(got!), line).not.toThrow()
    }
  })

  it('parse(format(parse(x))) keeps item and unit, and is stable after one round', () => {
    const r = rng(7)
    const lines = [...REALISTIC]
    for (let i = 0; i < 2000; i++) lines.push(grammarLine(r))
    for (const line of lines) {
      const p1 = parseIngredientLine(line)
      const p2 = parseIngredientLine(formatIngredient(p1))
      const p3 = parseIngredientLine(formatIngredient(p2))
      const strip = (p: ParsedIngredient) => ({ quantity: p.quantity, unit: p.unit, item: p.item, note: p.note, optional: p.optional })
      expect(strip(p3), JSON.stringify(line)).toEqual(strip(p2))
      expect(p2.item, line).toBe(p1.item)
      expect(p2.unit, line).toBe(p1.unit)
      if (p1.quantity === null) expect(p2.quantity, line).toBeNull()
      else expect(Math.abs(p2.quantity! - p1.quantity) / p1.quantity, line).toBeLessThan(0.15)
    }
  })

  it('normalizeIngredientName is idempotent', () => {
    const r = rng(11)
    for (const line of [...REALISTIC, ...Array.from({ length: 300 }, () => randomLine(r)), ...Array.from({ length: 300 }, () => grammarLine(r))]) {
      const k = normalizeIngredientName(line)
      expect(normalizeIngredientName(k), line).toBe(k)
    }
  })

  it('parses a line in well under 1 ms on average', () => {
    const lines = REALISTIC
    for (const l of lines) parseIngredientLine(l) // warm up
    const rounds = 20
    const start = performance.now()
    for (let i = 0; i < rounds; i++) for (const l of lines) ingredientKey(l)
    const perLine = (performance.now() - start) / (rounds * lines.length)
    expect(perLine).toBeLessThan(1)
  })

  it('has no catastrophic backtracking on 10 KB adversarial lines', () => {
    const size = 10 * 1024
    const fill = (unit: string) => unit.repeat(Math.ceil(size / unit.length)).slice(0, size)
    const adversarial = [
      fill('('), fill(')'), fill('1 '), fill('/'), fill('1/'), fill('1-'), fill('1 1/'), fill('1,'),
      fill('1.'), fill('a '), fill('of '), fill(' '), fill('x'), fill('1x'), fill('fl '), fill('fl. oz'),
      fill('(1 '), fill('1 (14 oz) '), fill('½'), fill('- '), fill(', '), fill('chopped '), fill('to '),
      `1${fill('0')}`, `${fill('1 ')}cup flour`, `1 cup ${fill('(')}flour`, fill('é'), fill('ab-'),
    ]
    for (const line of adversarial) {
      const start = performance.now()
      parseIngredientLine(line)
      parseIngredientLine(line, { ocrRepair: true })
      ingredientKey(line)
      const ms = performance.now() - start
      expect(ms, JSON.stringify(line.slice(0, 12))).toBeLessThan(50)
    }
  })
})

describe('package entry point', () => {
  it('re-exports the ingredient API', () => {
    expect(shared.parseIngredientLine).toBe(parseIngredientLine)
    expect(shared.ingredientKey).toBe(ingredientKey)
    expect(shared.mergeQuantities).toBe(mergeQuantities)
  })
})
