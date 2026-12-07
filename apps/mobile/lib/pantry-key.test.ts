import { describe, expect, it } from 'vitest'
import { ingredientKey, normalizeIngredientName } from '@skylite/shared'
import { assertDateKey, isDateKey, pantryNameKey } from './pantry-key'

describe('pantryNameKey', () => {
  it('trims, lowercases and collapses whitespace', () => {
    expect(pantryNameKey('  Brown   EGGS ')).toBe('brown egg')
    expect(pantryNameKey('Olive\tOil\n')).toBe('olive oil')
  })

  it('drops apostrophes and treats other punctuation as a space', () => {
    expect(pantryNameKey("Baker's chocolate")).toBe('baker chocolate')
    expect(pantryNameKey('half-and-half')).toBe('half and half')
    expect(pantryNameKey('Salt & pepper!')).toBe('salt pepper')
    expect(pantryNameKey('Rice, white (long grain)')).toBe(pantryNameKey('rice white long grain'))
  })

  it('removes diacritics', () => {
    expect(pantryNameKey('Jalapeños')).toBe(pantryNameKey('jalapeno'))
    expect(pantryNameKey('Crème fraîche')).toBe('creme fraiche')
  })

  it.each([
    ['egg', 'eggs'],
    ['tomato', 'Tomatoes'],
    ['potato', 'potatoes'],
    ['berry', 'berries'],
    ['cookie', 'cookies'],
    ['pie', 'pies'],
    ['box', 'boxes'],
    ['peach', 'peaches'],
    ['radish', 'radishes'],
    ['glass', 'glasses'],
    ['cheese', 'cheeses'],
    ['sauce', 'sauces'],
    ['lentil', 'lentils'],
    ['avocado', 'avocados'],
    ['pea', 'peas'],
    ['chocolate chip', 'Chocolate Chips'],
  ])('%s and %s share a key', (one, many) => {
    expect(pantryNameKey(one)).toBe(pantryNameKey(many))
  })

  it('leaves words that only look plural alone', () => {
    for (const w of ['hummus', 'swiss', 'couscous', 'asparagus', 'gas', 'honey', 'soy']) {
      expect(pantryNameKey(w), w).toBe(w)
    }
  })

  it('keeps different things apart', () => {
    expect(pantryNameKey('rice')).not.toBe(pantryNameKey('brown rice'))
    expect(pantryNameKey('milk')).not.toBe(pantryNameKey('oat milk'))
  })

  it('is idempotent and returns empty for a name with no letters or digits', () => {
    for (const n of ['Brown Eggs', 'Berries', 'Tomatoes', "Baker's chocolate", 'Jalapeños']) {
      expect(pantryNameKey(pantryNameKey(n)), n).toBe(pantryNameKey(n))
    }
    expect(pantryNameKey('')).toBe('')
    expect(pantryNameKey(' !!! ')).toBe('')
    expect(pantryNameKey('7up')).toBe('7up')
  })
})

describe('pantryNameKey matches the shared ingredient key', () => {
  // Plain pantry names (no amount, comma or parentheses): the pantry key and
  // the key of the same text as a recipe line must be equal, or pantry
  // matching silently misses.
  const NAMES = [
    'Eggs', 'Large eggs', 'Brown Eggs', 'Tomatoes', 'Cherry tomatoes', 'Potatoes', 'Berries',
    'Blueberries', 'Bay leaves', 'Spring onions', 'Scallions', 'Green onion', 'Fresh coriander',
    'Cilantro', 'Capsicum', 'Red bell pepper', 'Courgette', 'Zucchini', 'Aubergine', 'Chickpeas',
    'Garbanzo beans', "Confectioners' sugar", 'Icing sugar', 'Powdered sugar', 'Plain flour',
    'All-purpose flour', 'Caster sugar', 'Brown sugar', 'Double cream', 'Heavy cream', 'Kosher salt',
    'Salt', 'Black pepper', 'Extra-virgin olive oil', 'Olive oil', 'Garlic', 'Garlic cloves',
    'Ground beef', 'Ground cinnamon', 'Molasses', 'Hummus', 'Couscous', 'Asparagus', 'Lentils',
    'Jalapeños', 'Crème fraîche', 'Greek yoghurt', 'Prawns', 'Rice', 'Brown rice', 'Oat milk',
    'Milk', 'Butter', 'Unsalted butter', 'Chocolate chips', "Baker's chocolate", 'Half-and-half',
    'Cookies', 'Pies', 'Peaches', 'Radishes', 'Avocados', 'Swiss cheese', 'Parmesan', 'Fresh basil',
    'Dried oregano', 'Soy sauce', 'Honey',
  ]

  it.each(NAMES)('%s', (name) => {
    const key = pantryNameKey(name)
    expect(key).toBe(normalizeIngredientName(name))
    expect(key).toBe(ingredientKey(name))
    expect(pantryNameKey(key)).toBe(key)
  })

  it('matches recipe lines to pantry items', () => {
    expect(ingredientKey('3 scallions, thinly sliced')).toBe(pantryNameKey('Spring onions'))
    expect(ingredientKey('2 (14 oz) cans diced tomatoes, drained')).toBe(pantryNameKey('Tomatoes'))
    expect(ingredientKey('1/4 cup chopped fresh coriander')).toBe(pantryNameKey('Cilantro'))
    expect(ingredientKey('2 large eggs, beaten')).toBe(pantryNameKey('Eggs'))
    expect(ingredientKey({ item: 'flour', quantity: '2', unit: 'cups' })).toBe(pantryNameKey('Flour'))
  })
})

describe('isDateKey / assertDateKey', () => {
  it('accepts real calendar dates', () => {
    for (const d of ['2026-12-06', '2028-02-29', '2000-02-29', '2027-12-31', '2027-01-01']) expect(isDateKey(d), d).toBe(true)
  })

  it('rejects impossible dates and other shapes', () => {
    for (const d of ['2027-02-29', '1900-02-29', '2027-04-31', '2027-13-01', '2027-00-10', '2027-01-00', '2027-1-31', '2027/01/31', '2027-01-31T00:00:00', '', 20270131, null, undefined]) {
      expect(isDateKey(d), String(d)).toBe(false)
    }
  })

  it('assertDateKey names the field', () => {
    expect(() => assertDateKey('2027-02-30', 'pantry_items.expires_on')).toThrow(/pantry_items\.expires_on must be a calendar date/)
    expect(() => assertDateKey('2027-02-28', 'pantry_items.expires_on')).not.toThrow()
  })
})
