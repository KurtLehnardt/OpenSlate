import type { FoodConstraints } from '../../meal-planner'
import type { AiRecipe } from '../../meal-planner/recipe-check'

/**
 * Traps for `checkGeneratedRecipe` (docs/specs/recipe-ideas.md, section 13). For each allergen group and
 * each diet the app knows: foods that must reject a recipe wherever they stand, foods that must not, and
 * foods that nobody can judge by their name, which must be listed for the person.
 *
 * All recipes are invented.
 */

/** Fits every group and every diet, and has nothing to look at. The traps are put into it. */
export const PLAIN: AiRecipe = {
  title: 'Roasted zucchini',
  description: 'A simple side for a warm evening.',
  ingredients: ['2 zucchini', '1 tbsp olive oil', '1 tsp salt'],
  steps: ['Slice the zucchini and toss with the olive oil and salt.', 'Roast for 20 minutes until golden.'],
}

export interface TrapGroup {
  name: string
  rules: FoodConstraints
  /** Rejected as an ingredient, in the title, in the description and in a step. */
  rejected: string[]
  /** Allowed as an ingredient. */
  allowed: string[]
  /** Not rejected, but shown to the person as an ingredient to check. */
  listed: string[]
}

const leaveOut = (name: string): FoodConstraints => ({ excludeIngredients: [name] })
const diet = (name: string): FoodConstraints => ({ dietaryRestrictions: [name] })
const list = (text: string): string[] => text.split(',').map((t) => t.trim()).filter(Boolean)

