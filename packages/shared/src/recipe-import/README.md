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

- Input is capped at `MAX_INPUT_CHARS` (100,000 characters), only the first `MAX_INPUT_LINES` (2000) non-blank lines are read, and at most `MAX_LIST_ITEMS` (300) ingredients and 300 steps are returned. A warning says when text was left out, and `truncated` is set to `true` (pass it to `suggestTags`).
- Work grows in proportion to the input. The patterns avoid nested or overlapping quantifiers, end-anchored trims are loops, and long lines skip the line pattern checks. Merging wrapped lines is the one place that could go quadratic (each new line rescanning and copying the item built so far), so those checks read only the last 40 to 200 characters of the item, and an item stops growing at about 1500 characters (it is split at the next sentence end) and at 3000 characters at the latest (it is split at the line break); the next wrapped line starts a new one.
- `__tests__/recipe-import-fixtures.test.ts` and `recipe-import-review.test.ts` feed 100 KB adversarial shapes (28 and 6) to Node and require each to parse and tag in under 100 ms (median of five runs; the budget is multiplied by `PERF_BUDGET_SCALE`, which CI sets to 4, see `__tests__/README.md`). `recipe-import-hermes.test.ts` runs 30 shapes in the real Hermes VM that the Expo app uses, where regexes and string concatenation are several times slower, with a budget of 500 ms each (also scaled). It is skipped, with a printed warning, when the `hermes` CLI is not installed (react-native ships it for macOS only).

## `splitRecipeText(text)` (several recipes in one text)

`split.ts`. Returns `{ recipes: [{ title, body }], other, certain }` when the text looks like two or more recipes, else `null`: read it as one recipe. `splitRecipeAsText(recipe)` gives the text of one of them for `parseRecipeText`.

- **What starts a recipe**, tried in this order: a label on each (`Recipe: Pancakes`), headings (Markdown `#`, or a line underlined with `===` or `---`), separator lines (`---`, `***`, `===`, a form feed), a title in front of each Ingredients heading. Two or more parts must have their own ingredients and their own steps.
- **Doubt gives `null`.** Two whole recipes for the same dish are a blog post and its recipe card. A dish name above the name of the first part (`The Ultimate Burger`, `Burger Patties`) is one recipe, unless every recipe has a second title line. A part named like a piece of a dish (`For the sauce`, `Frosting`, `Vegan variation`) belongs to the recipe before it. A name such as `Tomato sauce` counts as a recipe only when two other dishes are there. Below one heading, the parts are recipes when the heading names a collection (`Family recipes`, `Dinner`), or when they all look like whole recipes, share no word with the heading, and the heading has no servings, ingredients or method of its own.
- **`certain`** is true only when the text itself labels every part as a recipe (`Recipe 1: Pancakes`, `Title: Pancakes`). Only then may the app open a list by itself. A dish with a sauce, or a cake with filling and frosting, can be written exactly like several recipes, so headings, separators and the number of parts are only a guess: the app opens the text as one recipe and offers the list in one line on the form.
- **No line is lost.** What belongs to no recipe (a table of contents, an introduction) is in `other`, for the screen to show.
- Text over `MAX_SPLIT_CHARS` (256 KB) is not split. Work grows with the length of the text (tested with 256 KB shapes).

## `joinRecipePages(texts)` and `appendPageText(before, page)` (several photographed pages)

`pages.ts`. Leaves out running heads, page numbers and "continued" lines at the edges of pages, only where two pages prove them to each other: numbers of 10 or more that are as far apart as the pages, or the same title-like line at the same edge. A line that can be food or a section heading stays. `dropped` lists what was left out. `appendPageText` puts one page below the other and keeps a sentence that runs over the page break in one step.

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

- **Vegetarian / Vegan** are suggested only when the title or keywords say so (`vegetarian`, `meatless`, `veggie`, `vegan`), the mention is not negated or hedged (`not vegan`, `non-vegetarian`, `vegan option`, `vegan-ish`, `vegan: no`), and nothing in the recipe contradicts it. A missing meat word is never taken as proof.
- **The contradiction scan reads the whole recipe.** `diet.ts` does one pass over every word of the title, ingredients and steps (no per-line or per-list cap), looking words and short phrases up in sets. It finds meat, poultry, cured meat, fish, shellfish, fish sauce, gelatin, jello, lard and similar, plus every word of the meal planner's `fish` and `shellfish` allergen alias groups (`ALLERGEN_ALIASES`: mussels, scampi, surimi, dashi...). That blocks both Vegetarian and Vegan. Goat is meat, but goat cheese and goat milk only block Vegan.
- **Never Vegan** also when there is dairy, egg or honey: the local list plus the meal planner's `dairy` and `egg` alias groups (parmesan, halloumi, mascarpone, aioli, meringue, Nutella...). Dairy and egg words in the title do not count, so "Vegan Buttermilk Pancakes" can still be tagged.
- Plant based forms are exact phrases only: `ALLERGEN_SAFE_FORMS.dairy.phrases` (coconut milk, coconut cream, coconut yogurt, oat, almond, soy, rice and cashew milk, peanut and almond butter, cream of tartar, butter beans...), a dairy or egg word right after `vegan`, `flax` or `chia` (`vegan mayo`, `flax egg`), `plant based` milk, and egg replacer. `X-free` counts only when X is the allergen itself: `dairy-free`, `milk-free`, `egg-free` and `casein-free`. Everything else stays an animal product: `cage-free eggs`, `fat-free milk`, `sugar-free yogurt`, `lactose-free milk` (still milk), `coconut custard`, `apple cheddar`, `vegetable cream cheese`.
- A celery rib is not a rib (`2 ribs celery`); every other `rib` (rib eye, prime rib, short ribs) blocks.
- **Fails closed.** If the recipe was cut (`truncated: true` from `parseRecipeText`, which the web import passes on), or has more than 100,000 characters to scan, no Vegetarian, Vegan or Gluten-free tag is suggested at all.
- **Gluten-free** only when the title or keywords say so, no line was cut by the per-line cap, and no wheat, flour, bread, pasta, soy sauce, beer... appears in the ingredients or steps (gluten-free versions and naturally gluten free flours excepted). A line over 2000 characters, or a list over 500 lines, counts as a cut line.
- `DIETARY_TAGS` and `isDietaryTag` let a UI leave these three off until the user turns them on. The web import does this.

