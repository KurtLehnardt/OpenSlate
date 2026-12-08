import { describe, expect, it } from 'vitest'
import {
  addMeasure,
  canonicalUnit,
  ingredientMatchKey,
  isSectionHeader,
  ingredientStorageKey,
  INGREDIENT_KEY_VERSION,
  MAX_LINE_LENGTH,
  pantryCoversIngredient,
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
  ['2 (14 oz) cans diced tomatoes, drained', { quantity: 28, unit: 'oz', item: 'diced tomatoes', note: '2 (14 oz) cans, drained' }],
  ['(14 oz) can tomatoes', { quantity: 14, unit: 'oz', item: 'tomatoes' }],
  ['1 (15-ounce) can black beans, rinsed', { quantity: 15, unit: 'oz', item: 'black beans' }],
  ['1 14-oz can coconut milk', { quantity: 14, unit: 'oz', item: 'coconut milk', note: '1 14-oz can' }],
  ['One 28-ounce can whole tomatoes', { quantity: 28, unit: 'oz', item: 'whole tomatoes' }],
  ['1 can (14 oz) coconut milk', { quantity: 14, unit: 'oz', item: 'coconut milk', note: '1 can (14 oz)' }],
  ['2 x 400g tins chopped tomatoes', { quantity: 800, unit: 'g', item: 'chopped tomatoes' }],
  ['2 (8 oz) packages cream cheese', { quantity: 16, unit: 'oz', item: 'cream cheese' }],
  ['2-3 (14 oz) cans beans', { quantity: 28, quantityMax: 42, unit: 'oz', item: 'beans' }],
  ['1 cup plus 2 tbsp sugar', { quantity: 1.125, unit: 'cup', item: 'sugar' }],

  // Prep words, descriptors, notes
  ['1 large onion, finely chopped', { quantity: 1, unit: null, item: 'onion', note: 'large, finely chopped' }],
  ['2 large eggs, beaten', { quantity: 2, item: 'eggs', note: 'large, beaten' }],
  ['1 lb boneless skinless chicken breasts, cut into 1-inch pieces', { quantity: 1, unit: 'lb', item: 'boneless skinless chicken breasts', note: 'cut into 1-inch pieces' }],
  ['2 bone-in chicken thighs', { quantity: 2, item: 'bone-in chicken thighs', note: undefined }],
  ['1/4 cup chopped fresh parsley', { quantity: 0.25, unit: 'cup', item: 'fresh parsley', note: 'chopped' }],
  ['2 fresh tomatoes, chopped', { quantity: 2, item: 'tomatoes', note: 'fresh, chopped' }],
  ['1 cup packed brown sugar', { quantity: 1, unit: 'cup', item: 'brown sugar', note: 'packed' }],
  ['1/2 cup butter, melted and cooled', { quantity: 0.5, unit: 'cup', item: 'butter', note: 'melted and cooled' }],
  ['1 1/2 tsp ground cumin', { quantity: 1.5, unit: 'tsp', item: 'ground cumin', note: undefined }],
  ['3 cups grated parmesan cheese, divided', { quantity: 3, unit: 'cup', item: 'grated parmesan cheese', note: 'divided' }],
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
  ['Freshly ground black pepper', { quantity: null, item: 'ground black pepper', note: 'freshly' }],
  ['fresh parsley, for garnish (optional)', { quantity: null, item: 'fresh parsley', optional: true }],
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
  ['2 cups cooked quinoa', { quantity: 2, unit: 'cup', item: 'cooked quinoa' }],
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
    ['oats', 'oat'], ['kiwis', 'kiwi'], ['salamis', 'salami'], ['paninis', 'panini'],
    ['chiles', 'chili'], ['sloes', 'sloe'], ['raviolis', 'ravioli'],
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
    ['ground cinnamon', 'ground cinnamon'],
    ['Jalapeños', 'jalapeno'],
    ['Crème fraîche', 'creme fraiche'],
    ['bay leaves', 'bay'],
    ['basil leaves', 'basil'],
    ["Reese's Pieces", "reese's piece"],
    ['medium grain rice', 'medium grain rice'],
    ['finely chopped fresh parsley', 'fresh parsley'],
    ['finely chopped onion', 'onion'],
    ['thick-cut bacon', 'thick-cut bacon'],
    ['half-and-half', 'half and half'],
    ['pecan halves', 'pecan'],
    ['broccoli florets', 'broccoli'],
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
    ['2 (14 oz) cans diced tomatoes, drained', 'diced tomato'],
    ['1/4 cup chopped fresh coriander', 'cilantro'],
    ['2-3 cloves garlic, minced', 'garlic'],
    ['3 garlic cloves', 'garlic'],
    ['1 cup packed light brown sugar', 'brown sugar'],
    ['2 cups plain flour, sifted', 'all purpose flour'],
    ['Freshly ground black pepper', 'ground black pepper'],
    ['1 lb ground beef', 'ground beef'],
    ['1 tsp ground cumin', 'ground cumin'],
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
    expect(formatIngredient(parseIngredientLine('2 (14 oz) cans diced tomatoes, drained'))).toBe('28 oz diced tomatoes, 2 (14 oz) cans, drained')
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
  unit: ['', '', 'cup', 'cups', 'tbsp', 'Tbsp.', 'T', 'tsp', 't', 'oz', 'fl oz', 'lb', 'lbs', 'g', 'kg', 'ml', 'l', 'can', 'cans', '(14 oz) can', '14-oz can', 'clove', 'cloves', 'pinch', 'bunch', 'sprigs', 'slices', 'stick', 'large', 'heaping tbsp', 'g/7oz', 'lb 4 oz', 'cup + 1 tbsp', 'tbsp / 15 ml'],
  desc: ['', '', 'chopped', 'fresh', 'large', 'finely chopped', 'ground', 'packed', 'boneless skinless', 'small', 'diced', 'melted', 'extra-large', 'crushed', 'shredded', 'thick-cut'],
  name: ['flour', 'all-purpose flour', 'sugar', 'brown sugar', 'tomatoes', 'cherry tomatoes', 'garlic', 'onion', 'red onions', 'chicken breasts', 'beef', 'cumin', 'scallions', 'coriander', 'olive oil', 'eggs', 'butter', 'milk', 'black beans', 'bay leaves', 'parsley', 'salt', 'black pepper', 'molasses', 'hummus', 'jalapeños', 'crème fraîche', 'rice', 'coconut milk', 'garlic cloves', 'celery stalks', 'lemon', 'zucchini', 'whole cloves', 'water', 'half and half', 'five spice powder', 'pecan halves', 'kiwis', 'ginger', 'mozzarella', 'bacon'],
  paren: ['', '', '', '(optional)', '(about 2 cups)', '(14 oz)', '(long grain)', '(see note)', '(240ml)'],
  tail: ['', '', ', chopped', ', divided', ', to taste', ', for serving', ', drained and rinsed', ', cut into 1-inch pieces', ', optional', ' to taste', ' for garnish', ' or margarine'],
  noise: ['', '', '', '', '•', '~', '*', '.', '▢', '  ', '\t'],
  vague: ['a little', 'some', 'a few', 'a splash of', 'a knob of'],
}

