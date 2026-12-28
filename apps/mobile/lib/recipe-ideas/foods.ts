/**
 * Foods that the splitter for spoken ingredients (spoken.ts) knows besides the family's own names. It is
 * a list of things people have in a kitchen, in the words they say. It is no list of allergens and
 * decides nothing about a recipe: a food that is missing here is shown as "Not understood", with "Add".
 *
 * Names of two and more words are here when their parts say something else ("peanut butter" is not
 * "butter"), because the longest name wins.
 */
const LISTS = [
  // Vegetables
  `artichoke, artichoke hearts, arugula, asparagus, avocado, bamboo shoots, bean sprouts, beet, bell pepper, red pepper, green pepper,
  yellow pepper, orange pepper, red bell pepper, green bell pepper, yellow bell pepper, orange bell pepper, bok choy, broccoli, broccolini,
  brussels sprouts, sprouts, butternut squash, cabbage, red cabbage, napa cabbage, carrot, baby carrots, cauliflower, cauliflower rice, celery,
  celery root, celeriac, chard, swiss chard, chicory, chili, chili pepper, collard greens, corn, corn on the cob, baby corn, sweetcorn, cucumber,
  daikon, eggplant, endive, fennel, garlic, garlic cloves, ginger, green beans, green onion, horseradish, jalapeno, kale, kohlrabi, leek, lettuce,
  romaine, romaine lettuce, iceberg lettuce, mushroom, okra, olives, green olives, black olives, onion, red onion, yellow onion, white onion, sweet onion,
  parsnip, peas, snow peas, sugar snap peas, snap peas, pepper, peppers, pickles, potato, sweet potato, radish, rhubarb, rutabaga, salad, salad mix, mixed greens,
  shallot, spinach, baby spinach, squash, spaghetti squash, acorn squash, sun dried tomatoes, swede, tomato, cherry tomatoes, grape tomatoes, roma tomatoes,
  turnip, watercress, yam, zucchini, veggies, vegetables, mixed vegetables, stir fry vegetables, seaweed, nori, pumpkin, plantain`,
  // Fruit
  `apple, applesauce, apricot, banana, berries, blackberries, blueberries, cantaloupe, cherries, clementine, coconut, cranberries, currants, dates,
  dragon fruit, figs, fruit, grapefruit, grapes, guava, honeydew, kiwi, lemon, lime, lychee, mandarin, mango, melon, nectarine, orange, papaya, passion fruit,
  peach, pear, persimmon, pineapple, plum, pomegranate, prunes, raisins, raspberries, strawberries, tangerine, watermelon`,
  // Dairy and eggs, and what stands in for them
  `egg, egg white, egg yolk, milk, whole milk, skim milk, low fat milk, chocolate milk, almond milk, coconut milk, oat milk, soy milk, rice milk,
  cashew milk, hemp milk, buttermilk, condensed milk, sweetened condensed milk, evaporated milk, powdered milk, milk powder, butter, unsalted butter, salted butter,
  vegan butter, margarine, ghee, cream, heavy cream, whipping cream, whipped cream, double cream, single cream, coconut cream, sour cream, half and half,
  creme fraiche, creamer, coffee creamer, yogurt, greek yogurt, plain yogurt, coconut yogurt, vanilla yogurt, kefir, cheese, american cheese, blue cheese, brie, cheddar,
  cheddar cheese, cottage cheese, cream cheese, feta, feta cheese, goat cheese, gouda, gruyere, halloumi, mascarpone, monterey jack, mozzarella,
  mozzarella cheese, paneer, parmesan, parmesan cheese, pecorino, pepper jack, provolone, queso fresco, ricotta, ricotta cheese, string cheese, swiss cheese,
  vegan cheese, shredded cheese, grated cheese, sliced cheese`,
  // Meat, fish and other protein
  `bacon, turkey bacon, beef, ground beef, minced beef, mince, beef stew meat, stew meat, brisket, roast beef, steak, corned beef, chicken, chicken breast,
  chicken thighs, chicken legs, chicken wings, chicken drumsticks, drumsticks, chicken tenders, chicken nuggets, chicken sausage, ground chicken, rotisserie chicken,
  whole chicken, chorizo, deli meat, duck, ground meat, ground pork, ground turkey, ham, hot dogs, italian sausage, lamb, ground lamb, lamb chops, lunch meat, meat,
  meatballs, pepperoni, pork, pork belly, pork chops, pork loin, pork shoulder, pork tenderloin, pulled pork, prosciutto, ribs, salami, sausage, short ribs, turkey,
  turkey breast, veal, venison, anchovies, calamari, catfish, clams, cod, crab, crab meat, fish, fish sticks, fish fillets, haddock, halibut, herring, lobster, mackerel,
  mussels, octopus, oysters, prawns, salmon, smoked salmon, sardines, scallops, sea bass, seafood, shrimp, squid, tilapia, trout, tuna, tofu, silken tofu, firm tofu,
  tempeh, seitan, edamame, veggie burgers, burgers, burger patties`,
  // Grains, bread and pasta
  `rice, brown rice, white rice, basmati rice, jasmine rice, wild rice, arborio rice, sushi rice, fried rice, rice noodles, rice paper, rice cakes, pasta, spaghetti,
  penne, macaroni, mac and cheese, fettuccine, linguine, rigatoni, fusilli, farfalle, lasagna, lasagna noodles, lasagna sheets, ravioli, tortellini, gnocchi, orzo, noodles,
  egg noodles, ramen, ramen noodles, udon, udon noodles, soba, soba noodles, glass noodles, couscous, quinoa, bulgur, barley, farro, millet, polenta, grits, cornmeal, oats, oatmeal,
  rolled oats, granola, cereal, bread, white bread, whole wheat bread, sourdough, sourdough bread, rye bread, garlic bread, bagels, baguette, buns, burger buns,
  hamburger buns, hot dog buns, rolls, dinner rolls, croissants, english muffins, naan, pita, pita bread, tortillas, flour tortillas, corn tortillas, taco shells, wraps, breadcrumbs,
  panko, croutons, crackers, graham crackers, stuffing, pizza dough, pizza, pizza crust, frozen pizza, puff pastry, phyllo dough, pie crust, flour, all purpose flour, bread flour,
  whole wheat flour, almond flour, coconut flour, rice flour, self rising flour, cornstarch, yeast, pancake mix, tortilla chips, potato chips, chips, corn chips,
  french fries, fries, tater tots, hash browns, mashed potatoes, popcorn, pretzels, waffles, pancakes, dumplings, pierogi, wontons, wonton wrappers`,
  // Beans, nuts and seeds
  `beans, black beans, kidney beans, pinto beans, white beans, cannellini beans, navy beans, baked beans, refried beans, lima beans, butter beans, black eyed peas,
  split peas, chickpeas, lentils, red lentils, green lentils, hummus, nuts, almonds, cashews, hazelnuts, macadamia nuts, peanuts, pecans, pine nuts, pistachios, walnuts, mixed nuts,
  chia seeds, flax seeds, pumpkin seeds, sesame seeds, sunflower seeds, poppy seeds, peanut butter, almond butter, cashew butter, sunflower butter, tahini, nutella`,
  // Tins, sauces and condiments
  `canned tomatoes, crushed tomatoes, diced tomatoes, tomato paste, tomato sauce, tomato soup, tomato juice, pasta sauce, marinara, marinara sauce, spaghetti sauce, alfredo sauce, pizza sauce,
  pesto, salsa, guacamole, enchilada sauce, soy sauce, tamari, teriyaki sauce, hoisin sauce, oyster sauce, fish sauce, worcestershire sauce, hot sauce, sriracha, chili sauce, sweet chili sauce,
  sweet and sour sauce, barbecue sauce, bbq sauce, steak sauce, cranberry sauce, ketchup, mustard, dijon mustard, mayonnaise, mayo, relish, ranch, ranch dressing, salad dressing, caesar dressing,
  italian dressing, vinegar, white vinegar, apple cider vinegar, balsamic vinegar, red wine vinegar, white wine vinegar, rice vinegar, broth, stock, chicken broth, chicken stock, beef broth,
  beef stock, vegetable broth, vegetable stock, bone broth, bouillon, bouillon cubes, stock cubes, gravy, soup, chicken soup, cream of mushroom soup, cream of chicken soup, curry paste, red curry paste,
  green curry paste, miso, miso paste, gochujang, kimchi, sauerkraut, capers, jam, jelly, marmalade, honey, maple syrup, syrup, corn syrup, chocolate syrup, agave, molasses, lemon juice, lime juice, orange juice,
  apple juice, coconut water`,
  // Oil, spices and herbs
  `oil, olive oil, extra virgin olive oil, vegetable oil, canola oil, coconut oil, sesame oil, avocado oil, peanut oil, sunflower oil, cooking spray, shortening, lard, salt, sea salt, kosher salt,
  garlic salt, black pepper, white pepper, cayenne, cayenne pepper, red pepper flakes, chili flakes, chili powder, paprika, smoked paprika, cumin, coriander, turmeric, curry, curry powder, garam masala,
  cinnamon, nutmeg, cloves, allspice, cardamom, star anise, ground ginger, garlic powder, onion powder, italian seasoning, taco seasoning, old bay, five spice, bay leaves, basil, cilantro, chives, dill, mint,
  oregano, parsley, rosemary, sage, tarragon, thyme, lemongrass, herbs, saffron, vanilla, vanilla extract`,
  // Baking, sweets and drinks
  `sugar, brown sugar, white sugar, powdered sugar, icing sugar, cane sugar, baking powder, baking soda, cocoa, cocoa powder, chocolate, dark chocolate, milk chocolate, white chocolate, chocolate chips, gelatin,
  jello, marshmallows, sprinkles, cake mix, brownie mix, cake, cookies, ice cream, frosting, whipped topping, coffee, tea, water, sparkling water, soda, juice, wine, red wine, white wine, beer`,
]

export const FOODS: readonly string[] = LISTS.flatMap((list) => list.split(',').map((name) => name.trim().replace(/\s+/g, ' ')))
