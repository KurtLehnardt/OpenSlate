/**
 * More realistic recipe text for issue 147: blog copy, cookbook OCR, recipe cards,
 * typed notes, web page copy and non-English text. Only the text is stored here.
 * Expected results live in recipe-text-expected.ts so a change in the parser shows
 * up as a reviewable diff of expectations.
 */

export interface ExtraFixture {
  name: string
  kind: 'blog' | 'cookbook-ocr' | 'card' | 'note' | 'web' | 'non-english'
  text: string
}

export const EXTRA_FIXTURES: ExtraFixture[] = [
  {
    name: 'blog: slow cooker chili with story and ratings',
    kind: 'blog',
    text: `Jump to Recipe

The Best Slow Cooker Chili

I have made this chili every fall for ten years. My kids ask for it all winter, and it freezes beautifully. Here is how I make it.

4.8 from 212 votes

Prep Time: 15 minutes
Cook Time: 8 hours
Total Time: 8 hours 15 minutes
Servings: 8

Ingredients
2 lbs ground beef
1 large onion, diced
3 cloves garlic, minced
1 can (15 oz) kidney beans, drained
1 can (15 oz) black beans, drained
2 cans (14.5 oz) diced tomatoes
2 tbsp chili powder
1 tsp cumin
Salt and pepper to taste

Instructions
1. Brown the beef with the onion in a skillet, then drain.
2. Add everything to the slow cooker and stir well.
3. Cover and cook on low for 8 hours.
4. Taste, adjust the seasoning and serve hot.

Notes
You can swap the beans for any you have on hand.

Print Recipe
Share
`,
  },
  {
    name: 'blog: grilled chicken thighs with metadata line',
    kind: 'blog',
    text: `Smoky Grilled Chicken Thighs

Prep: 10 mins | Cook: 20 mins | Serves 4

What you'll need
8 bone-in chicken thighs
2 tbsp olive oil
1 tbsp smoked paprika
1 tsp garlic powder
1 tsp salt
1/2 tsp black pepper

Method
Heat the grill to medium-high.
Rub the chicken with the oil and spices.
Grill for 5 to 6 minutes per side until the juices run clear.
Rest for 5 minutes before serving.
`,
  },
  {
    name: 'blog: vegan chili that says vegan',
    kind: 'blog',
    text: `Weeknight Vegan Chili

Servings: 6
Total Time: 35 minutes

Ingredients
1 tbsp olive oil
1 onion, chopped
2 cans (15 oz) kidney beans, rinsed
1 can (28 oz) crushed tomatoes
1 cup vegetable broth
2 tbsp chili powder
1 tsp cumin
1 avocado, sliced, for serving

Directions
Warm the oil in a large pot and cook the onion until soft.
Add the beans, tomatoes, broth and spices.
Simmer for 25 minutes, stirring now and then.
Top with avocado.
`,
  },
  {
    name: 'blog: vegetarian claim contradicted by fish sauce',
    kind: 'blog',
    text: `Vegetarian Pad Thai

Ingredients
8 oz rice noodles
2 tbsp fish sauce
2 tbsp lime juice
2 eggs
1 cup bean sprouts
1/4 cup chopped peanuts

Directions
Soak the noodles until soft.
Stir fry the eggs and sprouts, then toss with the noodles and sauce.
Top with the peanuts.
`,
  },
  {
    name: 'web: paragraph per step with servings label and photo credit',
    kind: 'web',
    text: `Overnight Oats

Photo by Jane Cook
www.example-food-blog.com
Yield: 2 servings

Ingredients
1 cup rolled oats
1 cup milk
1/2 cup plain yogurt
1 tbsp maple syrup
1/2 cup blueberries

Directions

Stir the oats, milk, yogurt and maple syrup together in a jar.

Cover and chill overnight.

Top with the blueberries in the morning.

Copyright 2026 Example Food Blog. All rights reserved.
`,
  },
  {
    name: 'web: copied with markdown headings and bold labels',
    kind: 'web',
    text: `# Lemon Garlic Salmon

**Prep time:** 5 minutes
**Cook time:** 12 minutes
**Servings:** 2

## Ingredients

- 2 salmon fillets
- 2 tbsp butter, melted
- 2 cloves garlic, minced
- 1 lemon, sliced
- Salt and pepper

## Instructions

1. Heat the oven to 400°F.
2. Place the salmon on a lined tray and brush with the butter and garlic.
3. Top with the lemon slices and bake for 12 minutes.
`,
  },
  {
    name: 'cookbook OCR: running head, page number, ligatures and two wrapped columns',
    kind: 'cookbook-ocr',
    text: `THE FAMILY KITCHEN                                142

OLD-FASHIONED BEEF STEW

Serves 6                    Bake 2 hours

2 pounds beef chuck, cut into 1-inch
cubes
3 tablespoons all-purpose flour
2 tablespoons vegetable oil
4 carrots, peeled and sliced
3 potatoes, cut into chunks
1 onion, chopped
4 cups beef broth
1 teaspoon dried thyme

Toss the beef with the flour. Heat the oil in a Dutch oven and brown the beef in batches. Add the vegetables, broth and thyme, cover, and bake at 325 degrees for 2 hours, until the meat is tender.
`,
  },
  {
    name: 'cookbook OCR: fractions as slashes, l for 1 and a stray pipe',
    kind: 'cookbook-ocr',
    text: `Sugar Cookies

MAKES 3 DOZEN

INGREDIENTS
|1 1/2 cups sugar
l cup butter, softened
2 eggs
2 tsp vanilla extract
3 cups all-purpose flour
2 tsp baking powder

DIRECTIONS
Cream the butter and sugar. Beat in the eggs and vanilla. Stir in the flour and baking powder.
Drop by spoonfuls onto a baking sheet. Bake at 350 degrees for 10 to 12 minutes until the edges brown.
`,
  },
  {
    name: 'cookbook OCR: older style with run in headings and numbered paragraphs',
    kind: 'cookbook-ocr',
    text: `Chicken Noodle Soup

Ingredients:
1 whole chicken, about 3 lbs
12 cups water
3 stalks celery, sliced
3 carrots, sliced
8 oz egg noodles
salt

Directions:
1. Simmer the chicken in the water for 1 hour, then lift it out and pull the meat from the bones.
2. Add the celery and carrots to the broth and cook until tender.
3. Stir in the noodles and the chicken and cook for 8 minutes more.
`,
  },
  {
    name: 'recipe card: from the kitchen of, short lines, makes line',
    kind: 'card',
    text: `From the kitchen of Grandma Rose

Peanut Butter Cookies
Makes: 24 cookies

1 cup peanut butter
1 cup sugar
1 egg

Mix. Roll into balls. Press with a fork.
Bake 350 for 10 minutes.
`,
  },
  {
    name: 'recipe card: handwritten style with oven temp and no headings',
    kind: 'card',
    text: `Mom's Banana Bread

3 ripe bananas
1/3 cup melted butter
3/4 cup sugar
1 egg
1 tsp vanilla
1 tsp baking soda
1 1/2 cups flour

Mash the bananas and stir in the butter. Mix in everything else.
Pour into a greased loaf pan and bake at 350 for 1 hour.
`,
  },
  {
    name: 'note: quick typed note, lower case, no punctuation',
    kind: 'note',
    text: `tacos
2 lbs ground beef
1 packet taco seasoning
8 tortillas
shredded cheese
lettuce
salsa
brown the beef then stir in the seasoning and 3/4 cup water
simmer 10 min
fill the tortillas
`,
  },
  {
    name: 'note: shopping style list then one line of method',
    kind: 'note',
    text: `Guacamole
3 ripe avocados
1 lime, juiced
1/2 red onion, diced
1 handful cilantro
salt
Mash the avocados with the lime and salt, then fold in the onion and cilantro.
`,
  },
  {
    name: 'note: dessert with unicode fractions and degree sign',
    kind: 'note',
    text: `Apple Crisp
Servings: 8
Prep time: 20 min
Bake time: 45 min

Ingredients
6 apples, sliced
¾ cup rolled oats
½ cup brown sugar
⅓ cup butter, melted
1 tsp cinnamon

Instructions
Spread the apples in a baking dish.
Mix the oats, sugar, butter and cinnamon, then scatter over the apples.
Bake at 350°F for 45 minutes until golden and bubbling.
`,
  },
  {
    name: 'note: pasta with bacon, no headings, numbered steps',
    kind: 'note',
    text: `Pasta Carbonara
200 g spaghetti
100 g bacon, diced
2 eggs
50 g grated parmesan
1. Boil the spaghetti in salted water until al dente.
2. Fry the bacon until crisp.
3. Whisk the eggs and the parmesan, then toss everything together off the heat.
`,
  },
  {
    name: 'non-English: Spanish with its own headings',
    kind: 'non-english',
    text: `Tortilla de patatas

Ingredientes
4 patatas
6 huevos
1 cebolla
aceite de oliva
sal

Preparación
Pela y corta las patatas en rodajas finas.
Fríelas a fuego lento con la cebolla durante 20 minutos.
Mezcla con los huevos batidos y cuaja la tortilla por ambos lados.
`,
  },
  {
    name: 'non-English: French with accents and cedillas',
    kind: 'non-english',
    text: `Crêpes sucrées

Ingrédients
250 g de farine
4 œufs
½ l de lait
2 cuillères à soupe de sucre
1 pincée de sel

Préparation
Mélanger la farine, le sucre et le sel. Ajouter les œufs puis le lait peu à peu.
Laisser reposer 1 heure. Cuire dans une poêle chaude beurrée.
`,
  },
  {
    name: 'non-English: German',
    kind: 'non-english',
    text: `Kartoffelsuppe

Zutaten
500 g Kartoffeln
1 Zwiebel
1 l Gemüsebrühe
2 EL Öl
Salz und Pfeffer

Zubereitung
Kartoffeln und Zwiebel würfeln und im Öl anbraten. Mit der Brühe aufgießen und 20 Minuten kochen.
`,
  },
  {
    name: 'non-English: Japanese',
    kind: 'non-english',
    text: `味噌汁

材料
水 600ml
だし 小さじ1
豆腐 1/2丁
味噌 大さじ2

作り方
1. 水にだしを入れて火にかける。
2. 豆腐を加えて温め、味噌を溶き入れる。
`,
  },
  {
    name: 'non-English: Russian Cyrillic',
    kind: 'non-english',
    text: `Борщ

Ингредиенты
500 г говядины
3 картофелины
2 свёклы
1 капуста

Приготовление
Сварите бульон из говядины. Добавьте нарезанные овощи и варите 40 минут.
`,
  },
  {
    name: 'non-English: Arabic right to left',
    kind: 'non-english',
    text: `شوربة العدس

المكونات
1 كوب عدس
1 بصلة
4 اكواب ماء

الطريقة
اسلق العدس مع البصل ثم اهرسه.
`,
  },
]