function grammarLine(r: () => number): string {
  const pick = (a: readonly string[]) => a[Math.floor(r() * a.length)]
  const shape = r()
  // Vague amounts take no unit; a trailing multiplier takes no amount.
  if (shape < 0.1) return [pick(G.noise), pick(G.vague), pick(G.desc), pick(G.name), pick(G.paren)].join(' ') + pick(G.tail) + pick(G.noise)
  if (shape < 0.15) return [pick(G.noise), pick(G.desc), pick(G.name), pick(G.paren), 'x2'].join(' ')
  if (shape < 0.2) return [pick(G.noise), '1.', pick(G.qty), pick(G.unit), pick(G.name)].join(' ')
  const qty = pick(G.qty)
  const unit = qty ? pick(G.unit) : ''
  return [pick(G.noise), qty, unit, pick(G.desc), pick(G.name), pick(G.paren)].join(' ') + pick(G.tail) + pick(G.noise)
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
      if (line.trim()) expect(got!.item.length > 0 || (got!.quantity !== null && got!.unit !== null), JSON.stringify(line)).toBe(true)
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

  it.each([10 * 1024, 100 * 1024])('has no catastrophic backtracking on %i-char adversarial input', (size) => {
    const fill = (unit: string) => unit.repeat(Math.ceil(size / unit.length)).slice(0, size)
    const adversarial = [
      fill('-'), fill('.'), fill("'"), fill('&'), fill('/'), fill('('), fill(')'), fill(' '), fill('1 '),
      fill('1/'), fill('1-'), fill('1 1/'), fill('1,'), fill('1.'), fill('a '), fill('of '), fill('x'), fill('1x'),
      fill('fl '), fill('fl. oz'), fill('(1 '), fill('1 (14 oz) '), fill('½'), fill('- '), fill(', '),
      fill('chopped '), fill('to '), fill('é'), fill('ab-'), fill('-.'), fill("'&/"), fill('a-'), fill('%'),
      `a${fill('-')}a`, `a${fill('.')}a`, `a${fill("'")}a`, `a${fill('&')}a`, `a${fill('/')}a`, `a${fill('(')}a`,
      `1${fill('0')}`, `${fill('1 ')}cup flour`, `1 cup ${fill('(')}flour`, `1 cup ${fill('-')}x flour`,
      `1 cup a${fill('-')}a`, `eggs ${fill(' ')}x2`, `${fill('a')}s`, `${fill('half ')}and half`,
    ]
    for (const line of adversarial) {
      const start = performance.now()
      parseIngredientLine(line)
      parseIngredientLine(line, { ocrRepair: true })
      ingredientMatchKey(line)
      ingredientStorageKey(line)
      normalizeIngredientName(line)
      canonicalUnit(line)
      pantryCoversIngredient(line, line)
      const ms = performance.now() - start
      expect(ms, JSON.stringify(line.slice(0, 12))).toBeLessThan(50)
    }
  })

  it('parses only the first MAX_LINE_LENGTH characters but keeps raw whole', () => {
    const line = `2 cups flour ${'x'.repeat(5000)}`
    const got = parseIngredientLine(line)
    expect(MAX_LINE_LENGTH).toBe(1000)
    expect(got.raw).toBe(line)
    expect(got.quantity).toBe(2)
    expect(got.item.length).toBeLessThanOrEqual(MAX_LINE_LENGTH)
  })
})

