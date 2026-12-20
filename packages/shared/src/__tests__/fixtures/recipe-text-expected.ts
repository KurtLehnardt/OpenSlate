/**
 * Expected results for the fixtures in recipe-text-extra.ts, and expected tags for the
 * fixtures in recipe-text.ts. Reviewed by hand; a parser change shows up here as a diff.
 */

export interface ExpectedParse {
  title: string
  ingredients: string[]
  steps: string[]
  servings?: string
  prepTime?: string
  cookTime?: string
  totalTime?: string
  tags: string[]
}

export const EXTRA_EXPECTED: Record<string, ExpectedParse> = {
  'blog: slow cooker chili with story and ratings': {
    title: 'The Best Slow Cooker Chili',
    ingredients: [
      '2 lbs ground beef',
      '1 large onion, diced',
      '3 cloves garlic, minced',
      '1 can (15 oz) kidney beans, drained',
      '1 can (15 oz) black beans, drained',
      '2 cans (14.5 oz) diced tomatoes',
      '2 tbsp chili powder',
      '1 tsp cumin',
      'Salt and pepper to taste',
    ],
    steps: [
      'Brown the beef with the onion in a skillet, then drain.',
      'Add everything to the slow cooker and stir well.',
      'Cover and cook on low for 8 hours.',
      'Taste, adjust the seasoning and serve hot.',
    ],
    servings: '8',
    prepTime: '15 minutes',
    cookTime: '8 hours',
    totalTime: '8 hours 15 minutes',
    tags: ['Dinner', 'Comfort food', 'Slow cooker'],
  },
  'blog: grilled chicken thighs with metadata line': {
    title: 'Smoky Grilled Chicken Thighs',
    ingredients: [
      '8 bone-in chicken thighs',
      '2 tbsp olive oil',
      '1 tbsp smoked paprika',
      '1 tsp garlic powder',
      '1 tsp salt',
      '1/2 tsp black pepper',
    ],
    steps: [
      'Heat the grill to medium-high.',
      'Rub the chicken with the oil and spices.',
      'Grill for 5 to 6 minutes per side until the juices run clear.',
      'Rest for 5 minutes before serving.',
    ],
    servings: '4',
    prepTime: '10 mins',
    cookTime: '20 mins',
    tags: ['Dinner', 'Grill'],
  },
  'blog: vegan chili that says vegan': {
    title: 'Weeknight Vegan Chili',
    ingredients: [
      '1 tbsp olive oil',
      '1 onion, chopped',
      '2 cans (15 oz) kidney beans, rinsed',
      '1 can (28 oz) crushed tomatoes',
      '1 cup vegetable broth',
      '2 tbsp chili powder',
      '1 tsp cumin',
      '1 avocado, sliced, for serving',
    ],
    steps: [
      'Warm the oil in a large pot and cook the onion until soft.',
      'Add the beans, tomatoes, broth and spices.',
      'Simmer for 25 minutes, stirring now and then.',
      'Top with avocado.',
    ],
    servings: '6',
    totalTime: '35 minutes',
    tags: ['Dinner', 'Vegetarian', 'Vegan', 'Comfort food'],
  },
  'blog: vegetarian claim contradicted by fish sauce': {
    title: 'Vegetarian Pad Thai',
    ingredients: [
      '8 oz rice noodles',
      '2 tbsp fish sauce',
      '2 tbsp lime juice',
      '2 eggs',
      '1 cup bean sprouts',
      '1/4 cup chopped peanuts',
    ],
    steps: [
      'Soak the noodles until soft.',
      'Stir fry the eggs and sprouts, then toss with the noodles and sauce.',
      'Top with the peanuts.',
    ],
    tags: ['Dinner'],
  },
  'web: paragraph per step with servings label and photo credit': {
    title: 'Overnight Oats',
    ingredients: [
      '1 cup rolled oats',
      '1 cup milk',
      '1/2 cup plain yogurt',
      '1 tbsp maple syrup',
      '1/2 cup blueberries',
    ],
    steps: [
      'Stir the oats, milk, yogurt and maple syrup together in a jar.',
      'Cover and chill overnight.',
      'Top with the blueberries in the morning.',
    ],
    servings: '2 servings',
    tags: ['Breakfast'],
  },
  'web: copied with markdown headings and bold labels': {
    title: 'Lemon Garlic Salmon',
    ingredients: [
      '2 salmon fillets',
      '2 tbsp butter, melted',
      '2 cloves garlic, minced',
      '1 lemon, sliced',
      'Salt and pepper',
    ],
    steps: [
      'Heat the oven to 400°F.',
      'Place the salmon on a lined tray and brush with the butter and garlic.',
      'Top with the lemon slices and bake for 12 minutes.',
    ],
    servings: '2',
    prepTime: '5 minutes',
    cookTime: '12 minutes',
    tags: ['Dinner', 'Quick'],
  },
  'cookbook OCR: running head, page number, ligatures and two wrapped columns': {
    title: 'Old-fashioned Beef Stew',
    ingredients: [
      '2 pounds beef chuck, cut into 1-inch cubes',
      '3 tablespoons all-purpose flour',
      '2 tablespoons vegetable oil',
      '4 carrots, peeled and sliced',
      '3 potatoes, cut into chunks',
      '1 onion, chopped',
      '4 cups beef broth',
      '1 teaspoon dried thyme',
    ],
    steps: [
      'Toss the beef with the flour. Heat the oil in a Dutch oven and brown the beef in batches. Add the vegetables, broth and thyme, cover, and bake at 325 degrees for 2 hours, until the meat is tender.',
    ],
    servings: '6',
    cookTime: '2 hours',
    tags: ['Dinner', 'Comfort food'],
  },
  'cookbook OCR: fractions as slashes, l for 1 and a stray pipe': {
    title: 'Sugar Cookies',
    ingredients: [
      '1 1/2 cups sugar',
      '1 cup butter, softened',
      '2 eggs',
      '2 tsp vanilla extract',
      '3 cups all-purpose flour',
      '2 tsp baking powder',
    ],
    steps: [
      'Cream the butter and sugar. Beat in the eggs and vanilla. Stir in the flour and baking powder.',
      'Drop by spoonfuls onto a baking sheet. Bake at 350 degrees for 10 to 12 minutes until the edges brown.',
    ],
    servings: '3 DOZEN',
    tags: ['Dessert'],
  },
  'cookbook OCR: older style with run in headings and numbered paragraphs': {
    title: 'Chicken Noodle Soup',
    ingredients: [
      '1 whole chicken, about 3 lbs',
      '12 cups water',
      '3 stalks celery, sliced',
      '3 carrots, sliced',
      '8 oz egg noodles',
      'salt',
    ],
    steps: [
      'Simmer the chicken in the water for 1 hour, then lift it out and pull the meat from the bones.',
      'Add the celery and carrots to the broth and cook until tender.',
      'Stir in the noodles and the chicken and cook for 8 minutes more.',
    ],
    tags: ['Lunch', 'Dinner', 'Comfort food'],
  },
  'recipe card: from the kitchen of, short lines, makes line': {
    title: 'Peanut Butter Cookies',
    ingredients: [
      '1 cup peanut butter',
      '1 cup sugar',
      '1 egg',
    ],
    steps: [
      'Mix. Roll into balls. Press with a fork.',
      'Bake 350 for 10 minutes.',
    ],
    servings: '24 cookies',
    tags: ['Dessert'],
  },
  'recipe card: handwritten style with oven temp and no headings': {
    title: 'Mom\'s Banana Bread',
    ingredients: [
      '3 ripe bananas',
      '1/3 cup melted butter',
      '3/4 cup sugar',
      '1 egg',
      '1 tsp vanilla',
      '1 tsp baking soda',
      '1 1/2 cups flour',
    ],
    steps: [
      'Mash the bananas and stir in the butter. Mix in everything else.',
      'Pour into a greased loaf pan and bake at 350 for 1 hour.',
    ],
    tags: ['Dessert'],
  },
  'note: quick typed note, lower case, no punctuation': {
    title: 'tacos',
    ingredients: [
      '2 lbs ground beef',
      '1 packet taco seasoning',
      '8 tortillas',
      'shredded cheese',
      'lettuce',
      'salsa',
    ],
    steps: [
      'brown the beef then stir in the seasoning and 3/4 cup water simmer 10 min fill the tortillas',
    ],
    tags: ['Dinner'],
  },
  'note: shopping style list then one line of method': {
    title: 'Guacamole',
    ingredients: [
      '3 ripe avocados',
      '1 lime, juiced',
      '1/2 red onion, diced',
      '1 handful cilantro',
      'salt',
    ],
    steps: [
      'Mash the avocados with the lime and salt, then fold in the onion and cilantro.',
    ],
    tags: ['Snack'],
  },
  'note: dessert with unicode fractions and degree sign': {
    title: 'Apple Crisp',
    ingredients: [
      '6 apples, sliced',
      '3/4 cup rolled oats',
      '1/2 cup brown sugar',
      '1/3 cup butter, melted',
      '1 tsp cinnamon',
    ],
    steps: [
      'Spread the apples in a baking dish.',
      'Mix the oats, sugar, butter and cinnamon, then scatter over the apples.',
      'Bake at 350°F for 45 minutes until golden and bubbling.',
    ],
    servings: '8',
    prepTime: '20 min',
    cookTime: '45 min',
    tags: ['Dessert'],
  },
  'note: pasta with bacon, no headings, numbered steps': {
    title: 'Pasta Carbonara',
    ingredients: [
      '200 g spaghetti',
      '100 g bacon, diced',
      '2 eggs',
      '50 g grated parmesan',
    ],
    steps: [
      'Boil the spaghetti in salted water until al dente.',
      'Fry the bacon until crisp.',
      'Whisk the eggs and the parmesan, then toss everything together off the heat.',
    ],
    tags: ['Dinner'],
  },
  'non-English: Spanish with its own headings': {
    title: 'Tortilla de patatas',
    ingredients: [
      '4 patatas',
      '6 huevos',
      '1 cebolla',
      'aceite de oliva',
      'sal',
    ],
    steps: [
      'Pela y corta las patatas en rodajas finas.',
      'Fríelas a fuego lento con la cebolla durante 20 minutos.',
      'Mezcla con los huevos batidos y cuaja la tortilla por ambos lados.',
    ],
    tags: [],
  },
  'non-English: French with accents and cedillas': {
    title: 'Crêpes sucrées',
    ingredients: [
      '250 g de farine',
      '4 œufs',
      '1/2 l de lait',
      '2 cuillères à soupe de sucre',
      '1 pincée de sel',
    ],
    steps: [
      'Mélanger la farine, le sucre et le sel. Ajouter les œufs puis le lait peu à peu.',
      'Laisser reposer 1 heure. Cuire dans une poêle chaude beurrée.',
    ],
    tags: [],
  },
  'non-English: German': {
    title: 'Kartoffelsuppe',
    ingredients: [
      '500 g Kartoffeln',
      '1 Zwiebel',
      '1 l Gemüsebrühe',
      '2 EL Öl',
      'Salz und Pfeffer',
    ],
    steps: [
      'Kartoffeln und Zwiebel würfeln und im Öl anbraten. Mit der Brühe aufgießen und 20 Minuten kochen.',
    ],
    tags: [],
  },
  'non-English: Japanese': {
    title: '味噌汁',
    ingredients: [
      '水 600ml',
      'だし 小さじ1',
      '豆腐 1/2丁',
      '味噌 大さじ2',
    ],
    steps: [
      '水にだしを入れて火にかける。',
      '豆腐を加えて温め、味噌を溶き入れる。',
    ],
    tags: [],
  },
  'non-English: Russian Cyrillic': {
    title: 'Борщ',
    ingredients: [
      '500 г говядины',
      '3 картофелины',
      '2 свёклы',
      '1 капуста',
    ],
    steps: [
      'Сварите бульон из говядины. Добавьте нарезанные овощи и варите 40 минут.',
    ],
    tags: [],
  },
  'non-English: Arabic right to left': {
    title: 'شوربة العدس',
    ingredients: [
      '1 كوب عدس',
      '1 بصلة',
      '4 اكواب ماء',
    ],
    steps: [
      'اسلق العدس مع البصل ثم اهرسه.',
    ],
    tags: [],
  },
}

