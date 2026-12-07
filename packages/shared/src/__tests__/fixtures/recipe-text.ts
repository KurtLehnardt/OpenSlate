/**
 * Realistic recipe text samples: clean pasted text, typed notes and the kind of
 * output on-device OCR produces from a photo of a printed recipe (stray symbols,
 * wrapped lines, hyphenated line breaks, odd bullets, shouting headings).
 */

export interface RecipeFixture {
  name: string
  text: string
  expect: {
    title: string
    ingredients: string[]
    steps: string[]
    servings?: string
    prepTime?: string
    cookTime?: string
    totalTime?: string
    /** Substrings that must appear in some warning. */
    warnings?: string[]
    /** True when no warning is allowed. */
    noWarnings?: boolean
  }
}

export const RECIPE_FIXTURES: RecipeFixture[] = [
  {
    name: 'clean blog style with all headings and metadata',
    text: `Classic Banana Pancakes

Prep Time: 10 minutes
Cook Time: 15 minutes
Servings: 4

Ingredients
1 1/2 cups all-purpose flour
3 1/2 tsp baking powder
1 tbsp white sugar
1/4 tsp salt
1 1/4 cups milk
1 egg
3 tbsp butter, melted
2 ripe bananas, mashed

Instructions
1. In a large bowl, sift together the flour, baking powder, salt and sugar.
2. Make a well in the center and pour in the milk, egg and melted butter; mix until smooth.
3. Fold in the mashed bananas.
4. Heat a lightly oiled griddle over medium-high heat and pour batter onto it.
5. Brown on both sides and serve hot.
`,
    expect: {
      title: 'Classic Banana Pancakes',
      ingredients: [
        '1 1/2 cups all-purpose flour',
        '3 1/2 tsp baking powder',
        '1 tbsp white sugar',
        '1/4 tsp salt',
        '1 1/4 cups milk',
        '1 egg',
        '3 tbsp butter, melted',
        '2 ripe bananas, mashed',
      ],
      steps: [
        'In a large bowl, sift together the flour, baking powder, salt and sugar.',
        'Make a well in the center and pour in the milk, egg and melted butter; mix until smooth.',
        'Fold in the mashed bananas.',
        'Heat a lightly oiled griddle over medium-high heat and pour batter onto it.',
        'Brown on both sides and serve hot.',
      ],
      servings: '4',
      prepTime: '10 minutes',
      cookTime: '15 minutes',
      noWarnings: true,
    },
  },
  {
    name: 'OCR of a printed card: all caps headings, bullets, wrapped lines',
    text: `GRANDMA ROSE'S MEATLOAF

SERVES 6 - PREP 15 MIN - BAKE 1 HR

INGREDIENTS
e 2 lbs ground beef
e 1 cup breadcrumbs
e 1 small onion, finely
chopped
e 2 eggs
e 1/2 cup ketchup, plus 1/4 cup
for the glaze
e 1 tsp salt

DIRECTIONS
Preheat oven to 350 degrees F. Mix the beef,
breadcrumbs, onion, eggs, 1/2 cup ketchup and
salt in a large bowl.

Shape into a loaf in a baking pan and spread the
remaining ketchup over the top.

Bake for 1 hour or until no longer pink in the
center.
`,
    expect: {
      title: "Grandma Rose's Meatloaf",
      ingredients: [
        '2 lbs ground beef',
        '1 cup breadcrumbs',
        '1 small onion, finely chopped',
        '2 eggs',
        '1/2 cup ketchup, plus 1/4 cup for the glaze',
        '1 tsp salt',
      ],
      steps: [
        'Preheat oven to 350 degrees F. Mix the beef, breadcrumbs, onion, eggs, 1/2 cup ketchup and salt in a large bowl.',
        'Shape into a loaf in a baking pan and spread the remaining ketchup over the top.',
        'Bake for 1 hour or until no longer pink in the center.',
      ],
      servings: '6',
      prepTime: '15 MIN',
      cookTime: '1 HR',
    },
  },
  {
    name: 'unicode fractions',
    text: `Sunday Pot Roast

Ingredients:
1½ lb chuck roast
½ cup red wine
¾ tsp black pepper
2 ⅓ cups beef broth
1⁄2 tsp thyme
3 carrots, cut in chunks

Directions:
Season the roast and sear it on all sides in a Dutch oven.
Add the wine, broth and thyme, then cover and cook at 325 F for 3 hours.
Add the carrots for the last hour.
`,
    expect: {
      title: 'Sunday Pot Roast',
      ingredients: [
        '1 1/2 lb chuck roast',
        '1/2 cup red wine',
        '3/4 tsp black pepper',
        '2 1/3 cups beef broth',
        '1/2 tsp thyme',
        '3 carrots, cut in chunks',
      ],
      steps: [
        'Season the roast and sear it on all sides in a Dutch oven.',
        'Add the wine, broth and thyme, then cover and cook at 325 F for 3 hours.',
        'Add the carrots for the last hour.',
      ],
    },
  },
  {
    name: 'no headings at all: heuristics sort ingredients from steps',
    text: `Quick Garlic Noodles
2 tbsp butter
3 cloves garlic, minced
8 oz spaghetti
1/4 cup grated parmesan
salt and pepper to taste
Boil the spaghetti until al dente and drain.
Melt the butter in a pan and cook the garlic for one minute.
Toss the noodles in the garlic butter and top with parmesan.`,
    expect: {
      title: 'Quick Garlic Noodles',
      ingredients: [
        '2 tbsp butter',
        '3 cloves garlic, minced',
        '8 oz spaghetti',
        '1/4 cup grated parmesan',
        'salt and pepper to taste',
      ],
      steps: [
        'Boil the spaghetti until al dente and drain.',
        'Melt the butter in a pan and cook the garlic for one minute.',
        'Toss the noodles in the garlic butter and top with parmesan.',
      ],
      warnings: ['headings'],
    },
  },
  {
    name: 'explicit Title: line and Method heading',
    text: `Recipe from the kitchen of Aunt May
Title: Lemon Drizzle Loaf
Makes: 1 loaf
Ingredients
200g butter, softened
200g caster sugar
4 eggs
200g self-raising flour
Zest and juice of 2 lemons
Method
Beat the butter and sugar until pale.
Beat in the eggs one at a time, then fold in the flour and zest.
Bake at 180C for 45 minutes, then pour over the lemon juice.`,
    expect: {
      title: 'Lemon Drizzle Loaf',
      ingredients: [
        '200g butter, softened',
        '200g caster sugar',
        '4 eggs',
        '200g self-raising flour',
        'Zest and juice of 2 lemons',
      ],
      steps: [
        'Beat the butter and sugar until pale.',
        'Beat in the eggs one at a time, then fold in the flour and zest.',
        'Bake at 180C for 45 minutes, then pour over the lemon juice.',
      ],
      servings: '1 loaf',
    },
  },
  {
    name: 'hyphenated line breaks from OCR',
    text: `Tomato Soup

Ingredients
2 tbsp olive oil
1 onion, chopped
28 oz canned crushed toma-
toes
2 cups vegetable broth
1 cup heavy cream

Instructions
Heat the oil in a large pot and cook the onion until soft-
ened.
Add the tomatoes and broth, then simmer for twenty min-
utes.
Blend until smooth and stir in the cream.`,
    expect: {
      title: 'Tomato Soup',
      ingredients: [
        '2 tbsp olive oil',
        '1 onion, chopped',
        '28 oz canned crushed tomatoes',
        '2 cups vegetable broth',
        '1 cup heavy cream',
      ],
      steps: [
        'Heat the oil in a large pot and cook the onion until softened.',
        'Add the tomatoes and broth, then simmer for twenty minutes.',
        'Blend until smooth and stir in the cream.',
      ],
    },
  },
  {
    name: 'hyphenated compound keeps its hyphen across a line break',
    text: `Biscuits
Ingredients
2 cups all-
purpose flour
1 tbsp baking powder
3/4 cup cold milk
Directions
Mix everything and bake at 425 F for 12 minutes.`,
    expect: {
      title: 'Biscuits',
      ingredients: ['2 cups all-purpose flour', '1 tbsp baking powder', '3/4 cup cold milk'],
      steps: ['Mix everything and bake at 425 F for 12 minutes.'],
    },
  },
  {
    name: 'stray OCR characters and misread leading one',
    text: `| Chocolate Chip Cookies |
~~~~~~~~~~
INGREDIENTS
| 2 1/4 cups flour
l cup butter, softened
I/2 cup brown sugar
¦ 2 cups chocolate chips
_ _ _
DIRECTIONS
1. Cream the butter and sugars together.
2. Stir in the flour and the chocolate chips.
3. Drop by spoonfuls onto a sheet and bake at 375 F for 10 minutes.
`,
    expect: {
      title: 'Chocolate Chip Cookies',
      ingredients: [
        '2 1/4 cups flour',
        '1 cup butter, softened',
        '1/2 cup brown sugar',
        '2 cups chocolate chips',
      ],
      steps: [
        'Cream the butter and sugars together.',
        'Stir in the flour and the chocolate chips.',
        'Drop by spoonfuls onto a sheet and bake at 375 F for 10 minutes.',
      ],
    },
  },
  {
    name: 'ingredients section only, steps follow without a heading',
    text: `Pantry Chili
Ingredients
1 lb ground turkey
1 can (15 oz) kidney beans, drained
1 can (14 oz) diced tomatoes
2 tbsp chili powder
Brown the turkey in a large pot, then add the beans, tomatoes and chili powder and simmer for 30 minutes.
Serve hot with cheese on top.`,
    expect: {
      title: 'Pantry Chili',
      ingredients: [
        '1 lb ground turkey',
        '1 can (15 oz) kidney beans, drained',
        '1 can (14 oz) diced tomatoes',
        '2 tbsp chili powder',
      ],
      steps: [
        'Brown the turkey in a large pot, then add the beans, tomatoes and chili powder and simmer for 30 minutes.',
        'Serve hot with cheese on top.',
      ],
      warnings: ['No instructions heading'],
    },
  },
  {
    name: 'steps heading only, ingredients guessed from quantities',
    text: `Easy Guacamole
3 ripe avocados
1/2 cup diced onion
2 tbsp lime juice
1 tsp salt
Directions
Mash the avocados in a bowl.
Stir in the onion, lime juice and salt.`,
    expect: {
      title: 'Easy Guacamole',
      ingredients: ['3 ripe avocados', '1/2 cup diced onion', '2 tbsp lime juice', '1 tsp salt'],
      steps: ['Mash the avocados in a bowl.', 'Stir in the onion, lime juice and salt.'],
      warnings: ['No ingredients heading'],
    },
  },
  {
    name: 'numbered steps with Step N labels',
    text: `Overnight Oats
Serves 2
Ingredients
1 cup rolled oats
1 cup milk
1/2 cup yogurt
1 tbsp honey
Instructions
Step 1: Stir the oats, milk, yogurt and honey together in a jar.
Step 2: Cover and refrigerate overnight.
Step 3: Top with fruit before serving.`,
    expect: {
      title: 'Overnight Oats',
      ingredients: ['1 cup rolled oats', '1 cup milk', '1/2 cup yogurt', '1 tbsp honey'],
      steps: [
        'Stir the oats, milk, yogurt and honey together in a jar.',
        'Cover and refrigerate overnight.',
        'Top with fruit before serving.',
      ],
      servings: '2',
    },
  },
  {
    name: 'numbered steps wrapped over several lines',
    text: `Sheet Pan Chicken
Ingredients
4 chicken thighs
2 tbsp olive oil
1 lb baby potatoes, halved
1 tsp paprika
Instructions
1. Heat the oven to 425 F and line a large
sheet pan with foil.
2. Toss the chicken and potatoes with the oil
and paprika, then spread them on the pan.
3. Roast for 35 to 40 minutes until the chicken
is cooked through.`,
    expect: {
      title: 'Sheet Pan Chicken',
      ingredients: ['4 chicken thighs', '2 tbsp olive oil', '1 lb baby potatoes, halved', '1 tsp paprika'],
      steps: [
        'Heat the oven to 425 F and line a large sheet pan with foil.',
        'Toss the chicken and potatoes with the oil and paprika, then spread them on the pan.',
        'Roast for 35 to 40 minutes until the chicken is cooked through.',
      ],
    },
  },
  {
    name: 'prep, cook and total time on one line, with notes section ignored',
    text: `Veggie Stir Fry
Prep: 10 mins | Cook: 8 mins | Total: 18 mins | Serves 3
Ingredients
2 cups broccoli florets
1 red pepper, sliced
2 tbsp soy sauce
1 tbsp sesame oil
Directions
Heat the oil in a wok and stir fry the vegetables for 5 minutes.
Add the soy sauce and cook 3 more minutes.
Notes
Great with rice. Keeps 3 days in the fridge.
Nutrition
Calories: 120`,
    expect: {
      title: 'Veggie Stir Fry',
      ingredients: ['2 cups broccoli florets', '1 red pepper, sliced', '2 tbsp soy sauce', '1 tbsp sesame oil'],
      steps: [
        'Heat the oil in a wok and stir fry the vegetables for 5 minutes.',
        'Add the soy sauce and cook 3 more minutes.',
      ],
      servings: '3',
      prepTime: '10 mins',
      cookTime: '8 mins',
      totalTime: '18 mins',
    },
  },
  {
    name: 'blog page noise around the recipe',
    text: `Jump to Recipe
Best Ever Banana Bread
4.8 from 213 votes
Print Recipe
https://example.com/banana-bread
Yield: 1 loaf
Prep Time: 15 minutes
Cook Time: 1 hour 5 minutes
What you'll need
3 ripe bananas
1/3 cup melted butter
3/4 cup sugar
1 egg
1 1/2 cups flour
Directions
Mash the bananas and mix in the butter, sugar and egg.
Stir in the flour and pour into a loaf pan.
Bake at 350 F for about 1 hour 5 minutes.
Page 1 of 2
© 2024 Example Kitchen. All rights reserved.`,
    expect: {
      title: 'Best Ever Banana Bread',
      ingredients: ['3 ripe bananas', '1/3 cup melted butter', '3/4 cup sugar', '1 egg', '1 1/2 cups flour'],
      steps: [
        'Mash the bananas and mix in the butter, sugar and egg.',
        'Stir in the flour and pour into a loaf pan.',
        'Bake at 350 F for about 1 hour 5 minutes.',
      ],
      servings: '1 loaf',
      prepTime: '15 minutes',
      cookTime: '1 hour 5 minutes',
      noWarnings: true,
    },
  },
  {
    name: 'ingredient groups with sub headings',
    text: `Layered Taco Dip
Ingredients
For the base:
1 can refried beans
1 packet taco seasoning
For the topping:
1 cup sour cream
1 cup shredded cheddar
2 tomatoes, diced
Instructions
Spread the beans mixed with the seasoning in a dish.
Layer the sour cream, cheese and tomatoes on top and chill.`,
    expect: {
      title: 'Layered Taco Dip',
      ingredients: [
        '1 can refried beans',
        '1 packet taco seasoning',
        '1 cup sour cream',
        '1 cup shredded cheddar',
        '2 tomatoes, diced',
      ],
      steps: [
        'Spread the beans mixed with the seasoning in a dish.',
        'Layer the sour cream, cheese and tomatoes on top and chill.',
      ],
    },
  },
  {
    name: 'ingredient wraps onto a second line inside parentheses',
    text: `Lentil Soup
Ingredients
1 cup brown lentils (rinsed and
picked over)
1 carrot, diced
4 cups water
1 bay leaf
Instructions
Combine everything in a pot and simmer for 40 minutes.`,
    expect: {
      title: 'Lentil Soup',
      ingredients: [
        '1 cup brown lentils (rinsed and picked over)',
        '1 carrot, diced',
        '4 cups water',
        '1 bay leaf',
      ],
      steps: ['Combine everything in a pot and simmer for 40 minutes.'],
    },
  },
  {
    name: 'bullets and checkboxes, markdown-ish headings',
    text: `# Black Bean Tacos

## Ingredients
- 1 can black beans, drained
- 8 small corn tortillas
- 1 avocado, sliced
[ ] 1 lime, cut in wedges

## Instructions
- Warm the beans in a small pot.
- Heat the tortillas in a dry skillet.
- Fill with beans and avocado and squeeze lime over the top.`,
    expect: {
      title: 'Black Bean Tacos',
      ingredients: [
        '1 can black beans, drained',
        '8 small corn tortillas',
        '1 avocado, sliced',
        '1 lime, cut in wedges',
      ],
      steps: [
        'Warm the beans in a small pot.',
        'Heat the tortillas in a dry skillet.',
        'Fill with beans and avocado and squeeze lime over the top.',
      ],
    },
  },
  {
    name: 'metric amounts and ranges',
    text: `Shortbread
Makes 24 biscuits
Ingredients
250g plain flour
100g caster sugar
200g cold butter, cubed
1-2 tbsp milk
Method
Rub the butter into the flour and sugar until it looks like crumbs.
Bring together into a dough and roll out to 1 cm thick.
Cut into rounds and bake at 160C for 20 to 25 minutes.`,
    expect: {
      title: 'Shortbread',
      ingredients: ['250g plain flour', '100g caster sugar', '200g cold butter, cubed', '1-2 tbsp milk'],
      steps: [
        'Rub the butter into the flour and sugar until it looks like crumbs.',
        'Bring together into a dough and roll out to 1 cm thick.',
        'Cut into rounds and bake at 160C for 20 to 25 minutes.',
      ],
      servings: '24 biscuits',
    },
  },
  {
    name: 'typed note with a single paragraph of steps and no blank lines',
    text: `Peanut Butter Toast
Servings 1
Ingredients
2 slices bread
2 tbsp peanut butter
1 banana
Directions
Toast the bread. Spread with peanut butter.
Top with banana slices and a drizzle of honey.`,
    expect: {
      title: 'Peanut Butter Toast',
      ingredients: ['2 slices bread', '2 tbsp peanut butter', '1 banana'],
      steps: [
        'Toast the bread. Spread with peanut butter.',
        'Top with banana slices and a drizzle of honey.',
      ],
      servings: '1',
    },
  },
  {
    name: 'description paragraph before ingredients is ignored when there are headings',
    text: `Lemon Chicken
This bright, easy dinner comes together in one pan and is on the table in half an hour.
Ingredients
4 chicken breasts
2 lemons, juiced
3 cloves garlic, minced
Instructions
Sear the chicken, then add the lemon juice and garlic and cook until done.`,
    expect: {
      title: 'Lemon Chicken',
      ingredients: ['4 chicken breasts', '2 lemons, juiced', '3 cloves garlic, minced'],
      steps: ['Sear the chicken, then add the lemon juice and garlic and cook until done.'],
    },
  },
  {
    name: 'inline Ingredients: colon content and two column OCR order',
    text: `Pasta Aglio e Olio
Ingredients: 12 oz spaghetti
6 cloves garlic, sliced
1/2 cup olive oil
1/2 tsp red pepper flakes
Directions: Cook the spaghetti in salted water.
Warm the garlic in the oil, add the pepper flakes, then toss with the pasta.`,
    expect: {
      title: 'Pasta Aglio e Olio',
      ingredients: [
        '12 oz spaghetti',
        '6 cloves garlic, sliced',
        '1/2 cup olive oil',
        '1/2 tsp red pepper flakes',
      ],
      steps: [
        'Cook the spaghetti in salted water.',
        'Warm the garlic in the oil, add the pepper flakes, then toss with the pasta.',
      ],
    },
  },
]

/** Degenerate inputs: every one must return without throwing. */
export const DEGENERATE_INPUTS: Array<{ name: string; text: string }> = [
  { name: 'empty string', text: '' },
  { name: 'whitespace only', text: '   \n\n \t ' },
  { name: 'symbols only', text: '|| ~~~ ___ ==== \n ---' },
  { name: 'one word', text: 'Pancakes' },
  { name: 'a single long line', text: 'word '.repeat(500) },
  { name: 'only headings', text: 'Ingredients\nInstructions' },
]