// ---------------------------------------------------------------------------
// Storage key versus match key

describe('ingredientStorageKey (pantry identity)', () => {
  // Every pair names two different products, so a pantry may hold both:
  // their storage keys must differ (pantry_items is UNIQUE on name_key).
  const DISTINCT: Array<[string, string]> = [
    // Collisions the review found
    ['ground ginger', 'fresh ginger'],
    ['ground mustard', 'mustard'],
    ['crushed red pepper', 'red pepper'],
    ['diced tomatoes', 'tomatoes'],
    ['crushed tomatoes', 'tomatoes'],
    ['light brown sugar', 'dark brown sugar'],
    ['kosher salt', 'sea salt'],
    ['fresh mozzarella', 'shredded mozzarella'],
    // More realistic pairs
    ['dried oregano', 'fresh oregano'],
    ['smoked paprika', 'paprika'],
    ['sweet paprika', 'smoked paprika'],
    ['unsalted butter', 'salted butter'],
    ['whole milk', 'skim milk'],
    ['brown rice', 'white rice'],
    ['cooked rice', 'rice'],
    ['rolled oats', 'steel cut oats'],
    ['dark chocolate', 'milk chocolate'],
    ['coconut milk', 'milk'],
    ['almond milk', 'oat milk'],
    ['sour cream', 'heavy cream'],
    ['double cream', 'heavy cream'],
    ['cream cheese', 'cream'],
    ['red onion', 'onion'],
    ['garlic powder', 'garlic'],
    ['onion powder', 'onion'],
    ['chicken breast', 'chicken thigh'],
    ['ground beef', 'beef'],
    ['ground turkey', 'turkey'],
    ['chicken stock', 'chicken broth'],
    ['black beans', 'kidney beans'],
    ['tomato paste', 'tomato sauce'],
    ['lemon juice', 'lemon'],
    ['baking powder', 'baking soda'],
    ['bread flour', 'all-purpose flour'],
    ['self-raising flour', 'plain flour'],
    ['cornmeal', 'cornstarch'],
    ['rice vinegar', 'white wine vinegar'],
    ['dried cranberries', 'cranberries'],
    ['frozen peas', 'peas'],
    ['toasted sesame oil', 'sesame oil'],
    ['sweetened condensed milk', 'evaporated milk'],
    ['ground cinnamon', 'cinnamon sticks'],
    ['whole cloves', 'ground cloves'],
    ['extra-virgin olive oil', 'olive oil'],
    ['grated parmesan', 'parmesan'],
    ['boneless skinless chicken thighs', 'chicken thighs'],
    ['large eggs', 'eggs'],
    ['coriander seeds', 'cilantro'],
  ]

  it('has at least 38 distinct pairs', () => expect(DISTINCT.length).toBeGreaterThanOrEqual(38))

  it.each(DISTINCT)('%s / %s stay distinct', (a, b) => {
    expect(ingredientStorageKey(a)).not.toBe(ingredientStorageKey(b))
  })

  // True equivalents only: these must share a storage key.
  it.each([
    ['Scallions', 'green onion'], ['spring onions', 'green onions'], ['coriander leaves', 'cilantro'],
    ['fresh coriander', 'cilantro'], ['garbanzo beans', 'chickpeas'], ['courgette', 'zucchini'],
    ['aubergine', 'eggplant'], ['capsicum', 'bell pepper'], ["confectioners' sugar", 'icing sugar'],
    ['plain flour', 'all-purpose flour'], ['caster sugar', 'superfine sugar'], ['yoghurt', 'yogurt'],
    ['Tomatoes', 'tomato'], ['Berries', 'berry'], ['Jalapeños', 'jalapeno'], ['half-and-half', 'half and half'],
    ['chillies', 'chiles'], ['garlic cloves', 'garlic'],
  ])('%s = %s', (a, b) => {
    expect(ingredientStorageKey(a)).toBe(ingredientStorageKey(b))
  })

  it('keeps product words, folds case, diacritics and punctuation', () => {
    expect(ingredientStorageKey('  Kosher   SALT ')).toBe('kosher salt')
    expect(ingredientStorageKey('Crème fraîche')).toBe('creme fraiche')
    expect(ingredientStorageKey('Rice, white (long grain)')).toBe('rice white long grain')
    expect(ingredientStorageKey('thick-cut bacon')).toBe('thick cut bacon')
    expect(ingredientStorageKey('')).toBe('')
    expect(ingredientStorageKey(null)).toBe('')
  })

  it('is idempotent', () => {
    for (const [a, b] of DISTINCT) {
      expect(ingredientStorageKey(ingredientStorageKey(a))).toBe(ingredientStorageKey(a))
      expect(ingredientStorageKey(ingredientStorageKey(b))).toBe(ingredientStorageKey(b))
    }
  })
})

