import { describe, expect, it } from 'vitest'
import { CATEGORIES, categoryOf, type Category } from './list-categories'

const USUAL: Record<Category, string[]> = {
  produce: [
    'apples', 'Bananas', '6 oranges', 'lemons', 'limes', 'strawberries', 'blueberries', 'grapes', 'pineapple', 'watermelon', 'avocados',
    'tomatoes', 'cherry tomatoes', 'potatoes', 'sweet potatoes', 'onions', 'green onions', 'scallions', 'garlic', '2 heads of lettuce', 'spinach',
    'carrots', 'celery', 'broccoli', 'cucumber', 'bell peppers', 'mushrooms', 'eggplant', 'zucchini', 'green beans', 'corn on the cob', 'fresh basil',
  ],
  dairy: ['milk', '2% milk', 'eggs', 'a dozen eggs', 'butter', 'cheddar cheese', 'shredded mozzarella', 'cream cheese', 'sour cream', 'heavy cream', 'yogurt', 'cottage cheese', 'oat milk', 'chocolate milk', 'coffee creamer'],
  meat: ['chicken breasts', 'chicken thighs', '1 lb ground beef', 'pork chops', 'bacon', 'sausages', 'deli ham', 'turkey', 'steak', 'salmon fillets', 'shrimp', 'hot dogs', 'meatballs'],
  bakery: ['bread', 'sourdough loaf', 'bagels', 'hamburger buns', 'hot dog buns', 'tortillas', 'croissants', 'muffins', 'dinner rolls', 'pita', 'birthday cake'],
  frozen: ['ice cream', 'vanilla ice cream', 'ice', 'frozen peas', 'frozen pizza', 'chicken nuggets', 'fish sticks', 'french fries', 'waffles', 'popsicles'],
  pantry: [
    'rice', 'pasta', 'spaghetti', 'egg noodles', 'flour', 'sugar', 'brown sugar', 'salt', 'black pepper', 'olive oil', 'vinegar', 'peanut butter',
    'jelly', 'honey', 'cereal', 'oatmeal', 'coconut milk', 'chicken broth', 'tomato soup', '2 cans of tomatoes', 'canned corn', 'black beans',
    'pasta sauce', 'ketchup', 'mustard', 'mayonnaise', 'crackers', 'tortilla chips', 'chocolate chips', 'granola bars', 'baking powder', 'garlic powder', 'raisins',
  ],
  drinks: ['orange juice', 'apple juice', 'coffee', 'tea bags', 'soda', 'sparkling water', 'lemonade', 'ginger ale', 'beer', 'red wine', 'Coca-Cola'],
  household: ['paper towels', 'toilet paper', 'dish soap', 'laundry detergent', 'trash bags', 'aluminum foil', 'shampoo', 'toothpaste', 'batteries', 'diapers', 'sponges', 'dog food', 'candles'],
  other: ['birthday present', 'library books', 'xylophone', '', '🎈'],
}

describe('categoryOf', () => {
  it('puts the usual groceries where a store has them', () => {
    const wrong = CATEGORIES.flatMap((c) => USUAL[c].filter((name) => categoryOf(name) !== c).map((name) => `${name}: ${categoryOf(name)}, not ${c}`))
    expect(wrong).toEqual([])
    expect(CATEGORIES.reduce((n, c) => n + USUAL[c].length, 0)).toBeGreaterThan(100)
  })

  it('has the aisles in this order, what it does not know last', () => {
    expect(CATEGORIES).toEqual(['produce', 'dairy', 'meat', 'bakery', 'frozen', 'pantry', 'drinks', 'household', 'other'])
  })

  it.each<[string, Category]>([
    // The longest phrase wins over a word in it.
    ['Ice Cream', 'frozen'],
    ['ice cream cones', 'pantry'],
    ['cream', 'dairy'],
    ['peanut butter', 'pantry'],
    ['hot dog buns', 'bakery'],
    // Whole words only: no "apple" in pineapple, no "egg" in eggplant, no "ham" in shampoo.
    ['pineapples', 'produce'],
    ['eggplants', 'produce'],
    ['grahams', 'other'],
    // Two words of the same length: the later one says what it is.
    ['chicken soup', 'pantry'],
    ['banana bread', 'bakery'],
    ['milk chocolate', 'pantry'],
    // Frozen wins over what is frozen; a can is on the shelf, unless it holds a drink or a cleaner.
    ['Frozen chicken breasts', 'frozen'],
    ['2 cans pineapple', 'pantry'],
    ['1 jar garlic', 'pantry'],
    ['6 cans soda', 'drinks'],
    ['canned peaches', 'pantry'],
    ['dried apricots', 'pantry'],
    // What follows a comma, in brackets or after "for" says nothing about the thing itself.
    ['bread (for the soup)', 'bakery'],
    ['lemons, for the fish', 'produce'],
    ['candles for the cake', 'household'],
    ['(milk)', 'dairy'],
    // Names whose words belong to another aisle.
    ['canned tomatoes', 'pantry'],
    ['diced tomatoes', 'pantry'],
    ['crushed tomatoes', 'pantry'],
    ['stewed tomatoes', 'pantry'],
    ['mashed potatoes', 'pantry'],
    ['corn dogs', 'frozen'],
    ['Dr. Pepper', 'drinks'],
    ['pepper jack', 'dairy'],
    ['cayenne pepper', 'pantry'],
    ['evaporated milk', 'pantry'],
    ['condensed milk', 'pantry'],
    ['almond butter', 'pantry'],
    ['diaper cream', 'household'],
    ['hand cream', 'household'],
    ['bread crumbs', 'pantry'],
    ['cake mix', 'pantry'],
    ['brownie mix', 'pantry'],
    ['saran wrap', 'household'],
    ['apple cider vinegar', 'pantry'],
    ['water chestnuts', 'produce'],
    ['coffee beans', 'drinks'],
    ['baby powder', 'household'],
    ['K-Cups', 'drinks'],
    ['fruit cups', 'pantry'],
  ])('%s is %s', (name, category) => {
    expect(categoryOf(name)).toBe(category)
  })
})