### Reference lists

Keyword lists live at the top of `tags.ts`. A change to them must come with a fixture or a test in `__tests__/recipe-import-tags.test.ts`, `recipe-import-diet.test.ts` (every term of the earlier regex word lists plus a held-out set of literal lines, blocking and plant based) or `recipe-import-fixtures.test.ts`.

## `extractRecipeFromHtml(html, url)` (web pages)

`web.ts`. Pure: the caller downloads the page (the iPad does it in `apps/mobile/lib/recipe-import/fetch-page.ts`) and passes the HTML text. Returns a draft (`title`, `description`, `ingredients`, `steps`, `servings`, `prepMinutes`, `cookMinutes`, `totalMinutes`, `keywords`, `category`, `cuisine`, `imageUrl`, `sourceUrl`, `source`, `warnings`, `truncated`) or `{ error, message }` with `error` one of `too_large`, `not_a_recipe`, `needs_login`, `paywall`. Use `isWebExtractError` to tell them apart. It never throws.

- **Order:** schema.org Recipe in JSON-LD (handles `@graph`, top-level arrays, `@type` arrays such as `["Recipe","NewsArticle"]`, a Recipe nested in `mainEntity`, `HowToSection`, `HowToStep` and plain strings, and an `image` given as an `@id` reference into the same graph), then microdata (`itemtype` Recipe), then the readable page text through `parseRecipeText` (scripts, styles, nav, footer, aside and forms are dropped). `source` says which one was used.
- **Fields:** `recipeYield` (string, number or array; a bare number becomes "N servings"), `prepTime`, `cookTime` and `totalTime` (ISO 8601 durations to minutes), `keywords` (string or array), `recipeCategory`, `recipeCuisine`, `image` (string, object or array: the address only, made absolute against `url`; it is never downloaded here). Entities are decoded and tags are stripped from every string. Leading step numbers ("1.", "Step 2:") are removed.
- **Limits (all tested):** pages over 2 MB are refused (`too_large`). One hand written scanner reads the HTML (no regex over the page), so work grows with the input: at most 80,000 elements, 200 levels deep. A JSON-LD block over 1 MB, or nested more than 40 deep (checked by a linear scan first), is skipped; `JSON.parse` runs in try/catch, with one retry that repairs raw line breaks inside strings. The Recipe search visits at most 20,000 values. At most 300 ingredients and 300 steps are kept (then `truncated` is true; pass it to `suggestTags`, which then suggests no diet tag).
- **Errors:** no recipe plus a password field on a short page is `needs_login`; no recipe plus paywall wording (or `isAccessibleForFree: false`) is `paywall`; otherwise `not_a_recipe`. A recipe found on a page flagged as paywalled still imports, with a warning.
- **Tests:** `__tests__/recipe-import-web.test.ts` with 15 synthetic pages in `__tests__/fixtures/web/` (WordPress Recipe Maker, Tasty Recipes, Yoast graph, AllRecipes-like, NYT-like, BBC-like, two microdata, two text-only blogs, messy JSON-LD, error pages) and 23 adversarial shapes (200 ms budget on Node). `recipe-import-web-hermes.test.ts` times 15 shapes in the real Hermes VM (1500 ms budget) and compares the fixture results with Node; it is skipped with a printed warning when the `hermes` CLI is missing. The fixtures are written for the tests; no real page is copied.

## Fixtures

`__tests__/fixtures/recipe-text.ts` (exact expectations) and `recipe-text-extra.ts` with `recipe-text-expected.ts`: blog copy, web copy, cookbook OCR, recipe cards, typed notes and non-English text (Spanish, French, German, Japanese, Russian, Arabic). Expected output was reviewed by hand; a parser change shows up as a diff in the expectations file.