describe('match key', () => {
  it('never drops ground, crushed, diced, shredded, or fresh before a herb, ginger or cheese', () => {
    for (const [a, b] of [
      ['ground ginger', 'ginger'], ['crushed red pepper', 'red pepper'], ['diced tomatoes', 'tomatoes'],
      ['shredded mozzarella', 'mozzarella'], ['fresh ginger', 'ginger'], ['fresh basil', 'basil'],
      ['fresh mozzarella', 'mozzarella'], ['ground mustard', 'mustard'], ['ground ginger', 'fresh ginger'],
    ]) expect(normalizeIngredientName(a), `${a} / ${b}`).not.toBe(normalizeIngredientName(b))
  })

  it('folds near-equivalents and prep words', () => {
    expect(normalizeIngredientName('kosher salt')).toBe('salt')
    expect(normalizeIngredientName('light brown sugar')).toBe(normalizeIngredientName('dark brown sugar'))
    expect(normalizeIngredientName('extra-virgin olive oil')).toBe('olive oil')
    expect(normalizeIngredientName('double cream')).toBe('heavy cream')
    expect(normalizeIngredientName('large finely chopped onions')).toBe('onion')
    expect(normalizeIngredientName('fresh tomatoes')).toBe('tomato')
  })

  it('ingredientKey is ingredientMatchKey', () => {
    expect(ingredientKey).toBe(ingredientMatchKey)
  })

  it('equals normalizeIngredientName for plain names (behavioural check of the documented claim)', () => {
    const names = [
      'Eggs', 'Large eggs', 'half and half', 'Half-and-half', 'five spice powder', 'Five-spice powder',
      'seven grain bread', 'can of beans', 'Tomatoes', 'Spring onions', 'Kosher salt', 'ground ginger',
      'fresh basil', 'thick-cut bacon', 'pecan halves', 'chillies', 'kiwis', 'sloes', 'All-purpose flour',
      'Crème fraîche', 'Diced tomatoes', 'cherry tomatoes', 'bay leaves', 'pinch', 'one pot pasta',
    ]
    for (const n of names) expect(ingredientMatchKey(n), n).toBe(normalizeIngredientName(n))
  })
})

describe('pantryCoversIngredient (P4/P6 coverage rule)', () => {
  it.each<[string, string, boolean]>([
    ['Eggs', '2 large eggs, beaten', true],
    ['Large eggs', '2 eggs', true],
    ['Spring onions', '3 scallions, thinly sliced', true],
    ['Kosher salt', 'salt', true],
    ['Salt', '1 tsp kosher salt', false],
    ['Tomatoes', '2 (14 oz) cans diced tomatoes', false],
    ['Diced tomatoes', '1 can (14 oz) diced tomatoes', true],
    ['Ginger', '1 tsp ground ginger', false],
    ['Ground ginger', '1 tbsp fresh ginger, grated', false],
    ['Mozzarella', '1 cup shredded mozzarella', false],
    ['Shredded mozzarella', '1 cup shredded mozzarella', true],
    ['Light brown sugar', '1 cup packed brown sugar', true],
    ['Brown sugar', '1 cup packed dark brown sugar', false],
    ['Flour', '2 cups flour', true],
    ['Plain flour', '2 cups all-purpose flour', true],
    ['', 'salt', false],
  ])('%j covers %j: %s', (pantry, line, covered) => {
    expect(pantryCoversIngredient(pantry, line)).toBe(covered)
  })
})

describe('key versions', () => {
  it('starts at version 1 for both keys', () => {
    expect(INGREDIENT_KEY_VERSION).toEqual({ storage: 1, match: 1 })
  })

  // Golden keys: if one of these changes, the key algorithm changed. Bump
  // INGREDIENT_KEY_VERSION and add a re-key migration before updating them.
  it.each([
    ['Brown Eggs', 'brown egg', 'brown egg'],
    ['Spring Onions', 'green onion', 'green onion'],
    ['Kosher salt', 'kosher salt', 'salt'],
    ['Diced tomatoes', 'diced tomato', 'diced tomato'],
    ['Large eggs', 'large egg', 'egg'],
    ['Chopped fresh basil', 'chopped fresh basil', 'fresh basil'],
    ["Confectioners' sugar", 'powdered sugar', 'powdered sugar'],
    ['Jalapeños', 'jalapeno', 'jalapeno'],
  ])('%s -> storage %j, match %j', (name, storage, match) => {
    expect(ingredientStorageKey(name)).toBe(storage)
    expect(normalizeIngredientName(name)).toBe(match)
  })
})

// ---------------------------------------------------------------------------
// Review follow-ups: dual units, vague and compound amounts, multipliers, names