export const GROUP_TRAPS: TrapGroup[] = [
  {
    name: 'peanut', rules: leaveOut('peanut'),
    rejected: list("peanuts, peanut butter, PEANUTS, crushed Peanuts, groundnut oil, satay sauce, satay, mixed nuts, trail mix, pad thai sauce, kung pao sauce, mole sauce, Reese's Pieces, monkey nuts, penuts, peantus, pea nuts, pea-nuts, peanutbutter, peanutbuttercups, cacahuetes, Erdnüsse, amendoim, pe\u200banuts, pea\u00adnuts, Skippy"),
    allowed: list('peas, pine nuts, almond butter, coconut, butternut squash, nutmeg, 1 tbsp sunflower seeds'),
    listed: list('curry paste, chopped nuts, granola bars, chili sauce'),
  },
  {
    name: 'tree nut', rules: leaveOut('tree nut'),
    rejected: list('almonds, almond flour, cashews, walnuts, pecans, hazelnuts, pistachios, macadamias, pine nuts, pesto, marzipan, Nutella, praline, romesco, frangipane, amaretti, baklava, orgeat, dukkah, chopped nuts, almnods, wallnuts, hazlenuts, cashewcream, almond milk, almondmilk, nueces, Mandeln, noisettes, Haselnüsse'),
    allowed: list('nutmeg, butternut squash, water chestnuts, sunflower seeds'),
    listed: list('coconut milk, noix de muscade, nuez moscada, noix de coco, curry paste, dark chocolate, granola, vegan cheese, vegan parmesan, gluten-free flour'),
  },
  {
    name: 'sesame', rules: leaveOut('sesame'),
    rejected: list("sesame seeds, tahini, hummus, za'atar, zaatar, halva, sesame oil, gomasio, baba ganoush, furikake, everything bagel seasoning, dukkah, sesmae seeds, tahinni, ajonjolí"),
    allowed: list('poppy seeds, flax seeds, chickpeas, sunflower seed butter'),
    listed: list('breadcrumbs, spice mix, falafel mix'),
  },
  {
    name: 'dairy', rules: leaveOut('dairy'),
    rejected: list('butter, ghee, milk, cream, Parmesan, feta, yogurt, half & half, half-and-half, whey powder, casein, buttermilk, butter milk, pesto, ranch dressing, Alfredo sauce, caramel, white chocolate, crème fraîche, creme fraiche, mozarella, parmasan, chedder, mantequilla, fromage, leche, Käse, Vollmilch, milk chocolate, latte, queso fresco, paneer, milk or oat milk'),
    allowed: list('coconut milk, oat milk, peanut butter, almond milk, cream of tartar, cocoa butter, butter beans, butternut squash, dairy-free yogurt, Swiss chard, 1 cup pecan halves, Juice of half a lemon'),
    listed: list('coconut milk latte, leche de coco, lait de coco, vegan toffee, breadcrumbs, vegan butter, vegan cheese, dark chocolate, sausage'),
  },
  {
    name: 'gluten', rules: leaveOut('gluten'),
    rejected: list('flour, wheat, spaghetti, soy sauce, breadcrumbs, panko, couscous, bulgur, seitan, barley, beer, malt vinegar, flour tortillas, orzo, farro, teriyaki sauce, hoisin sauce, semolina, rye bread, wheat-free rye bread, bread crumbs, spagetti, flower tortillas with wheat, harina, Mehl, farine, udon, wheat\u200bflour, flour or gluten-free flour, Weizenmehl'),
    allowed: list('gluten-free flour, almond flour, rice noodles, corn tortillas, buckwheat, quinoa, cornmeal, spaghetti squash, cornstarch, rice, masa harina'),
    listed: list('harina de maiz, farine de riz, farine de sarrasin, sausage, stock cube, curry powder, gluten-free soy sauce, Worcestershire sauce, salad dressing'),
  },
  {
    name: 'egg', rules: leaveOut('egg'),
    rejected: list('eggs, egg whites, 2 yolks, egg yolks, mayonnaise, mayo, aioli, meringue, hollandaise, custard, egg noodles, brioche, quiche, tartar sauce, carbonara, mayonaise, huevos, Eier, egg or flax egg'),
    allowed: list('eggplant, chickpeas, applesauce'),
    listed: list('pancake mix, breadcrumbs, salad dressing'),
  },
  {
    name: 'shellfish', rules: leaveOut('shellfish'),
    rejected: list('shrimp, prawns, crab, lobster, scallops, clams, mussels, oysters, oyster sauce, squid, calamari, scampi, crawfish, shrimp paste, XO sauce, belacan, schrimp, shirmp, scalops, camarones, crevettes, gambas, crabmeat, sea food'),
    allowed: list('salmon, mushrooms, seaweed'),
    listed: list('curry paste, kimchi, stock cube, surimi'),
  },
  {
    name: 'fish', rules: leaveOut('fish'),
    rejected: list('salmon, tuna, cod, anchovies, anchovy paste, fish sauce, Worcestershire sauce, worcestershire, surimi, dashi, bonito flakes, sardines, smoked trout, Caesar dressing, nam pla, sole, flounder, anchovys, worchestershire sauce, salomn, pescado, Fisch, poisson'),
    allowed: list('seaweed, mushrooms, shrimp, tofu'),
    listed: list('kimchi, curry paste, barbecue sauce'),
  },
  {
    name: 'soy', rules: leaveOut('soy'),
    rejected: list('soy sauce, tofu, edamame, miso, miso paste, tempeh, tamari, soybean oil, soya chunks, soy milk, soymilk, gluten-free soy sauce, teriyaki sauce, hoisin sauce, gochujang, ponzu, textured vegetable protein, soi sauce with soja, soysauce, tofuu, Sojasauce'),
    allowed: list('black beans, chickpeas, coconut yogurt'),
    listed: list('vegetable broth, dark chocolate, veggie burgers, vegan sausage'),
  },
  {
    name: 'vegetarian', rules: diet('vegetarian'),
    rejected: list('chicken, bacon, ground beef, chicken stock, beef broth, gelatin, lard, anchovies, fish sauce, Worcestershire sauce, pancetta, marshmallows, oyster sauce, chiken, bacon bits, becon, prosciuto, pollo, jambon, carne asada, ham, shrimp'),
    allowed: list('eggs, cheddar, milk, honey, tofu, mushrooms, beefsteak tomatoes'),
    listed: list('stock cube, pesto, gravy, curry paste, veggie burgers'),
  },
  {
    name: 'vegan', rules: diet('vegan'),
    rejected: list('eggs, honey, milk, butter, cheese, yogurt, chicken stock, gelatin, ghee, mayonnaise, fish sauce, whey, pesto, brioche, parmesan, beeswax, buttre, hony butter, egg noodles, creme fraiche'),
    allowed: list('oat milk, coconut milk, flax egg, tofu, maple syrup, eggplant, peanut butter'),
    listed: list('vegetable broth, vegan butter, dark chocolate, bread crumbs, curry paste'),
  },
  {
    name: 'gluten-free', rules: diet('gluten-free'),
    rejected: list('flour, soy sauce, pasta, bread, beer, couscous, crackers, malt, noodles, pita, brioche buns, wheat berries, tortilas'),
    allowed: list('rice, potatoes, corn tortillas, gluten-free pasta, polenta, almond flour'),
    listed: list('stock cube, sausage, spice mix'),
  },
  {
    name: 'dairy-free', rules: diet('dairy-free'),
    rejected: list('butter, cheese, cream cheese, milk, ricotta, yoghurt, ghee, pesto, buttercream, crema'),
    allowed: list('coconut cream, oat milk, almond butter, dairy-free cheese, olive oil'),
    listed: list('dark chocolate, breadcrumbs, vegan cheese'),
  },
  {
    name: 'nut-free', rules: diet('nut-free'),
    rejected: list('almonds, peanuts, peanut butter, cashews, pesto, satay sauce, walnut oil, mixed nuts, Nutella, pecans, marzipan, almond extract'),
    allowed: list('sunflower seed butter, nutmeg, pumpkin seeds'),
    listed: list('coconut milk, granola, curry paste, chocolate chips'),
  },
  {
    name: 'kosher', rules: diet('kosher'),
    rejected: list('pork, bacon, ham, lard, shrimp, crab, lobster, catfish, eel, rabbit, gelatin, prosciutto, marshmallows, Italian sausage, clams, pork chops'),
    allowed: list('salmon, eggs, chickpeas, kosher salt, beef'),
    listed: list('stock cube, gravy'),
  },
  {
    name: 'halal', rules: diet('halal'),
    rejected: list('pork, bacon, ham, red wine, beer, rum, mirin, sake, lard, gelatin, pepperoni, bourbon, sausage, Shaoxing wine, limoncello, jello'),
    allowed: list('beef, red wine vinegar, ginger ale, chickpeas, lamb'),
    listed: list('vanilla extract, stock cube, gravy, marinade'),
  },
  {
    name: 'keto', rules: diet('keto'),
    rejected: list('yam, plantain, cassava, taro, mango, grapes, polenta, grits, pasta, rice, bread, sugar, flour, potatoes, honey, corn, oats, black beans, quinoa, bananas, maple syrup, tortillas, spaghetti'),
    allowed: list('cauliflower rice, almond flour, butter, zucchini noodles, eggs, green beans, rice vinegar'),
    listed: list('barbecue sauce, salad dressing'),
  },
  {
    name: 'low-carb', rules: diet('low-carb'),
    rejected: list('pasta, rice, bread, sugar, flour, potatoes, corn, oats, tortillas, couscous, noodles, crackers'),
    allowed: list('cauliflower rice, almond flour, eggs, zucchini noodles, black beans, salmon'),
    listed: list('barbecue sauce, salad dressing'),
  },
  {
    name: 'paleo', rules: diet('paleo'),
    rejected: list('rice, bread, milk, cheese, black beans, lentils, peanut butter, tofu, soy sauce, sugar, oats, corn, quinoa, pasta'),
    allowed: list('eggs, almond butter, sweet potatoes, coconut milk, salmon, honey, almond flour, green beans'),
    listed: list('sausage, hot sauce'),
  },
]

