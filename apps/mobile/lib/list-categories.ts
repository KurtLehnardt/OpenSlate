/**
 * Which part of a grocery store a list item is in (#251), from a plain keyword
 * table. To extend it, add a word or a phrase to TABLE: one form is enough, as
 * plurals and the usual other names (scallion, green onion) are matched by the
 * shared ingredient key.
 */
import { ingredientStorageKey, parseIngredientLine } from '@skylite/shared'

/** In the order of the list. 'other' is what the table does not know. */
export const CATEGORIES = ['produce', 'dairy', 'meat', 'bakery', 'frozen', 'pantry', 'drinks', 'household', 'other'] as const
export type Category = (typeof CATEGORIES)[number]

const TABLE: Record<Exclude<Category, 'other'>, string> = {
  produce: `apple, apricot, artichoke, arugula, asparagus, avocado, banana, basil, beet, bell pepper, berry, blackberry, blueberry,
    bok choy, broccoli, brussels sprout, cabbage, cantaloupe, carrot, cauliflower, celery, chard, cherry, chili, chive, cilantro,
    clementine, coleslaw, corn, cranberry, cucumber, date, dill, eggplant, fennel, fig, fruit, garlic, ginger, grape, grapefruit,
    green bean, green onion, herb, jalapeno, kale, kiwi, leek, lemon, lettuce, lime, mandarin, mango, melon, mint, mushroom,
    nectarine, okra, onion, orange, papaya, parsley, parsnip, peach, pear, pea, pepper, pineapple, plantain, plum, pomegranate,
    potato, pumpkin, radish, raspberry, rhubarb, romaine, rosemary, sage, salad, shallot, spinach, sprout, squash, strawberry,
    sweet potato, tangerine, thyme, tomato, turnip, vegetable, water chestnut, watermelon, yam, zucchini`,
  dairy: `brie, butter, buttermilk, cheddar, cheese, cottage cheese, cream, cream cheese, creamer, egg, feta, ghee, half and half,
    kefir, margarine, mascarpone, milk, mozzarella, parmesan, pepper jack, ricotta, sour cream, whipped cream, yogurt`,
  meat: `anchovy, bacon, beef, bologna, bratwurst, brisket, chicken, chorizo, clam, cod, crab, duck, fillet, fish, halibut, ham,
    hamburger, hot dog, lamb, lobster, meat, meatball, mussel, oyster, pastrami, pepperoni, pork, prosciutto, rib, roast, salami,
    salmon, sausage, scallop, seafood, shrimp, sirloin, steak, tilapia, tofu, trout, tuna steak, turkey, veal, wing`,
  bakery: `bagel, baguette, bread, brioche, brownie, bun, hot dog bun, hamburger bun, cake, ciabatta, cinnamon roll, cookie, croissant, cupcake, donut,
    doughnut, english muffin, flatbread, loaf, muffin, naan, pastry, pie, pie crust, pita, pizza dough, roll, scone, sourdough,
    tortilla, wrap`,
  frozen: `chicken nugget, corn dog, fish stick, french fry, fry, gelato, hash brown, ice, ice cream, ice pop, nugget, pizza, popsicle,
    pot pie, sherbet, sorbet, tater tot, waffle, edamame`,
  pantry: `almond, almond butter, apple cider vinegar, apple sauce, applesauce, baking powder, baking soda, bar, bean, black pepper,
    bouillon, bread crumb, breadcrumb, broth, brown sugar, brownie mix, cake mix, candy, canned tomato, cashew, cayenne pepper, cereal, chickpea, chip, chocolate, cinnamon, cocoa, coconut milk, cornstarch, couscous, cracker,
    condensed milk, cream of tartar, crouton, crushed tomato, cumin, curry, diced tomato, dressing, egg noodle, evaporated milk, extract, flake, flour, fruit cup, gelatin, granola, gravy, honey, hummus,
    ice cream cone, jam, jelly, ketchup, lemon juice, lentil, lime juice, mac and cheese, macaroni, marinade, marshmallow,
    mashed potato, mayo, mayonnaise, mustard, noodle, nut, oat, oatmeal, oil, olive, oregano, pancake mix, paprika, pasta, peanut, peanut butter,
    pecan, pickle, popcorn, powder, pretzel, quinoa, raisin, ramen, relish, rice, salsa, salt, salt and pepper, sauce, seasoning,
    soup, spaghetti, spice, spread, sprinkle, stewed tomato, stock, sugar, syrup, taco shell, tomato paste, tuna, vanilla, vinegar, walnut, yeast`,
  drinks: `ale, apple cider, beer, champagne, cider, coca cola, coffee, coffee bean, coke, cola, dr pepper, drink, espresso, gatorade, ginger ale, juice,
    k cup, kombucha, lemonade, liquor, pepsi, punch, root beer, seltzer, smoothie, soda, sparkling water, sprite, tea, tea bag, tonic,
    vodka, water, whiskey, wine`,
  household: `aluminum foil, baby powder, bag, baggie, band aid, bandage, battery, bleach, body wash, brush, candle, cat food, cat litter,
    charcoal, cleaner, clorox, conditioner, cotton swab, cup, deodorant, detergent, diaper, diaper cream, dish soap, dog food, face cream,
    filter, floss, foil, fork, glue, hand cream, lightbulb, light bulb, litter, lotion, match, medicine, mop, mouthwash, napkin, pad,
    paper, paper plate, paper towel, parchment, pet food, plastic wrap, plate, q tip, razor, saran wrap, shampoo, shaving cream, soap,
    sponge, spoon, straw, sunscreen, tampon, tape, tissue, toilet paper, toothbrush, toothpaste, trash bag, vitamin, wipe, ziploc`,
}

interface Phrase {
  words: string[]
  category: Category
}

/** Every phrase of the table, as the key of its words. */
const PHRASES: Phrase[] = Object.entries(TABLE).flatMap(([category, list]) =>
  list.split(',').map((phrase) => ({ words: ingredientStorageKey(phrase).split(' '), category: category as Category }))
)

/** The category of the longest phrase in the words; of two as long, the later one says what the thing is ("chicken soup"). */
function longest(words: readonly string[]): Category {
  let best: { category: Category; length: number; end: number } = { category: 'other', length: 0, end: 0 }
  for (const p of PHRASES) {
    for (let at = 0; at + p.words.length <= words.length; at++) {
      const end = at + p.words.length
      if (p.words.length < best.length || (p.words.length === best.length && end <= best.end)) continue
      if (p.words.every((w, i) => words[at + i] === w)) best = { category: p.category, length: p.words.length, end }
    }
  }
  return best.category
}

/** What the item is, without what is said about it: "(for the soup)", ", ripe", "for the cake". */
const thing = (text: string) => text.replace(/\([^)]*\)/g, ' ').split(/,| for /i)[0].trim() || text

export function categoryOf(text: string): Category {
  const words = ingredientStorageKey(thing(text)).split(' ')
  // What is frozen, canned or dried is kept there, whatever it is.
  if (words.includes('frozen')) return 'frozen'
  const found = longest(words)
  const { unit } = parseIngredientLine(text)
  const canned = unit === 'can' || unit === 'jar' || words.includes('canned') || words.includes('dried')
  return canned && found !== 'drinks' && found !== 'household' ? 'pantry' : found
}
