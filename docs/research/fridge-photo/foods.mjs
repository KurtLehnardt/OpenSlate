// From what Apple Vision says to the name of an ingredient. Used by score.mjs only: the gate failed, so the app has no
// such mapping. A label or a word that is not here means nothing and is ignored, so a system with another list of labels
// (iPadOS 17 may have one) finds less and never something odd.

/**
 * Labels of VNClassifyImageRequest (macOS 27, revision 2) that name one ingredient. Left out on purpose: groups ("fruit",
 * "vegetable", "condiment", "seasonings", "meat", "seafood"), dishes ("pizza", "soup" stays because it is a tin in a
 * cupboard), drinks, and containers.
 */
const LABELS = `almond, apple, apricot, artichoke, arugula, asparagus, avocado, bacon, bagel, banana, bean, beef, beet, bell_pepper,
  blackberry, blueberry, bread, broccoli, butter, cantaloupe, carrot, cashew, cauliflower, celery, cereal, cheese, cherry, chestnut, chives,
  chocolate, cilantro, coconut, cookie, corn, crab, cranberry, croissant, cucumber, daikon, dill, edamame, egg, eggplant, fig, garlic, grape,
  grapefruit, green_beans, guacamole, ham, honey, honeydew, hummus, ice_cream, jalapeno, jelly, kiwi, kohlrabi, leek, lemon, lettuce, lime,
  mango, muffin, mushroom, mustard, oatmeal, olive, onion, papaya, parsnip, pasta, pea, peach, peanut, pear, pecan, pickle, pineapple,
  pistachio, plum, pomegranate, popcorn, potato, pumpkin, quinoa, radish, raspberry, rhubarb, rice, rosemary, salami, salmon, sauerkraut,
  sausage, shrimp, soup, spaghetti, spinach, squash, strawberry, tomato, tortilla, tuna, walnut, watermelon, yogurt, zucchini`

const RENAMED = {
  oranges: 'orange',
  mandarine: 'orange',
  berry: 'berry',
  melon: 'melon',
  pepper_veggie: 'bell pepper',
  habanero: 'chili pepper',
  white_bread: 'bread',
  baked_goods: 'bread',
  scrambled_eggs: 'egg',
  yolk: 'egg',
  sunflower_seeds: 'sunflower seed',
  chocolate_chip: 'chocolate',
}

const list = (text) => text.split(',').map((name) => name.trim().replace(/\s+/g, ' ')).filter(Boolean)

export const LABEL_FOODS = new Map([
  ...list(LABELS).map((label) => [label, label.replaceAll('_', ' ')]),
  ...Object.entries(RENAMED),
])

/** Words on packages that are the name of the ingredient itself. The longest phrase wins. */
const PLAIN = `almond milk, coconut milk, soy milk, oat milk, rice milk, buttermilk, milk, cream cheese, sour cream, ice cream, cream, butter,
  peanut butter, almond butter, margarine, mozzarella, parmesan, mascarpone, cheddar, feta, ricotta, cheese, yogurt, egg, tofu, hummus, salsa,
  guacamole, ketchup, mustard, mayonnaise, relish, pickle, olive, caper, jalapeno, hot sauce, soy sauce, worcestershire sauce, barbecue sauce,
  steak sauce, brown sauce, pasta sauce, tomato sauce, tomato paste, tomato, pesto, chutney, salad dressing, ranch, vinegar, olive oil,
  coconut oil, avocado oil, sesame oil, vegetable oil, oil, chicken broth, vegetable broth, beef broth, broth, bouillon, soup, bean, chickpea,
  lentil, corn, pea, spinach, broccoli, carrot, cilantro, parsley, dill, garlic, onion, potato, mushroom, cabbage, lettuce, celery, lemon juice,
  lime juice, lemon, lime, peach, pineapple, cantaloupe, raspberry, strawberry, blueberry, cranberry, raisin, prune, apple, orange, banana, tuna,
  crab, salmon, sardine, anchovy, chicken, beef, ham, bacon, sausage, chorizo, turkey, bread, tortilla, flatbread, bagel, english muffin, cracker,
  crouton, breadcrumbs, cereal, granola, oat, rice, pasta, spaghetti, macaroni, noodle, flour, cornmeal, cornstarch, sugar, brown sugar, baking powder,
  baking soda, yeast, salt, pepper, cinnamon, oregano, basil, vanilla, vanilla extract, cocoa powder, chocolate, chocolate chip, chocolate syrup,
  maple syrup, molasses, honey, jam, jelly, marmalade, flaxseed, wheat germ, psyllium husk, walnut, almond, pecan, cashew, peanut, chestnut spread,
  frosting, cooking spray, popcorn, quinoa`

/** Other spellings, other languages on the packages of the tuning half, and brands that make one thing. */
const SAID_OTHERWISE = {
  yoghurt: 'yogurt', ketch: 'ketchup', mayo: 'mayonnaise', crabmeat: 'crab', albacore: 'tuna', 'whole kernel': 'corn', beanz: 'bean',
  'flax seed': 'flaxseed', shoyu: 'soy sauce', cacao: 'cocoa powder', 'cacao powder': 'cocoa powder', 'whipping cream': 'cream',
  'double cream': 'cream', 'heavy cream': 'cream', 'whipped butter': 'butter', 'pepper sauce': 'hot sauce', 'black pepper': 'pepper', 'sea salt': 'salt', sel: 'salt',
  poivre: 'pepper', chocolat: 'chocolate', 'pain au lait': 'bread', butterkeks: 'cookie', bbq: 'barbecue sauce',
  // Brands
  nutella: 'chocolate spread', "french's": 'mustard', "hellmann's": 'mayonnaise', kikkoman: 'soy sauce', tabasco: 'hot sauce', cholula: 'hot sauce',
  sriracha: 'hot sauce', jif: 'peanut butter', skippy: 'peanut butter', 'peter pan': 'peanut butter', chobani: 'yogurt', stonyfield: 'yogurt',
  vlasic: 'pickle', "smucker's": 'jam', 'smart balance': 'margarine', becel: 'margarine', philadelphia: 'cream cheese', swanson: 'broth',
  "campbell's": 'soup', progresso: 'soup', "bush's": 'bean', 'king arthur': 'flour', 'rice a roni': 'rice', "uncle ben's": 'rice', barilla: 'pasta',
  pomi: 'tomato', pace: 'salsa', craisins: 'cranberry', marmite: 'yeast extract', 'lea perrins': 'worcestershire sauce', a1: 'steak sauce',
}

/** What a package says about something else than its content. These words are taken out of the line and name nothing. */
export const NOTHING = [
  'orange juice', 'apple juice', 'tomato juice', 'vegetable juice', 'juice', 'french roast', 'butter flavor', 'milk chocolate', 'root beer', 'ginger ale',
  'chili with beans', 'chili', 'fruits vegetables', 'butter lettuce', 'gluten free', 'egg free', 'dairy free', 'nut free', 'fat free',
]

/** A soup names what is in it on its label. Only the soup is an ingredient. */
export const SOUP = ['cream of', 'chicken noodle', 'with rice', 'with bacon', 'vegetable beef', 'soup', 'bisque', 'split pea']

/** Words of a soup tin that are often read as a line of their own. Beside a soup they name nothing. */
export const IN_SOUP = ['chicken', 'beef', 'noodle', 'mushroom', 'cream', 'bacon', 'broccoli']

export const TEXT_FOODS = new Map([...list(PLAIN).map((name) => [name, name]), ...Object.entries(SAID_OTHERWISE)])