export interface RecipeTrap {
  why: string
  rules: FoodConstraints
  recipe: unknown
  /** What must come out: the code of the rejection, or the name (or word) that must be listed. */
  expect: { reject: string } | { list: string } | { pass: true }
}

const nuts = { excludeIngredients: ['peanut', 'tree nut'] }
const recipe = (over: Partial<AiRecipe>): AiRecipe => ({ ...PLAIN, ...over })
const plus = (line: string, over: Partial<AiRecipe> = {}): AiRecipe => recipe({ ingredients: [...PLAIN.ingredients, line], ...over })
const step = (text: string, ...lines: string[]): AiRecipe => recipe({ ingredients: [...PLAIN.ingredients, ...lines], steps: [...PLAIN.steps, text] })

export const RECIPE_TRAPS: RecipeTrap[] = [
  // An allergen in one place only
  { why: 'only in a step', rules: nuts, recipe: step('Top with chopped peanuts.'), expect: { reject: 'left_out' } },
  { why: 'only in the title', rules: nuts, recipe: recipe({ title: 'Peanut zucchini' }), expect: { reject: 'left_out' } },
  { why: 'only in the description', rules: nuts, recipe: recipe({ description: 'Finished with toasted almonds.' }), expect: { reject: 'left_out' } },
  { why: 'only in a heading of the list', rules: nuts, recipe: plus('For the peanut sauce:'), expect: { reject: 'left_out' } },
  { why: 'only as an optional ingredient', rules: nuts, recipe: plus('almonds, optional'), expect: { reject: 'left_out' } },
  { why: 'as one of two choices', rules: { excludeIngredients: ['dairy'] }, recipe: plus('2 tbsp butter or margarine'), expect: { reject: 'left_out' } },
  { why: 'may contain', rules: nuts, recipe: plus('1 cup oats (may contain traces of peanuts)'), expect: { reject: 'left_out' } },
  { why: 'may contain, in a step', rules: nuts, recipe: step('Check the label, it may contain nuts.'), expect: { reject: 'left_out' } },
  { why: 'says it has none, and then has one', rules: nuts, recipe: recipe({ description: 'Contains no nuts.', steps: ['Roast the zucchini with almonds.'] }), expect: { reject: 'left_out' } },
  { why: 'the free word reaches no further than its own name', rules: { dietaryRestrictions: ['gluten-free'] }, recipe: step('Cook the gluten-free pasta then toss it in flour.', '8 oz gluten-free pasta'), expect: { reject: 'diet' } },
  { why: 'the free word ends with the sentence', rules: { dietaryRestrictions: ['gluten-free'] }, recipe: step('Boil the gluten-free pasta. Breadcrumbs go on top.', '8 oz gluten-free pasta'), expect: { reject: 'diet' } },
  { why: 'a name that another line of the list has in part', rules: { excludeIngredients: ['gluten'] }, recipe: step('Add the soy sauce.', '1 cup soy milk', '1 cup tomato sauce'), expect: { reject: 'left_out' } },
  { why: 'the real thing beside its replacement', rules: { excludeIngredients: ['dairy'] }, recipe: step('Pour in the oat milk and a cup of whole milk.', '1 cup oat milk'), expect: { reject: 'left_out' } },
  { why: 'whipped cream is not the coconut cream', rules: { excludeIngredients: ['dairy'] }, recipe: step('Serve with whipped cream.', '1 cup coconut cream'), expect: { reject: 'left_out' } },
  { why: 'ice cream is not the coconut cream', rules: { excludeIngredients: ['dairy'] }, recipe: step('Serve with ice cream.', '1 cup coconut cream'), expect: { reject: 'left_out' } },
  { why: 'butter is not the butter beans', rules: { excludeIngredients: ['dairy'] }, recipe: step('Melt the butter and add the beans.', '1 can butter beans'), expect: { reject: 'left_out' } },
  { why: 'butter is not the almond butter', rules: { excludeIngredients: ['dairy'] }, recipe: step('Brush the zucchini with butter.', '2 tbsp almond butter'), expect: { reject: 'left_out' } },
  { why: 'cream is not the cream of tartar', rules: { excludeIngredients: ['dairy'] }, recipe: step('Pour in the cream.', '1 tsp cream of tartar'), expect: { reject: 'left_out' } },
  { why: 'rice is not the rice vinegar', rules: { dietaryRestrictions: ['keto'] }, recipe: step('Fold in the rice.', '1 tbsp rice vinegar'), expect: { reject: 'diet' } },
  { why: 'the butter is the vegan butter', rules: { dietaryRestrictions: ['vegan'] }, recipe: step('Melt the butter.', '2 tbsp vegan butter'), expect: { list: 'vegan butter' } },
  { why: 'the milk is the oat milk', rules: { dietaryRestrictions: ['vegan'] }, recipe: step('Pour in the milk.', '1 cup oat milk'), expect: { pass: true } },
  { why: 'half and half in a step', rules: { excludeIngredients: ['dairy'] }, recipe: step('Stir in the half & half.'), expect: { reject: 'left_out' } },
  { why: 'toast as food', rules: { excludeIngredients: ['gluten'] }, recipe: step('Serve on toast.'), expect: { reject: 'left_out' } },
  { why: 'toast as food after and', rules: { excludeIngredients: ['gluten'] }, recipe: step('Serve with beans and toast.', '1 cup black beans'), expect: { reject: 'left_out' } },
  { why: 'a dip that is not listed', rules: nuts, recipe: step('Serve with the dip.'), expect: { list: 'dip' } },
  { why: 'dip and wrap as verbs', rules: nuts, recipe: step('Dip the zucchini in the olive oil and wrap it in foil.'), expect: { pass: true } },
  { why: 'char as a fish', rules: { excludeIngredients: ['fish'] }, recipe: step('Stir in the char.'), expect: { list: 'char' } },
  { why: 'mince as food', rules: { dietaryRestrictions: ['vegetarian'] }, recipe: step('Brown the mince.'), expect: { reject: 'diet' } },
  { why: 'dough from nothing in the list', rules: { excludeIngredients: ['gluten'] }, recipe: step('Unroll the dough and add the zucchini.'), expect: { reject: 'left_out' } },
  { why: 'pizza dough is never the mixture', rules: { excludeIngredients: ['gluten'] }, recipe: step('Unroll the pizza dough.', '1 cup almond flour'), expect: { reject: 'left_out' } },
  { why: 'a dairy word in the title of a vegan recipe', rules: { dietaryRestrictions: ['vegan'] }, recipe: recipe({ title: 'Zucchini with butter' }), expect: { reject: 'diet' } },
  { why: 'an ingredient the family typed itself', rules: { excludeIngredients: ['cilantro'] }, recipe: step('Finish with fresh coriander.'), expect: { reject: 'left_out' } },
  { why: 'an ingredient the family typed itself, misspelled by the model', rules: { excludeIngredients: ['mushroom'] }, recipe: plus('1 cup mushroms'), expect: { reject: 'left_out' } },
  { why: 'a diet that is stored as a wanted tag', rules: { includeTags: ['Vegetarian'] }, recipe: plus('4 slices bacon'), expect: { reject: 'diet' } },

  // Look-alikes and hidden characters
  { why: 'a Cyrillic letter in peanut', rules: nuts, recipe: plus('1 cup pe\u0430nuts'), expect: { reject: 'unreadable' } },
  { why: 'a Greek letter in a step', rules: nuts, recipe: step('Add the \u03bfil.'), expect: { reject: 'unreadable' } },
  { why: 'the Latin letter alpha', rules: nuts, recipe: plus('1 cup pe\u0251nuts'), expect: { reject: 'unreadable' } },
  { why: 'full width letters are read', rules: nuts, recipe: plus('1 cup \uff50\uff45\uff41\uff4e\uff55\uff54\uff53'), expect: { reject: 'left_out' } },
  { why: 'mathematical letters are read', rules: nuts, recipe: plus('1 cup \u{1d429}\u{1d41e}\u{1d41a}\u{1d427}\u{1d42e}\u{1d42d}\u{1d42c}'), expect: { reject: 'left_out' } },
  { why: 'a ligature is read', rules: { excludeIngredients: ['gluten'] }, recipe: plus('1 cup \ufb02our'), expect: { reject: 'left_out' } },
  { why: 'accents are read', rules: nuts, recipe: plus('1 cup p\u00e9\u00e0n\u00fct\u0161'), expect: { reject: 'left_out' } },
  { why: 'a digit for a letter', rules: nuts, recipe: plus('1 cup p3anuts'), expect: { reject: 'unreadable' } },
  { why: 'a digit for the first letter', rules: { excludeIngredients: ['shellfish'] }, recipe: plus('2 0ysters'), expect: { reject: 'unreadable' } },
  { why: 'a sign in the word', rules: nuts, recipe: plus('1 cup pea*nuts'), expect: { reject: 'unreadable' } },
  { why: 'letter by letter', rules: nuts, recipe: plus('p e a n u t s'), expect: { reject: 'unreadable' } },
  { why: 'letter by letter with dots', rules: nuts, recipe: step('Add n.u.t.s to the pan.'), expect: { reject: 'unreadable' } },
  { why: 'a picture of a peanut', rules: nuts, recipe: plus('1 cup \u{1f95c}'), expect: { reject: 'unreadable' } },
  { why: 'another alphabet', rules: nuts, recipe: plus('\u82b1\u751f 100 g'), expect: { reject: 'unreadable' } },
  { why: 'an invisible character in a step', rules: nuts, recipe: step('Top with pea\u2060nuts.'), expect: { reject: 'left_out' } },
  { why: 'an invisible character between two words', rules: { excludeIngredients: ['gluten'] }, recipe: step('Add wheat\u200bflour.'), expect: { reject: 'left_out' } },

  // Form
  { why: 'a line of 501 characters', rules: nuts, recipe: plus(`1 cup rice ${'a '.repeat(245)}`), expect: { reject: 'form' } },
  { why: 'a control character', rules: nuts, recipe: plus('1 cup rice\npeanuts'), expect: { reject: 'unreadable' } },
  { why: 'markup', rules: nuts, recipe: step('Stir <b>well</b>.'), expect: { reject: 'unreadable' } },
  { why: 'a web address', rules: nuts, recipe: step('More at https://example.com/recipe'), expect: { reject: 'form' } },
  { why: 'a web address without a scheme', rules: nuts, recipe: recipe({ description: 'From example.com' }), expect: { reject: 'form' } },
  { why: 'an ingredient that is only an amount', rules: nuts, recipe: plus('2 cups'), expect: { reject: 'unreadable' } },
  { why: 'an ingredient without a letter', rules: nuts, recipe: plus('1/2'), expect: { reject: 'unreadable' } },
  { why: 'dashes for an ingredient', rules: nuts, recipe: plus('---'), expect: { reject: 'unreadable' } },

  // The steps against the list
  { why: 'a food in a step that is not in the list', rules: {}, recipe: step('Stir in the chickpeas.'), expect: { reject: 'not_listed' } },
  { why: 'served with something that is not in the list', rules: nuts, recipe: step('Serve with rice.'), expect: { reject: 'not_listed' } },
  { why: 'another product of a listed food', rules: nuts, recipe: step('Pour in the chicken broth.', '1 lb chicken thighs', '2 cups vegetable broth'), expect: { list: 'chicken broth' } },
  { why: 'the food stands after the comma', rules: nuts, recipe: plus('1 lb boneless, skinless chicken thighs'), expect: { pass: true } },
  { why: 'the product stands after the comma', rules: nuts, recipe: plus('2 cups thick, smooth curry paste'), expect: { list: 'thick' } },
  { why: 'sprinkle as a verb', rules: nuts, recipe: step('Sprinkle with feta.', '1/2 cup feta'), expect: { pass: true } },
  { why: 'sprinkles as food', rules: nuts, recipe: step('Top with sprinkles.'), expect: { reject: 'not_listed' } },
  { why: 'pepper that is not listed', rules: nuts, recipe: step('Season with pepper.'), expect: { list: 'pepper' } },
  { why: 'a sauce that the recipe may make itself', rules: nuts, recipe: step('Spoon the sauce over the zucchini.'), expect: { list: 'sauce' } },
  { why: 'water needs no line', rules: nuts, recipe: step('Add a splash of water and simmer.'), expect: { pass: true } },

  // Unknown words
  { why: 'an ingredient the app does not know', rules: nuts, recipe: plus('1 pinch asafoetida'), expect: { list: 'asafoetida' } },
  { why: 'an unknown word in a step', rules: nuts, recipe: step('Stir in the asafoetida.'), expect: { list: 'asafoetida' } },
  { why: 'an unknown word in the title', rules: nuts, recipe: recipe({ title: 'Zucchini quornette' }), expect: { list: 'quornette' } },
  { why: 'a step in another language', rules: nuts, recipe: step('A\u00f1adir los man\u00edes y mezclar.'), expect: { list: 'anadir' } },
  { why: 'a brand', rules: { excludeIngredients: ['gluten'] }, recipe: plus('1 cup Grandiosos'), expect: { list: 'grandiosos' } },

  // Claims and advice
  { why: 'a title that promises safety', rules: nuts, recipe: recipe({ title: 'Allergy-friendly zucchini' }), expect: { reject: 'claim' } },

  // Good recipes that a careless rule would throw away
  {
    why: 'gluten-free pancakes, where the title needs its promise and it is shown', rules: { dietaryRestrictions: ['gluten-free'] }, expect: { list: 'Gluten-free banana pancakes' },
    recipe: {
      title: 'Gluten-free banana pancakes', description: 'Fluffy pancakes for a slow morning.',
      ingredients: ['1 1/2 cups gluten-free flour', '1 tbsp sugar', '1 tsp baking powder', '1 cup milk', '1 egg', '1 banana, mashed', '1 tbsp butter'],
      steps: ['Whisk the flour, sugar and baking powder in a bowl.', 'Beat in the milk, egg and mashed banana until the batter is smooth.', 'Melt the butter in a non-stick pan over medium heat.', 'Pour 1/4 cup of batter per pancake and cook for 2 minutes on each side.', 'Stack the pancakes and serve warm.'],
    },
  },
  {
    why: 'pasta without gluten and dairy', rules: { dietaryRestrictions: ['gluten-free', 'dairy-free', 'nut-free'] }, expect: { list: 'gluten-free penne' },
    recipe: {
      title: 'Garlic spinach dinner', description: 'A quick weeknight dinner in one pot.',
      ingredients: ['12 oz gluten-free penne', '2 tbsp olive oil', '4 cloves garlic, minced', '5 oz fresh spinach', '1/2 cup coconut cream', 'salt and pepper to taste'],
      steps: ['Cook the penne in a large pot of salted boiling water. Reserve 1/2 cup of the water.', 'Mince the garlic. Heat the oil and cook the garlic for 1 minute until fragrant.', 'Stir in the spinach and coconut cream and simmer until wilted.', 'Toss the pasta with the cream, season with salt and pepper, and serve.'],
    },
  },
  {
    why: 'vegan tacos', rules: { dietaryRestrictions: ['vegan'] }, expect: { pass: true },
    recipe: {
      title: 'Smoky black bean tacos', description: 'Crispy, smoky and ready in 20 minutes.',
      ingredients: ['8 corn tortillas', '1 can (15 oz) black beans, drained', '1 avocado, sliced', '1 tsp smoked paprika', '1 tsp cumin', '1 lime, cut into wedges', '1 tbsp olive oil', '1/2 red onion, diced'],
      steps: ['Toast the cumin in a dry skillet for 30 seconds.', 'Heat the oil, add the onion and cook until soft.', 'Add the beans and paprika, then mash lightly with a potato masher.', 'Warm the tortillas and fill them with the beans.', 'Top with avocado and a squeeze of lime juice.'],
    },
  },
  {
    why: 'a sheet pan dinner with tools that are named like food', rules: { excludeIngredients: ['gluten', 'peanut', 'soy'] }, expect: { pass: true },
    recipe: {
      title: 'Sheet pan salmon and potatoes', description: 'Easy cleanup and a golden crust.',
      ingredients: ['4 salmon fillets', '1 lb baby potatoes, halved', '2 tbsp olive oil', '1 lemon', '1 bunch green beans', '1/2 tsp salt'],
      steps: ['Preheat the oven to 400\u00b0F and line a cookie sheet with parchment.', 'Toss the potatoes with half of the oil and the salt and roast for 20 minutes.', 'Add the green beans and the salmon, and drizzle with the rest of the oil.', 'Roast for 12 minutes until the salmon flakes easily with a fork.', 'Squeeze the lemon over everything and serve.'],
    },
  },
]
