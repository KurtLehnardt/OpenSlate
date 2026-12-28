/**
 * Files for the split of one text into several recipes (issue #532). All of it is written for these
 * tests; nothing is copied from a site or a book. `titles` is null when the text must stay one recipe.
 */

export interface SplitFixture {
  name: string
  text: string
  titles: string[] | null
  /** Words that must be shown as text outside the recipes. */
  other?: string[]
}

const PANCAKES = `2 cups flour
2 eggs
1 1/2 cups milk`
const PANCAKE_STEPS = `1. Whisk everything until the lumps are gone.
2. Fry small ladles of batter until golden on both sides.`
const SOUP = `1 lb carrots, sliced
1 onion, chopped
4 cups broth`
const SOUP_STEPS = `1. Soften the onion in a little oil.
2. Add the carrots and the broth and simmer for 25 minutes.
3. Blend until smooth.`
const SLAW = `1/2 cabbage, shredded
2 tbsp vinegar
1 tsp sugar`
const SLAW_STEPS = `1. Rub the sugar into the cabbage with your hands.
2. Pour the vinegar over it and leave it for an hour.`

export const SPLIT_FIXTURES: SplitFixture[] = [
  {
    name: 'one recipe with pieces such as "For the sauce", each with its own ingredients and steps',
    titles: null,
    text: `# Weeknight lasagna

Serves 6

## For the sauce
### Ingredients
1 lb ground beef
1 can crushed tomatoes
### Method
1. Brown the beef and stir in the tomatoes.

## For the white layer
### Ingredients
2 cups ricotta
1 egg
### Method
1. Beat the egg into the ricotta.
2. Layer everything and bake for 40 minutes.
`,
  },
  {
    name: 'one recipe whose pieces are headings of the top level',
    titles: null,
    text: `# Apple pie

## Ingredients
6 apples
1/2 cup sugar

## Method
1. Slice the apples and toss them with the sugar.

# For the crust

## Ingredients
2 cups flour
1 cup butter

## Method
1. Rub the butter into the flour and chill the dough.
`,
  },
  {
    name: 'one recipe in plain text with a named part and no other sign',
    titles: null,
    text: `Carrot cake

Ingredients
2 cups flour
3 carrots, grated

Method
Mix it all and bake for 40 minutes.

Cream cheese frosting

Ingredients
8 oz cream cheese
1 cup powdered sugar

Method
Beat until smooth and spread it over the cold cake.
`,
  },
  {
    name: 'one recipe whose parts share a word with its name',
    titles: null,
    text: `# Spaghetti with meatballs

## Meatballs
Ingredients
1 lb ground beef
1 egg
Method
1. Roll small balls and fry them.

## Spaghetti
Ingredients
1 lb spaghetti
1 tbsp salt
Method
1. Boil the pasta in salted water.
`,
  },
  {
    name: 'two recipes in Markdown, sections one level lower',
    titles: ['Sunday pancakes', 'Carrot soup'],
    text: `# Sunday pancakes

Serves 4

## Ingredients
- 2 cups flour
- 2 eggs

## Instructions
${PANCAKE_STEPS}

# Carrot soup

Prep: 10 minutes

## Ingredients
${SOUP}

## Instructions
${SOUP_STEPS}
`,
  },
  {
    name: 'two recipes in Markdown, sections on the same level as the titles',
    titles: ['Pancakes', 'Carrot soup'],
    text: `## Pancakes
## Ingredients
${PANCAKES}
## Method
${PANCAKE_STEPS}
## Carrot soup
## Ingredients
${SOUP}
## Method
${SOUP_STEPS}
`,
  },
  {
    name: 'a collection heading above three recipes, one with a "For the" part',
    titles: ['Pancakes', 'Carrot soup', 'Quick slaw'],
    other: ['Our kitchen recipes', 'Written down for the children'],
    text: `# Our kitchen recipes

Written down for the children.

## Pancakes
### Ingredients
${PANCAKES}
### Method
${PANCAKE_STEPS}
### For the topping
1 cup berries
Warm the berries in a small pan.

## Carrot soup
### Ingredients
${SOUP}
### Method
${SOUP_STEPS}

## Quick slaw
### Ingredients
${SLAW}
### Method
${SLAW_STEPS}
`,
  },
  {
    name: 'courses as headings, recipes below them',
    titles: ['Pancakes', 'Carrot soup', 'Quick slaw'],
    text: `# Breakfast
## Pancakes
Ingredients
${PANCAKES}
Method
${PANCAKE_STEPS}

# Dinner
## Carrot soup
Ingredients
${SOUP}
Method
${SOUP_STEPS}
## Quick slaw
Ingredients
${SLAW}
Method
${SLAW_STEPS}
`,
  },
  {
    name: 'recipes separated by dashes',
    titles: ['Pancakes', 'Carrot Soup', 'Quick slaw'],
    text: `Pancakes

Ingredients
${PANCAKES}

Method
${PANCAKE_STEPS}

----------

CARROT SOUP

Ingredients
${SOUP}

Method
${SOUP_STEPS}

----------

Quick slaw

${SLAW}

${SLAW_STEPS}
`,
  },
  {
    name: 'titles in boxes of equals signs',
    titles: ['Pancakes', 'Carrot Soup'],
    text: `==============
PANCAKES
==============
Ingredients
${PANCAKES}
Method
${PANCAKE_STEPS}

==============
CARROT SOUP
==============
Ingredients
${SOUP}
Method
${SOUP_STEPS}
`,
  },
  {
    name: 'one recipe with lines between its own sections',
    titles: null,
    text: `Pancakes

---

Ingredients

${PANCAKES}

---

Method

${PANCAKE_STEPS}

---

Notes

Leftovers keep for a day in the fridge.
`,
  },
  {
    name: 'a file that starts with a table of contents',
    titles: ['Pancakes', 'Carrot soup'],
    other: ['Contents', '1. Pancakes', '2. Carrot soup'],
    text: `# Contents
1. Pancakes
2. Carrot soup

# Pancakes
## Ingredients
${PANCAKES}
## Method
${PANCAKE_STEPS}

# Carrot soup
## Ingredients
${SOUP}
## Method
${SOUP_STEPS}
`,
  },
  {
    name: 'a plain table of contents and recipes separated by stars',
    titles: ['Ten minute pancakes', 'Carrot soup'],
    other: ['Table of contents', '10 minute pancakes'],
    text: `Table of contents
- 10 minute pancakes
- 2 ways to make carrot soup

* * *

Ten minute pancakes
Ingredients
${PANCAKES}
Method
${PANCAKE_STEPS}

* * *

Carrot soup
Ingredients
${SOUP}
Method
${SOUP_STEPS}
`,
  },
  {
    name: 'Windows line ends',
    titles: ['Pancakes', 'Carrot soup'],
    text: `# Pancakes
## Ingredients
${PANCAKES}
## Method
${PANCAKE_STEPS}

# Carrot soup
## Ingredients
${SOUP}
## Method
${SOUP_STEPS}
`.replace(/\n/g, '\r\n'),
  },
  {
    name: 'two recipes without headings and without a separator',
    titles: null,
    text: `Pancakes

${PANCAKES}

Whisk everything until the lumps are gone. Fry until golden.

Carrot soup

${SOUP}

Soften the onion, add the rest and simmer for 25 minutes.
`,
  },
  {
    name: 'one recipe without any heading',
    titles: null,
    text: `Pancakes

${PANCAKES}

Whisk everything until the lumps are gone. Fry until golden.
`,
  },
  {
    name: 'plain text with a title in front of each Ingredients heading',
    titles: ['Pancakes', 'Roast Chicken', 'Quick slaw'],
    text: `Pancakes
Our Sunday breakfast

Ingredients
${PANCAKES}

Method
${PANCAKE_STEPS}

Roast Chicken

Serves 4

Ingredients
1 chicken
2 tbsp butter

Method
1. Rub the chicken with the butter.
2. Roast it for 80 minutes and let it rest.

Quick slaw

Ingredients
${SLAW}

Method
${SLAW_STEPS}
`,
  },
  {
    name: 'a label on each recipe',
    titles: ['Pancakes', 'Carrot soup'],
    text: `Recipe: Pancakes
Serves: 4
Ingredients
${PANCAKES}
Directions
${PANCAKE_STEPS}

Recipe: Carrot soup
Serves: 6
Ingredients
${SOUP}
Directions
${SOUP_STEPS}
`,
  },
  {
    name: 'titles underlined with dashes, German section headings',
    titles: ['Pfannkuchen', 'Krautsalat'],
    text: `Pfannkuchen
-----------

Zutaten
250 g Mehl
2 Eier

Zubereitung
1. Alles glatt verrühren.
2. In der Pfanne goldbraun backen.

Krautsalat
----------

Zutaten
500 g Kohl
3 EL Essig

Zubereitung
1. Den Kohl fein schneiden und mit dem Essig kneten.
`,
  },
  {
    name: 'one recipe with front matter and notes',
    titles: null,
    text: `---
title: Carrot soup
tags: soup, vegetables
---

# Carrot soup

## Ingredients
${SOUP}

## Method
${SOUP_STEPS}

## Notes
Freeze it in small boxes.

## Make ahead
The soup keeps for three days.
`,
  },
  {
    name: 'a recipe with a second way to make it',
    titles: null,
    text: `# Pancakes
## Ingredients
${PANCAKES}
## Method
${PANCAKE_STEPS}

# Buckwheat variation
## Ingredients
2 cups buckwheat flour
2 eggs
## Method
1. Make the batter as above and let it rest for an hour.
`,
  },
  {
    name: 'a page that holds no recipe between two recipes',
    titles: ['Pancakes', 'Carrot soup'],
    other: ['Oven temperatures', 'gas mark'],
    text: `# Pancakes
## Ingredients
${PANCAKES}
## Method
${PANCAKE_STEPS}

# Oven temperatures
The numbers for a gas mark oven are on the inside of the cupboard door.

# Carrot soup
## Ingredients
${SOUP}
## Method
${SOUP_STEPS}
`,
  },
]