describe('more line shapes', () => {
  it.each<[string, Expected, string]>([
    ['200g/7oz plain flour', { quantity: 200, unit: 'g', item: 'plain flour', note: '7oz' }, 'all purpose flour'],
    ['200 g / 7 oz plain flour', { quantity: 200, unit: 'g', item: 'plain flour', note: '7 oz' }, 'all purpose flour'],
    ['250ml/9fl oz double cream', { quantity: 250, unit: 'ml', item: 'double cream', note: '9fl oz' }, 'heavy cream'],
    ['1 tbsp/15ml olive oil', { quantity: 1, unit: 'tbsp', item: 'olive oil', note: '15ml' }, 'olive oil'],
    ['1 cup/240ml milk', { quantity: 1, unit: 'cup', item: 'milk', note: '240ml' }, 'milk'],
    ['1 cup (240ml) milk', { quantity: 1, unit: 'cup', item: 'milk', note: '240ml' }, 'milk'],
    ['a little oil', { quantity: null, unit: null, item: 'oil', note: 'a little' }, 'oil'],
    ['a splash of milk', { quantity: null, unit: null, item: 'milk', note: 'a splash' }, 'milk'],
    ['a knob of butter', { quantity: null, unit: null, item: 'butter', note: 'a knob' }, 'butter'],
    ['a few sprigs of thyme', { quantity: null, unit: null, item: 'thyme', note: 'a few sprigs' }, 'thyme'],
    ['some salt', { quantity: null, unit: null, item: 'salt', note: 'some' }, 'salt'],
    ['a handful of spinach', { quantity: 1, unit: 'handful', item: 'spinach' }, 'spinach'],
    ['a dash of hot sauce', { quantity: 1, unit: 'dash', item: 'hot sauce' }, 'hot sauce'],
    ['1 lb 4 oz pork', { quantity: 1.25, unit: 'lb', item: 'pork' }, 'pork'],
    ['1 cup + 1 tbsp + 1 tsp sugar', { quantity: 1 + 1 / 16 + 1 / 48, unit: 'cup', item: 'sugar' }, 'sugar'],
    ['2x eggs', { quantity: 2, unit: null, item: 'eggs' }, 'egg'],
    ['2 x eggs', { quantity: 2, unit: null, item: 'eggs' }, 'egg'],
    ['Eggs x2', { quantity: 2, unit: null, item: 'eggs' }, 'egg'],
    ['eggs × 2', { quantity: 2, unit: null, item: 'eggs' }, 'egg'],
    ['half and half', { quantity: null, item: 'half and half' }, 'half and half'],
    ['five spice powder', { quantity: null, item: 'five spice powder' }, 'five spice powder'],
    ['seven grain bread', { quantity: null, item: 'seven grain bread' }, 'seven grain bread'],
    ['can of beans', { quantity: null, unit: null, item: 'can of beans' }, 'can of bean'],
    ['1 tsp five-spice powder', { quantity: 1, unit: 'tsp', item: 'five-spice powder' }, 'five spice powder'],
    ['1. 2 cups rice', { quantity: 2, unit: 'cup', item: 'rice' }, 'rice'],
    ['3) 1 onion', { quantity: 1, unit: null, item: 'onion' }, 'onion'],
    ['1,250 g flour', { quantity: 1250, unit: 'g', item: 'flour' }, 'flour'],
    ['1,25 kg flour', { quantity: 1.25, unit: 'kg', item: 'flour' }, 'flour'],
    ['4 slices thick-cut bacon', { quantity: 4, unit: 'slice', item: 'thick-cut bacon' }, 'thick-cut bacon'],
    ['1 cup pecan halves', { quantity: 1, unit: 'cup', item: 'pecan halves' }, 'pecan'],
    ['3 kiwis', { quantity: 3, item: 'kiwis' }, 'kiwi'],
    ['2 chiles, sliced', { quantity: 2, item: 'chiles' }, 'chili'],
  ])('%s', (line, expected, key) => {
    const got = parseIngredientLine(line)
    for (const [k, v] of Object.entries(expected) as Array<[keyof Expected, unknown]>) {
      if (k === 'quantity' && typeof v === 'number') expect(got.quantity, k).toBeCloseTo(v, 9)
      else expect(got[k], k).toEqual(v)
    }
    expect(ingredientMatchKey(line)).toBe(key)
  })
})

describe('guards', () => {
  it('mergeQuantities treats non-finite, zero and negative amounts as unspecified', () => {
    expect(mergeQuantities({ quantity: Number.NaN, unit: 'cup' }, { quantity: 1, unit: 'cup' })).toEqual([{ quantity: 1, unit: 'cup' }])
    expect(mergeQuantities({ quantity: Infinity, unit: 'cup' }, { quantity: 2, unit: 'tbsp' })).toEqual([{ quantity: 2, unit: 'tbsp' }])
    expect(mergeQuantities({ quantity: -1, unit: 'g' }, { quantity: 0, unit: 'g' })).toEqual([{ quantity: null, unit: 'g' }])
  })

  it('formatQuantity never prints exponent notation', () => {
    for (const q of [1e21, 1e12, 1e-7, 5e-324, Number.MAX_VALUE, 123456789.123]) {
      for (const u of [null, 'g', 'kg', 'cup', 'tsp'] as Array<CanonicalUnit | null>) {
        expect(formatQuantity(q, u), `${q} ${u}`).not.toMatch(/e[+-]?\d/i)
      }
    }
    expect(formatQuantity(1e-7, 'g')).toBe('0.1 g')
  })

  it('rejects absurd quantities while parsing', () => {
    expect(parseIngredientLine(`${'9'.repeat(30)} g flour`).quantity).toBeNull()
  })
})

