# recipe-import

Pure TypeScript recipe text parsing and tag suggestions, shared by the web app (photo OCR import) and the iPad app (import from text, file, photo or web page). No React Native, DOM, Node or network imports. Everything is exported from `@skylite/shared`.

## `parseRecipeText(text, { ocr? })`

Returns `{ title, ingredients, parsedIngredients, steps, servings?, prepTime?, cookTime?, totalTime?, warnings }`. It never throws: input that is not a string, empty text and any internal failure return an empty recipe with a warning.

- **Ingredients** stay as cleaned lines in `ingredients` (the web form and the mobile form store the line). `parsedIngredients` is the same list split by `parseIngredientLine` from `../ingredients`, with the line itself in `raw`, so a line the ingredient parser cannot split is never lost. Pass `{ ocr: true }` for text from OCR to turn on the ingredient parser's OCR repair (`l cup` as `1 cup`).
- **Title:** a `Title:` or `Recipe:` line, else the first plausible line (not a heading, not a quantity line, not a credit line). ALL CAPS titles are title-cased.
- **Sections:** headings win. Recognised headings are Ingredients, Instructions, Directions, Method, Preparation, Steps and similar, plus Spanish, French, German, Italian, Portuguese, Russian, Arabic and Japanese equivalents. Notes, nutrition, tips and storage sections are dropped. `Ingredients: 2 cups flour` (content on the heading line) works.
- **Missing headings:** a line that starts with a quantity or a unit is an ingredient, and so is a short line with no verb and no end punctuation straight after the ingredient run (`salt`). Everything else is a step. Text before the first ingredient is treated as a description and ignored. Each such guess adds a warning.
- **Steps:** numbered (`1.`, `1)`, `Step 1`), bulleted, one paragraph per step, or one sentence per step. Wrapped lines are joined.
- **Quantities:** unicode fractions (`1½`, `¾`) become `1 1/2`, `3/4`. A trailing metadata line such as `Prep: 10 mins | Cook: 20 mins | Serves 4`, or markdown bold (`**Prep time:** 5 minutes`), fills `prepTime`, `cookTime`, `totalTime` and `servings`.
- **Web and OCR copy:** page noise (Print, Jump to Recipe, ratings, URLs, e-mail addresses, copyright, page numbers, cookbook running heads), stray OCR symbols, hyphenated line breaks, OCR bullets and misread leading `l`/`I`/`|` as `1`.
- **Other scripts:** text in any script is read (title, lines and headings); only the quantity heuristics and tag keywords are English.

### Limits (all tested)

- Input is capped at `MAX_INPUT_CHARS` (100,000 characters), only the first `MAX_INPUT_LINES` (4000) non-blank lines are read, and at most `MAX_LIST_ITEMS` (300) ingredients and 300 steps are returned. A warning says when text was left out.
- Every pass is linear: no nested or overlapping quantifiers, end-anchored trims are loops, and long lines skip the line pattern checks. `__tests__/recipe-import-fixtures.test.ts` feeds 100 KB of 28 adversarial shapes and requires each to parse and tag in under 100 ms (best of three runs).

## `suggestTags(recipe)`

Returns tags from `COMMON_RECIPE_TAGS` (Breakfast, Lunch, Dinner, Snack, Dessert, Quick, Vegetarian, Vegan, Gluten-free, Kid-friendly, Healthy, Comfort food, Slow cooker, Grill), without duplicates, in that order. Input: `{ title, ingredients, steps, prepTime, cookTime, totalTime, keywords }`; `keywords` is for a source's own categories (a recipe web page). It never throws, and reads at most 500 lines per list and 2000 characters per line.

| Tag | Rule |
|---|---|
| Slow cooker | slow cooker, crockpot, crock pot or slow cook anywhere in the recipe |
| Grill | grill, grilled, grilling, barbecue, bbq anywhere in the recipe |
| Dessert | dessert word in the title or keywords (cake, cookie, brownie, pie, banana bread, mousse...), or a no-meat, no-fish recipe with sugar plus a sweet ingredient (cocoa, chocolate, frosting...) |
| Snack | snack word in the title or keywords (dip, hummus, popcorn, guacamole, bites...) |
| Breakfast | breakfast or brunch in the title, or a breakfast word (pancakes, oatmeal, omelet, eggs, granola...) unless the dish is a dessert or snack, or eggs with bacon, sausage, ham, hash browns or toast and no pasta or rice |
| Lunch | sandwich, wrap, salad, soup, bowl, quesadilla... in the title; never for a dessert |
| Dinner | dinner in the title; a dinner word in the title (casserole, stew, curry, pasta, tacos...); pasta or rice with meat or fish; or a meat or fish main with at least three ingredient lines. Not for desserts, snacks or breakfasts |
| Quick | total time, or cook plus prep time, under 30 minutes (a prep time alone does not count); `N minutes` in the title with N under 30; or quick or speedy in the title |
| Healthy | healthy, low fat, low calorie, nutritious, clean eating, heart healthy anywhere |
| Kid-friendly | kid friendly, kids, family friendly, mac and cheese, nuggets, pancakes, pizza, spaghetti... in the title or keywords |
| Comfort food | comfort, casserole, pot roast, meatloaf, stew, chili, lasagna... in the title or keywords (not for snacks) |
| Vegan, Vegetarian, Gluten-free | claim based, see below |

### Diet tags are claims, never guesses

These sit next to the meal planner's dietary exclusions, so a wrong tag is worse than a missing one.

- **Vegetarian / Vegan** are suggested only when the title or keywords say so (`vegetarian`, `meatless`, `veggie`, `vegan`), the mention is not negated (`not vegan`, `non-vegetarian`, `vegan option`, `vegan: no`), and nothing in the ingredients or steps contradicts it. A missing meat word is never taken as proof.
- **Never Vegetarian or Vegan** when the title, ingredients or steps contain meat, poultry, cured meat, fish, shellfish, fish sauce, gelatin, lard and similar (`MEAT`, `FISH`, `HIDDEN_ANIMAL` in `tags.ts`), or any word of the meal planner's `fish` and `shellfish` allergen alias groups (`ALLERGEN_ALIASES`: mussels, scampi, surimi, dashi...).
- **Never Vegan** also when there is dairy or egg: the local `ANIMAL_PRODUCTS` list plus the meal planner's `dairy` and `egg` alias groups (parmesan, halloumi, mascarpone, aioli, meringue...).
- Plant based forms do not count as animal products: coconut, almond, soy and oat milk, peanut butter, cream of tartar, butter beans and the rest of `ALLERGEN_SAFE_FORMS.dairy.phrases`, plus the local `PLANT_PHRASES`.
- **Gluten-free** only when the title or keywords say so and no wheat, flour, bread, pasta, soy sauce, beer... appears in the ingredients or steps (gluten-free versions and naturally gluten free flours excepted).
- `DIETARY_TAGS` and `isDietaryTag` let a UI leave these three off until the user turns them on. The web import does this.

### Reference lists

Keyword lists live at the top of `tags.ts`. A change to them must come with a fixture or a test in `__tests__/recipe-import-tags.test.ts` or `__tests__/recipe-import-fixtures.test.ts`.

## Fixtures

`__tests__/fixtures/recipe-text.ts` (exact expectations) and `recipe-text-extra.ts` with `recipe-text-expected.ts`: blog copy, web copy, cookbook OCR, recipe cards, typed notes and non-English text (Spanish, French, German, Japanese, Russian, Arabic). Expected output was reviewed by hand; a parser change shows up as a diff in the expectations file.