/** Expected tags for the fixtures in recipe-text.ts, by fixture name. */
export const BASE_EXPECTED_TAGS: Record<string, string[]> = {
  'clean blog style with all headings and metadata': ['Breakfast', 'Quick', 'Kid-friendly'],
  'OCR of a printed card: all caps headings, bullets, wrapped lines': ['Dinner', 'Comfort food'],
  'unicode fractions': ['Dinner', 'Comfort food'],
  'no headings at all: heuristics sort ingredients from steps': ['Dinner', 'Quick'],
  'explicit Title: line and Method heading': [],
  'hyphenated line breaks from OCR': ['Lunch'],
  'hyphenated compound keeps its hyphen across a line break': [],
  'stray OCR characters and misread leading one': ['Dessert'],
  'ingredients section only, steps follow without a heading': ['Dinner', 'Comfort food'],
  'steps heading only, ingredients guessed from quantities': ['Snack'],
  'numbered steps with Step N labels': ['Breakfast'],
  'numbered steps wrapped over several lines': ['Dinner'],
  'prep, cook and total time on one line, with notes section ignored': ['Dinner', 'Quick', 'Vegetarian'],
  'blog page noise around the recipe': ['Dessert'],
  'ingredient groups with sub headings': ['Snack'],
  'ingredient wraps onto a second line inside parentheses': ['Lunch'],
  'bullets and checkboxes, markdown-ish headings': ['Dinner'],
  'metric amounts and ranges': ['Dessert'],
  'typed note with a single paragraph of steps and no blank lines': [],
  'description paragraph before ingredients is ignored when there are headings': ['Dinner'],
  'inline Ingredients: colon content and two column OCR order': ['Dinner'],
}