describe('round 2 review follow-ups', () => {
  it.each<[string, Expected, string]>([
    ['1 x 400g tin chopped tomatoes', { quantity: 400, unit: 'g', item: 'chopped tomatoes' }, 'chopped tomato'],
    ['1 (14 oz) can chopped tomatoes', { quantity: 14, unit: 'oz', item: 'chopped tomatoes' }, 'chopped tomato'],
    ['4 chopped tomatoes', { quantity: 4, unit: null, item: 'chopped tomatoes' }, 'chopped tomato'],
    ['1 can sliced peaches', { quantity: 1, unit: 'can', item: 'sliced peaches' }, 'peach'],
    ['2 peaches, sliced', { quantity: 2, unit: null, item: 'peaches', note: 'sliced' }, 'peach'],
    ['1 cup chopped onion', { quantity: 1, unit: 'cup', item: 'onion', note: 'chopped' }, 'onion'],
    ['1 cup fresh breadcrumbs', { quantity: 1, unit: 'cup', item: 'fresh breadcrumbs' }, 'fresh breadcrumb'],
    ['1kg/2lb 4oz potatoes', { quantity: 1, unit: 'kg', item: 'potatoes', note: '2lb 4oz' }, 'potato'],
    ['1 lb and 4 oz', { quantity: 1.25, unit: 'lb', item: '' }, ''],
    ['2 cloves', { quantity: 2, unit: null, item: 'cloves' }, 'clove'],
    ["1 cup Reese's Pieces", { quantity: 1, unit: 'cup', item: "reese's pieces" }, "reese's piece"],
    ['a handful of basil leaves', { quantity: 1, unit: 'handful', item: 'basil leaves' }, 'basil'],
  ])('%s', (line, expected, key) => {
    const got = parseIngredientLine(line)
    for (const [k, v] of Object.entries(expected) as Array<[keyof Expected, unknown]>) {
      if (k === 'quantity' && typeof v === 'number') expect(got.quantity, k).toBeCloseTo(v, 9)
      else expect(got[k], k).toEqual(v)
    }
    expect(ingredientMatchKey(line)).toBe(key)
  })

  it.each<[string, string, boolean]>([
    // Chopped tomatoes are the canned product.
    ['Tomatoes', '1 x 400g tin chopped tomatoes', false],
    ['Tomatoes', '1 (14 oz) can chopped tomatoes', false],
    ['Chopped tomatoes', '4 tomatoes', false],
    ['Chopped tomatoes', '1 x 400g tin chopped tomatoes', true],
    ['Tomatoes', '4 tomatoes, chopped', true],
    // A bare spice covers its ground form, for spices that are used ground by default.
    ['Cumin', '1 tsp ground cumin', true],
    ['Cinnamon', '1/2 tsp ground cinnamon', true],
    ['Paprika', '1 tsp ground paprika', true],
    ['Nutmeg', 'pinch of ground nutmeg', true],
    ['Cloves', '1/4 tsp ground cloves', true],
    ['Allspice', '1/4 tsp ground allspice', true],
    ['Turmeric', '1 tsp ground turmeric', true],
    ['Cardamom', '1/2 tsp ground cardamom', true],
    ['Black pepper', 'freshly ground black pepper', true],
    ['Black pepper', '1/2 tsp fresh ground black pepper', true],
    // ...never ginger or mustard, and never the reverse.
    ['Ginger', '1 tsp ground ginger', false],
    ['Mustard', '1 tsp ground mustard', false],
    ['Ground cumin', '1 tsp cumin seeds', false],
    ['Ground ginger', '1 tbsp fresh ginger, grated', false],
    // A bare herb covers its fresh form, not the other way round.
    ['Parsley', '1/4 cup chopped fresh parsley', true],
    ['Basil', 'fresh basil, for serving', true],
    ['Thyme', '2 tsp fresh thyme leaves', false],
    ['Fresh parsley', '1 tsp parsley', false],
    ['Cilantro', '1/4 cup chopped fresh cilantro', true],
    ['Ginger', '1 tbsp fresh ginger', false],
  ])('%j covers %j: %s', (pantry, line, covered) => {
    expect(pantryCoversIngredient(pantry, line)).toBe(covered)
  })

  it('drops leaf and leaves in the match key only', () => {
    expect(normalizeIngredientName('bay leaves')).toBe('bay')
    expect(ingredientStorageKey('bay leaves')).toBe('bay leaf')
    expect(normalizeIngredientName('coriander leaves')).toBe('cilantro')
  })
})

