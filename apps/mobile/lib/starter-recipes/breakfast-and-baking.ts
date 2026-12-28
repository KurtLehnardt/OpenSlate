/**
 * Starter recipes (issue #531): breakfast and baking. The wording is our own. Amounts are US household measures for
 * four people, temperatures are °F. Every ingredient line is used in a step and every ingredient a step uses is listed,
 * and allergens are named in the lines ("wheat flour", "butter"), because the food rules read only the title and the
 * lines. data.test.ts checks this.
 */
import type { StarterRecipe } from './types'

export const BREAKFAST_AND_BAKING: readonly StarterRecipe[] = [
  {
    title: 'Fluffy pancakes',
    description: 'Tall, soft pancakes. Serves 4 (about 14 pancakes). About 30 minutes.',
    tags: ['Breakfast', 'Vegetarian', 'Kid-friendly'],
    ingredients: [
      '2 cups all-purpose wheat flour',
      '2 tablespoons sugar',
      '1 tablespoon baking powder',
      '1/2 teaspoon salt',
      '1 3/4 cups whole milk',
      '2 large eggs',
      '3 tablespoons unsalted butter, melted',
      '1 teaspoon vanilla extract',
      '1 tablespoon vegetable oil',
    ],
    instructions: [
      'Whisk the flour, sugar, baking powder and salt in a large bowl.',
      'In a second bowl, whisk the milk, eggs, melted butter and vanilla extract.',
      'Pour the wet mixture into the dry mixture and stir just until no dry flour is left. Small lumps are fine. Let the batter rest for 5 minutes.',
      'Heat a griddle or large skillet over medium heat (about 350°F) and brush it lightly with vegetable oil.',
      'Pour 1/4 cup of batter for each pancake. Cook for 2 to 3 minutes, until bubbles break on top and the edges look set.',
      'Flip and cook for 1 to 2 minutes more, until golden and cooked through. Repeat with the rest of the batter.',
    ],
  },
  {
    title: 'German pancakes',
    description: 'One puffy oven pancake for the whole table. Serves 4. About 35 minutes.',
    tags: ['Breakfast', 'Vegetarian', 'Kid-friendly'],
    ingredients: [
      '4 tablespoons unsalted butter',
      '6 large eggs',
      '1 cup whole milk',
      '1 cup all-purpose wheat flour',
      '1 tablespoon sugar',
      '1/2 teaspoon salt',
      '1 teaspoon vanilla extract',
      '2 tablespoons powdered sugar',
      '1 lemon, cut into wedges',
    ],
    instructions: [
      'Heat the oven to 425°F.',
      'Put the butter in a 9x13-inch baking dish and set it in the oven for about 5 minutes, until the butter has melted. Watch that it does not burn.',
      'Meanwhile, blend the eggs, milk, flour, sugar, salt and vanilla extract in a blender for 30 seconds, until smooth.',
      'Carefully take out the hot dish, tilt it so the butter coats the bottom, and pour in the batter.',
      'Bake for 20 to 25 minutes, until puffed, deep golden at the edges and set in the middle. Keep the oven door closed for the first 15 minutes.',
      'Dust with powdered sugar and serve right away with the lemon wedges to squeeze over.',
    ],
  },
  {
    title: 'Dinner rolls',
    description: 'Soft pull-apart rolls. Makes 12. About 2 1/2 hours, mostly rising.',
    // 'Snack' keeps the rolls out of the lunch and dinner slots of Plan my week: a roll alone is not a meal.
    tags: ['Snack', 'Vegetarian'],
    ingredients: [
      '1 cup whole milk',
      '5 tablespoons unsalted butter, melted',
      '3 tablespoons sugar',
      '1 large egg',
      '3 1/2 cups all-purpose wheat flour',
      '2 1/4 teaspoons instant yeast',
      '1 1/2 teaspoons salt',
    ],
    instructions: [
      'Warm the milk until it feels just warm, about 110°F. Hotter milk can kill the yeast.',
      'In a large bowl, whisk the milk, 3 tablespoons of the melted butter, the sugar and the egg.',
      'Add the yeast, salt and 3 cups of the flour and stir until a shaggy dough forms.',
      'Knead for about 8 minutes, adding the rest of the flour a little at a time, until the dough is smooth and only slightly tacky.',
      'Grease a bowl and a 9x13-inch pan with some of the remaining butter. Put the dough in the bowl, cover and let it rise for 1 to 1 1/2 hours, until doubled.',
      'Punch the dough down, cut it into 12 pieces, roll each into a ball and set them in the pan.',
      'Cover and let rise for 30 to 45 minutes, until puffy. Toward the end, heat the oven to 375°F.',
      'Bake for 18 to 22 minutes, until golden brown and 190°F in the middle. Brush the hot rolls with the rest of the butter.',
    ],
  },
  {
    title: 'Overnight oats',
    description: 'Make the night before. Serves 4. 10 minutes, then at least 4 hours in the fridge.',
    tags: ['Breakfast', 'Vegetarian', 'Healthy'],
    ingredients: [
      '2 cups rolled oats',
      '2 cups whole milk',
      '1 cup plain Greek yogurt',
      '2 tablespoons chia seeds',
      '2 tablespoons honey',
      '1 teaspoon vanilla extract',
      '1/4 teaspoon salt',
      '2 cups mixed berries',
      '1/4 cup sliced almonds',
    ],
    instructions: [
      'Stir the oats, milk, yogurt, chia seeds, honey, vanilla extract and salt together in a large bowl.',
      'Divide among 4 jars or containers with lids.',
      'Refrigerate for at least 4 hours or overnight. They keep for up to 4 days.',
      'Top with the berries and almonds just before eating.',
    ],
  },
  {
    title: 'Veggie egg cups',
    description: 'Small baked egg cups to reheat on busy mornings. Makes 12, serves 4. About 35 minutes.',
    tags: ['Breakfast', 'Vegetarian'],
    ingredients: [
      '1 tablespoon unsalted butter, softened',
      '1 cup chopped baby spinach',
      '1 red bell pepper, diced',
      '1/4 cup sliced green onions',
      '1 cup shredded cheddar cheese',
      '10 large eggs',
      '1/4 cup whole milk',
      '3/4 teaspoon salt',
      '1/4 teaspoon black pepper',
    ],
    instructions: [
      'Heat the oven to 350°F. Grease a 12-cup muffin tin well with the butter.',
      'Divide the spinach, bell pepper, green onions and cheddar cheese among the cups.',
      'Whisk the eggs, milk, salt and black pepper together, then pour into the cups until each is about three quarters full.',
      'Bake for 20 to 25 minutes, until the eggs are set and reach 160°F in the middle.',
      'Cool in the tin for 5 minutes, then loosen with a knife. Keep in the fridge for up to 4 days and reheat until steaming hot.',
    ],
  },
]