describe('golden storage keys (a change here needs a key version bump and a re-key migration)', () => {
  // One name per STORAGE_SYNONYMS entry.
  it.each([
    ['scallions', 'green onion'], ['spring onion', 'green onion'], ['salad onions', 'green onion'],
    ['coriander leaves', 'cilantro'], ['fresh coriander', 'cilantro'], ['coriander leaf', 'cilantro'],
    ['chinese parsley', 'cilantro'], ['coriander stems', 'cilantro stem'], ['coriander stalks', 'cilantro stem'],
    ['capsicum', 'bell pepper'], ['red capsicum', 'red bell pepper'], ['green capsicum', 'green bell pepper'],
    ['yellow capsicum', 'yellow bell pepper'], ['courgettes', 'zucchini'], ['aubergine', 'eggplant'],
    ['garbanzo beans', 'chickpea'], ['garbanzos', 'chickpea'], ['chick peas', 'chickpea'],
    ["confectioners' sugar", 'powdered sugar'], ['confectioner sugar', 'powdered sugar'], ['icing sugar', 'powdered sugar'],
    ['plain flour', 'all purpose flour'], ['AP flour', 'all purpose flour'], ['caster sugar', 'superfine sugar'],
    ['castor sugar', 'superfine sugar'], ['corn starch', 'cornstarch'], ['cornflour', 'cornstarch'],
    ['rocket', 'arugula'], ['roquette', 'arugula'], ['prawns', 'shrimp'],
    ['bicarbonate of soda', 'baking soda'], ['bicarb soda', 'baking soda'], ['bicarb', 'baking soda'],
    ['sodium bicarbonate', 'baking soda'], ['yoghurt', 'yogurt'], ['yogourt', 'yogurt'], ['beetroot', 'beet'],
    ['mangetout', 'snow pea'], ['minced beef', 'ground beef'], ['beef mince', 'ground beef'],
    ['minced pork', 'ground pork'], ['pork mince', 'ground pork'], ['garlic cloves', 'garlic'], ['EVOO', 'olive oil'],
  ])('synonym %j -> %j', (name, key) => {
    expect(ingredientStorageKey(name)).toBe(key)
  })

  // Every NOT_PLURAL entry.
  it.each([
    'molasses', 'hummus', 'asparagus', 'couscous', 'swiss', 'brussels', 'grits', 'citrus', 'octopus',
    'hibiscus', 'cactus', 'bass', 'herbes', 'jus', 'anise', 'series', 'species', 'chess', 'watercress',
    'cress', 'lemongrass', 'mars', 'gas', 'harissa', 'bitters', 'schnapps', 'pastis',
  ])('not plural: %s', (word) => {
    expect(ingredientStorageKey(word)).toBe(word)
  })

  // Every IRREGULAR entry.
  it.each([
    ['leaves', 'leaf'], ['loaves', 'loaf'], ['halves', 'half'], ['knives', 'knife'], ['calves', 'calf'],
    ['geese', 'goose'], ['mice', 'mouse'], ['teeth', 'tooth'], ['feet', 'foot'], ['chile', 'chili'],
    ['chiles', 'chili'], ['chilies', 'chili'], ['chillies', 'chili'], ['chilis', 'chili'], ['chilli', 'chili'],
    ['chillis', 'chili'],
  ])('irregular %s -> %s', (word, key) => {
    expect(ingredientStorageKey(word)).toBe(key)
  })
})

describe('package entry point', () => {
  it('re-exports the ingredient API', () => {
    expect(shared.parseIngredientLine).toBe(parseIngredientLine)
    expect(shared.ingredientKey).toBe(ingredientKey)
    expect(shared.mergeQuantities).toBe(mergeQuantities)
  })
})

describe('words that are also properties of every object', () => {
  const WORDS = ['__proto__', 'constructor', 'toString', 'hasOwnProperty', 'valueOf', 'isPrototypeOf']

  it.each(WORDS)('%s parses and keys as a plain word', (w) => {
    for (const line of [w, `2 ${w}`, `1 cup ${w}`, `3 ${w} flour`, `2 cups ${w}, chopped`, `half ${w}`, `${w}s`]) {
      expect(() => parseIngredientLine(line)).not.toThrow()
      expect(typeof parseIngredientLine(line).item).toBe('string')
      expect(typeof ingredientMatchKey(line)).toBe('string')
      expect(typeof ingredientStorageKey(line)).toBe('string')
      expect(typeof pantryCoversIngredient(w, line)).toBe('boolean')
    }
    expect(typeof normalizeIngredientName(w)).toBe('string')
    expect(singularizeWord(w.toLowerCase())).toBe(w.toLowerCase())
  })

  it('a number-word lookup does not treat them as numbers', () => {
    expect(parseIngredientLine('constructor').quantity).toBeNull()
    expect(parseIngredientLine('constructor flour').quantity).toBeNull()
    expect(parseIngredientLine('toString soup').quantity).toBeNull()
  })

  it('pantry coverage works for them', () => {
    expect(pantryCoversIngredient('constructor', '2 constructor')).toBe(true)
    expect(pantryCoversIngredient('toString', '2 constructor')).toBe(false)
  })
})

describe('isSectionHeader', () => {
  // The 79 tricky lines of the review (41 that an earlier rule took for headings, 38 that it kept) and the markup cases.
  // Bare words and "Word:" are ingredients. A heading needs markup, "for ...", or a phrase that is never food.
  const HEADINGS = [
    'Optional:', 'To serve:', 'For the cake', 'For frying', 'For greasing', 'For the kids', 'For dusting', 'For a crowd', 'for the pan',
    'Ingredients', 'Assembly', 'To garnish', 'For serving', 'For the sauce:', 'for the sauce:', 'For the dough', 'For the crust', 'For the peanut sauce:',
    'To serve', 'To finish', 'Dry ingredients:', 'Wet ingredients', 'Optional toppings:', 'FOR THE SAUCE:',
    // markup
    '**Sauce**', '**Sauce:**', '**For the sauce:**', '## Sauce', '# Dough', '### Topping', '-- Sauce --', '--Sauce', '=== Dough ===', '__Dressing__', '~~Glaze~~',
    '- **Sauce**', '  **Frosting**  ',
  ]
  const INGREDIENTS = [
    // bare words
    'Sauce', 'sauce', 'Dressing', 'Topping', 'Filling', 'Frosting', 'Icing', 'Glaze', 'Dough', 'Crust', 'Batter', 'Marinade', 'Toppings', 'Garnish', 'ICING', 'GLAZE',
    // bullets are not markup
    '- Dressing', '* Sauce', '• Sauce', '  Sauce  ',
    // a colon alone is not a heading
    'Salt:', 'Pepper:', 'Cheese:', 'Eggs:', 'Water:', 'Butter:', 'Salt and pepper:', 'Frosting:', 'Icing:', 'Dough:', 'Sauce:', 'Marinade:', 'Crust:', 'Topping:', 'Cake:', 'soy sauce:', 'SAUCE:',
    // the 38 that were always ingredients
    'Garnish: parsley', '1 cup Sauce:', 'Sauce.', 'Dressing (store-bought)', 'Frosting, store-bought', 'Store-bought frosting', 'Pizza dough', 'Pie crust', 'Salad dressing',
    'Ranch dressing', 'Hot sauce', 'Fish sauce', 'BBQ sauce', 'Fortune cookies', 'Forbidden rice', 'Cooking spray', 'Gravy', 'Pesto', 'Salsa', 'Broth', 'Syrup', 'Sprinkles',
    'Streusel', 'Crumble', 'Crumb topping', 'Whipped topping', 'Cool Whip topping', 'Glaze: 1 cup powdered sugar', 'Icing sugar', 'Sauce for dipping', 'Dipping sauce',
    'To taste: salt', 'Salt, to taste', 'Lemon wedges, to serve', 'Glaze (optional)', 'Topping (optional)', 'Dressing, optional',
    // amounts
    '1 cup sauce', '2 tbsp dressing', 'tomato sauce', 'soy sauce', 'salt', 'flour', '1 lb beef', 'for the crust: 2 cups flour', '2 cups flour, for dusting', 'Sauce 2 tbsp',
    'butter, for greasing', 'Fish sauce dressing:', 'Egg wash:', '**2 cups flour**', '## 1 cup sauce',
    // nothing to read
    '', '   ', '-', '---', '#', '##', ':', '1.', '**', '****', '-- --', 'half-and-half', 'for', 'for ', 'for 2 tbsp', 'forbidden rice',
  ]

  it('has the 79 lines of the review', () => {
    expect(new Set([...HEADINGS, ...INGREDIENTS]).size).toBeGreaterThan(79)
  })

  it.each(HEADINGS)('%j is a heading', (line) => {
    expect(isSectionHeader(line)).toBe(true)
  })

  it.each(INGREDIENTS)('%j is not a heading', (line) => {
    expect(isSectionHeader(line)).toBe(false)
  })

  it.each([['Salt:', 'Salt', 'salt'], ['Eggs:', 'Eggs', 'egg'], ['Butter:', 'Butter', 'butter'], ['Water:', 'Water', 'water'], ['Cheese:', 'Cheese', 'cheese'], ['Sauce:', 'Sauce', 'sauce'], ['Salt and pepper:', 'Salt and pepper', 'salt and pepper'], ['Dough: ', 'Dough', 'dough']])(
    '%j is an ingredient with the colon dropped from its name',
    (line, item, key) => {
      expect(parseIngredientLine(line).item).toBe(item)
      expect(ingredientMatchKey(line)).toBe(key)
    }
  )

  it('is false for non-strings and very long lines', () => {
    for (const v of [null, undefined, 5, {}, []]) expect(isSectionHeader(v)).toBe(false)
    expect(isSectionHeader(`${'a'.repeat(5000)}:`)).toBe(false)
    expect(isSectionHeader(`**${'a'.repeat(5000)}**`)).toBe(false)
  })

  it('is fast on adversarial lines', () => {
    const t = performance.now()
    for (const line of [' '.repeat(100_000) + 'x', ':'.repeat(100_000), '*'.repeat(100_000), '- '.repeat(50_000), `for ${'a '.repeat(50_000)}`]) {
      isSectionHeader(line)
      parseIngredientLine(line)
    }
    expect(performance.now() - t).toBeLessThan(500)
  })
})
