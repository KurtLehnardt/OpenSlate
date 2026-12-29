# meal-planner

The deterministic weekly meal planner (meal planning P2, issue #76). It is pure TypeScript: no React Native, DOM, Node, database, network or AI. The web app and the Expo app both import it from `@skylite/shared`. It reuses `../ingredients` for all parsing, keys, pantry coverage and quantity merging, and adds none of its own.

```ts
import { planMeals } from '@skylite/shared'

const plan = planMeals({
  recipes,            // { id, title, ingredients: string[], servings?, tags?, prepMinutes?, favorite?, rating? }
  pantry,             // { name, expiresOn?: 'YYYY-MM-DD' }
  startDate: '2026-12-07',
  endDate: '2026-12-13',   // inclusive
  slots: ['dinner'],       // breakfast | lunch | dinner | snack
  householdSize: 4,
  constraints: { excludeTags: ['fish'], maxWeekdayPrepMinutes: 30, noRepeatDays: 7 },
  seed: 'reroll-3',
})
```

The result is a `MealPlan`: `slots` (one per date and slot, each with `recipeId`, `source`, `reasons`, `score` and `coverage`), `shoppingList`, `warnings`, `excluded` (recipes removed by tag, id or ingredient constraints, each with a reason for the UI), `seed` and `plannerVersion`. `planMeals` never throws. Bad input gives warnings and empty slots.

## The pantry is presence only (the contract for P5 and P6)

An item is either in the pantry or not. The planner reads `name` and `expiresOn` and nothing else. Quantity and unit are never read, so:

- `Egg` in the pantry covers `12 eggs` and `2 dozen eggs`.
- A meal does not use up the pantry for the next meal. Two recipes that both need the same pantry item are both fully covered by it.
- The shopping list holds only ingredients the pantry lacks entirely. It never holds a shortfall ("you have 1 egg and need 12").

P5 (grocery list) and P6 (apply plan) must treat `shoppingList` that way, and must not assume stock is tracked. Several entries with the same name (two cartons of eggs with different expiry dates) are fine: cartons that have not expired are used soonest-expiring first, and a carton already counted for an earlier meal's expiry bonus is passed over for the next one. Entries that tie on expiry are told apart by storage key and then by name, never by their position in the input.

## Determinism

The same input and seed give the same plan, on every engine. Nothing reads `Math.random` or the clock. Dates are `YYYY-MM-DD` strings and all calendar maths uses `Date.UTC`, so the plan does not depend on the host timezone. (The shared vitest config pins `America/Chicago`; the tests also set `process.env.TZ` to seven other zones around daylight-saving changes and compare the plans.) The order of `recipes` and `pantry` does not change the result, down to the last field: recipes are sorted by id first, pantry items are put in a canonical order (soonest expiry, then storage key, then name) before any choice between them, ties between recipes go to the lower title and then the lower id, and every random number depends only on `(seed, date, slot, recipe id)`, never on how many numbers were drawn before. A test reverses and shuffles both inputs and compares the full output. On macOS the test suite also runs the planner in the real Hermes VM that ships with React Native and requires the identical JSON. **The Hermes check runs only on macOS**: react-native ships the `hermes` CLI for macOS only, so on Linux CI those tests are skipped (the run prints a console warning saying why) and the planner is checked on Node only. Run `pnpm --filter @skylite/shared exec vitest run meal-planner` on a Mac before changing anything the Expo app depends on.

Seeds: a safe integer is used as is (modulo 2^32). Any other seed, including 0.25 or 0.75, is hashed from its text with FNV-1a, so fractional seeds do not collapse to 0.

Duplicate recipe ids are rejected with a `duplicate_recipe_id` warning. One copy is kept: the one with the smallest JSON text, so which one never depends on input order.

## Hard constraints

A recipe that fails any of these is never picked.

- **Slot fit.** A recipe tagged with meal slots (`breakfast`, `lunch`, `dinner`, `snack`) fits only those slots. Without a meal-slot tag, a recipe tagged `dessert`, `side`, `drink`, `appetizer`, `starter`, `sauce`, `dip`, `condiment`, `smoothie` or `cocktail` (also plural, `side dish`, `beverage`; see `NON_MEAL_TAGS`) fits no slot at all, so a dessert is never planned as dinner. **An explicit meal-slot tag always wins**: a recipe tagged `smoothie` and `breakfast` is a breakfast, `starter` and `dinner` is a dinner, and it fits only the slots it names. Any other recipe fits lunch and dinner. Turn all of this off with `options.enforceSlotFit: false`.
- **Tags.** Case, spaces, hyphens and underscores fold to one hyphen (`Gluten free`, `gluten_free` and `Gluten-Free` are one tag). `includeTags`: the recipe has all of them. `excludeTags`: it has none. Tags imply others (`TAG_IMPLICATIONS`): vegan implies vegetarian and dairy-free, for include and exclude alike. Nothing else is implied, and it does not run backwards.
- **dietaryRestrictions.** The household's restrictions (`DIETARY_RESTRICTIONS`: vegetarian, vegan, gluten-free, dairy-free, nut-free, kosher, halal, low-carb, keto, paleo), enforced on top of the tags and ingredients above (`dietaryRules` in `dietary.ts`). A recipe is left out when its title or ingredient lines show the problem; hidden ingredients in a sauce or a store-bought item cannot be seen, so labels still need checking. `vegetarian` and `vegan` scan the title and ingredient lines with `scanDiet` (meat, fish and gelatin; for vegan also dairy, egg and honey) and fail closed on a recipe too long to read; the recipe's own tags are not trusted. `dairy-free`, `nut-free` (tree nut and peanut) and `gluten-free` add the allergen groups below as excluded ingredients, so the safe forms apply (almond milk and peanut butter are not dairy, almond flour is not gluten). `halal` and `kosher` need the tag AND exclude pork, bacon, ham, lard, gelatin, cured pork and plain sausage by word (halal also alcohol such as wine, mirin, rum, sake and bourbon; kosher also shellfish, catfish, eel and rabbit). `keto` needs the tag AND excludes pasta shapes, noodles, bread, rice, sugar, potato, flour, honey, syrup, oats, corn, beans and quinoa (cauliflower rice, sugar-free, keto bread, spaghetti squash, nut flours and green beans are fine). `low-carb` and `paleo` cannot be read from text, so the recipe must carry the tag. A removed recipe appears in `excluded` with code `dietary_restriction` (vegetarian, vegan, keto) or the existing codes. An unknown name is ignored with an `invalid_input` warning, and so is a value that is not a list (a lone text value is read as one restriction). `dietaryProblem(recipe, restrictions)` gives the same answer for one recipe, for a screen that adds a recipe by hand.
- **excludeIngredients.** See the next section.
- **excludeRecipeIds.**
- **maxWeekdayPrepMinutes.** Monday to Friday only. A recipe with no prep time is allowed.
- **noRepeatDays** (default 7, 0 turns it off). The same recipe may not appear on dates closer than N days. 7 allows the same weekday next week. Planned slots, `alreadyPlanned` slots and `recentlyEaten` meals all count, on both sides of a date.
- **alreadyPlanned.** These slots keep their recipe (`source: 'locked'`), and count for repeats and variety. A `recipeId` of `null` keeps the slot empty on purpose (a night out): it is not planned over. Locked ingredients stay off the shopping list unless `options.includeAlreadyPlannedInShoppingList` is true.

## Excluded ingredients: a convenience filter, not an allergy guarantee

`excludeIngredients` reads free text and cannot know every hidden source (a sauce, a spice blend, a store-bought stock). Use it to save the user effort, never as the only safeguard for an allergy. It prefers false positives: a recipe wrongly removed is acceptable, a recipe wrongly kept is not.

A recipe is removed when an excluded term appears as a whole word, singular or plural (`peanut` matches `peanuts`, never `peanutty`; `egg` matches `eggs`, never `eggplant`), in any of:

- the raw ingredient line, so every alternative (`oil or peanut oil`), parenthesis (`oil (peanut or canola)`), note and text after a comma counts;
- the parsed ingredient name, its storage key and its match key, so synonyms from the ingredient module apply in both directions (`coriander leaves` is `cilantro`, `garbanzo` is `chickpea`, `scallion` is `green onion`, `prawn` is `shrimp`, `aubergine` is `eggplant`);
- the recipe title.

A term is also expanded through two explicit tables, and nothing else is expanded:

- `ALLERGEN_ALIASES`. The group names are `peanut`, `sesame`, `dairy`, `gluten`, `egg`, `shellfish`, `tree nut`, `fish` and `soy`. `milk` is another name for `dairy`, `wheat` for `gluten`, `nut`, `tree nut` and `tree nuts` for `tree nut`, and `soya` for `soy`. What a family types is read by `food-entries.ts` first: "nuts" asks for tree nuts and for peanuts, and "peanut allergy", "milk products", "raw eggs", "shell fish" and "1. peanuts 2. eggs" ask for their groups. An entry counts as understood only when the planner leaves out what its words name. Every other entry is only compared as it is, and a warning says so. An exception such as "except almonds" is not followed, so almonds are left out too. A few foods that are no allergen group also ask for their kinds (`KINDS_OF` in `more-names.ts`): pork, beef, corn, celery, cheese, pasta and mushroom. Each group lists the foods that contain the allergen, for example:
  - `peanut`: groundnut, arachis, satay.
  - `sesame`: tahini, hummus, za'atar, halva, gomasio, sesame oil.
  - `dairy`: milk, butter, cream, cheese, yogurt, ghee, whey, half-and-half, crème fraîche, mascarpone, pecorino, parmesan, ricotta, mozzarella, cheddar, feta, brie, sour cream, custard, ice cream, kefir, paneer, casein, lactose and more cheeses.
  - `gluten`: wheat, flour, barley, rye, bread, pasta (penne, spaghetti, macaroni and the rest), panko, pizza dough, croutons, naan, pita, tortilla, couscous, bulgur, semolina, seitan, farro, spelt, breadcrumbs, cracker, biscuit, cake, pastry, puff pastry, phyllo, filo, noodles, ramen, udon, orzo, lasagna, gnocchi, malt, beer, soy sauce and more baked goods.
  - `egg`: mayonnaise, mayo, aioli, meringue, hollandaise, custard.
  - `shellfish`: shrimp, prawn, crab, lobster, scallop, crayfish, langoustine, scampi, crawfish, mussel, clam, oyster, squid, calamari, octopus.
  - `tree nut`: nut, almond, cashew, walnut, pecan, pistachio, hazelnut, macadamia, brazil nut, pine nut, praline, marzipan, nutella, frangipane, pesto.
  - `fish`: salmon, tuna, cod, anchovy, sardine, tilapia, halibut, trout, mackerel, haddock, fish sauce, worcestershire.
  - `soy`: soy sauce, tofu, edamame, miso, tempeh, tamari, soybean.

  The exact lists are in `analyze.ts`, and a test excludes every listed alias. More names, among them foreign ones, are in `more-names.ts` with exceptions such as "masa harina" for gluten. An exception takes back an added name and never one of the lists in `analyze.ts`. The expansion goes one way: excluding `tahini` does not exclude `sesame`, and a term that is not a group name expands nothing. Over-matching is accepted: `gluten` lists flour, beer and soy sauce, so a recipe with "flour or rice flour" is removed.
- `EXCLUSION_SYNONYMS`: `coriander` and `cilantro` mean each other (the ingredient module keeps the spice and the herb apart).

For the group terms only, the scan reads the raw line and the title one clause at a time (split at commas, semicolons, brackets, slashes and "or") and skips the safe forms in `ALLERGEN_SAFE_FORMS`, so these stay in:

- "X-free" phrases for the same group: `gluten-free pasta`, `1 cup gluten free all-purpose flour`, `dairy-free cheese shreds`, `peanut-free granola`, `egg-free mayo`, and a trailing `pasta, gluten-free`. The safe stretch ends at "and", "plus" or "with". It is per group: `gluten-free soy sauce` is safe for gluten and still removed for soy.
- Plant milks and look-alikes for dairy: coconut, oat, almond, soy, rice, cashew and hemp milk, cream, yogurt, cheese and butter; peanut, nut, cocoa, shea and apple butter; cream of tartar; butter beans.
- For gluten: rice, corn, almond, coconut, chickpea and other flours, noodles, pasta and tortillas (rice noodles, corn tortillas, almond flour).

An alternative that names the allergen is still removed: `butter or margarine` and `1 cup oat milk, 2 tbsp butter` both exclude dairy, and `gluten-free pasta or regular pasta` excludes gluten. A free phrase after "or" or a slash is an alternative, not a description: `butter (or dairy-free)` and `flour or gluten-free` still exclude, while `pasta, gluten-free` and `dairy-free butter` do not. `wheat-free` is not a safe form of gluten (`wheat-free rye bread` and `wheat free spelt flour` exclude). A test file of more than 100 hand-written lines (not derived from the table) checks every group, with 30 safe lines that must stay.

A line longer than 1000 characters is not scanned word by word and counts as a hit. Each removed recipe is listed in `plan.excluded` with a reason such as `Possibly contains peanut ("1 tbsp oil (peanut or canola)")`. When every recipe is removed, the empty slot says how many were removed by an ingredient.

## Scoring and selection

Dates run in order and slots run breakfast, lunch, dinner, snack. Every eligible recipe gets a score; the slot then takes a **seeded weighted draw among the best three**, with weight = (score minus the lowest of the three) + 0.1, so the best is the most likely but a reroll with another seed can pick the second or third. `weights.topPicks: 1` always takes the best. Ties in score go to the lower title, then the lower id. The weights are exported as `DEFAULT_WEIGHTS` and can be overridden with `options.weights`. A weight that is not finite is replaced by its default, a negative one is clamped to 0 (`recencyHorizonDays` and `topPicks` to 1, `topPicks` is floored), and each case adds an `invalid_input` warning.

| Term | Weight | Meaning |
|---|---|---|
| pantry | +3.0 x coverage | covered required lines / required lines, using `pantryCoversIngredient`. A pantry item that has expired by the slot date does not cover. |
| expiring | up to +1.5 | Each covering item that expires d days after the slot date (d from 0 to 5) has urgency 1 - d/6. The bonus is 1.5 x min(1, sum of urgencies / 2). An item earns it once per plan, whether a planned or a locked meal used it. |
| favorite | +1.0 | `favorite: true`. |
| rating | +0.25 per star above 3 | -0.5 to +0.5. No rating is neutral. |
| recency | up to +0.5 | 0.5 x min(1, days since the nearest use / 14). Never used counts as 14 or more. |
| mainRepeat | -1.5 | Same main ingredient as a meal on the same or an adjacent day. |
| tagRepeat | -1.0 | A shared non-dietary tag with a meal on the same or an adjacent day. |
| sharedPerishables | up to +0.4 | 0.4 x min(1, n / 2), where n is the number of perishable ingredients the pantry lacks that a meal planned within 6 days also lacks, so one purchase serves both. Perishable means a fresh herb, dairy or fresh produce from the explicit lists in `PERISHABLE_CATEGORIES`, and not canned, dried, frozen, ground, a sauce or a powder (`NOT_FRESH_WORDS`). |
| cuisine | +0.75 | The recipe carries one of `PlanInput.preferredCuisines` as a tag. Soft: it never removes a recipe, and a preferred cuisine tag is not a variety tag, so it is not penalised as a repeat. 0 when no cuisine is set. |
| jitter | +0 to 0.2 | Seeded. Separates near ties. |

The main ingredient is the first required line whose match key is not in `NON_MAIN_INGREDIENTS` (salt, oil, garlic, onion, flour, and so on). Dietary, slot and effort tags (`NON_VARIETY_TAGS`, plus any `includeTags`) never count for variety. Every planned slot returns its `ScoreBreakdown` and reasons (pantry coverage, expiring items by name once each, shared perishables, favourites, variety, and a `seeded_pick` reason when the pick was not the best score).

The planner is greedy, so it is not optimal over the whole week: a good recipe may be spent early. That is the price of a plan that is explainable and fast.

## Coverage and the shopping list

Each planned or locked slot carries a `RecipeCoverage` computed for its own date:

- `covered`: required lines with the pantry item that covers them and its days to expiry.
- `missing`: required lines the pantry does not cover.
- `unparseable`: lines with no ingredient name (`1 lb and 4 oz`, `!!!`). Blank lines are skipped. A recipe with unparseable lines adds one `unparseable_lines` warning.
- `PlannerRecipe.unreadText` is in none of these lists. It is text that the caller found in a stored entry without an ingredient name in its place. Only the diets and `excludeIngredients` read it.
- `optional`: lines marked optional. They never count as missing and never reach the shopping list.
- `coverage`: covered / (covered + missing), 0 when there are no required lines.

`shoppingList` merges the `missing` lines of the planned slots, grouped by match key and sorted by key. The match key (`egg`, `diced tomato`) is for grouping only. Each item's display name is the parsed ingredient name of the first line that mentioned it (`eggs`, `diced tomatoes`), and the item's `lines` pluralise a bare count above 1 (`3 eggs`, `2 avocados`, `3 tomatoes`) and singularise a count of 1 (`1 egg`). Containers and measured amounts keep the name as written (`1 can diced tomatoes`, `2 cups rice`). For each line the amount is the top of a range (`2-3 cloves` buys 3), scaled by `householdSize / servings` (unscaled when the recipe has no servings), then added with `addMeasure`, which uses `mergeQuantities`: `1 cup flour` and `2 tbsp flour` become `1 1/8 cups flour`, and amounts that cannot be added (`1 cup rice`, `1 package rice`) stay as separate measures. After merging, bare counts and containers (eggs, cans, cloves, bunches) are rounded up to whole units, while measured amounts (cups, grams) keep their fraction. Each item lists the recipes that need it. `buildShoppingList` is exported for P5. `shoppingSources(requests, pantry, householdSize, parseCache?)` (in `coverage.ts`) computes its input for recipes that are already planned, with the same parsing, pantry coverage, expiry rule and scale as `planMeals`, so the grocery list of P5 cannot disagree with the planner's own. A test checks that both give the same list.

## Edge cases

- **No recipes.** Every slot is empty with a `no_recipes` reason, and there is one `no_recipes` warning.
- **Fewer recipes than slots, or the repeat window blocks everything.** Decision: repeat, with a warning, rather than leave a gap. The planner picks the eligible recipe whose nearest use is farthest away (no draw), adds a `repeat_fallback` reason to the slot and a `repeat_relaxed` warning. Only the repeat window is relaxed, never a tag, ingredient, prep or slot rule. A `fewer_recipes_than_slots` warning says it up front. Set `options.allowRepeatFallback: false` to leave those slots empty instead.
- **Constraints nobody can satisfy.** The slot is empty, its reason counts what removed each recipe ("3 with an excluded tag, 2 not for snack"), and one `slots_empty` warning is added.
- **Bad input** (invalid dates, no valid slots, bad household size or weights, duplicate ids, unknown locked recipe, a range over 366 days): warnings, and a partial or empty plan. An `internal_error` warning is a last-resort guard and the tests assert it never appears.

## Invisible characters

A zero-width space, a joiner or a soft hyphen (`pe<U+200B>anuts`) splits a word for the tokeniser. The exclusion scan and the diet scans read such a text twice, as it is and without those characters, and a hit in either counts (`readings` in `analyze.ts`). Removing them alone would hide `wheat<U+200B>flour`. The ingredient keys do not change: they are stored.

## Suggestions for one meal

`suggestMeals(input, cache?)` in `suggest.ts` gives the best recipes for one meal with the reasons in words. The rules, the points and the sentences are in `docs/specs/recipe-ideas.md`, section 4. It has no seed and no draw: the same data gives the same ideas on every device.

- **One rule for food.** What the family may eat is decided in `eligibility.ts`, for the planner and for the suggestions. A test compares both on 300 generated households.
- **Never throws.** On an error there are no ideas, `empty` is `'error'` and `error` holds the message for the log. `empty` also tells the other empty states of section 4.6 apart.
- **Time comes in as data.** `today`, `minuteOfDay` and `date` (the day of the meal). `suggestionDay` says whether the suggestion is for today or tomorrow.
- **Words are for the reader, points are for the meal.** "By tomorrow" and "4 days ago" count from `today`. The points and the no-repeat window count from `date`.
- **Keep a cache.** `createSuggestCache()` keeps the parsed lines and the result of the food rules, per recipe id, `updatedAt` and food settings. A kept result is used only when the text of the recipe is also the same. The lines and names start new above `MAX_KEPT_LINES` and `MAX_KEPT_NAMES`.
- **In small pieces.** `startSuggestMeals(input, cache)` returns a job. Call `step()` until it returns false, look at the clock between the calls, then read `result()`. A job keeps the settings it was started with: drop it, and start a new one, when an allergy, a diet or anything else in the input changes.
- **Unreadable is not on hand.** A line without an ingredient name ("2 cups") costs points like a missing one, and "You have everything." is then never said.
- **Settings that are not understood** are in `warnings`, as in the planner. `constraints` is required.

## A recipe that a model wrote

`checkGeneratedRecipe(recipe, rules, { edited })` decides whether a person sees a generated recipe at all, and what they must look at before they save it (docs/specs/recipe-ideas.md, section 8). It is pure and deterministic, and it never throws.

- **It fails closed.** An error, an unknown field, an empty list, a line it cannot read or settings it cannot read reject the recipe.
- **It is never less strict than the planner.** The title and the ingredients go through `whyLeftOut`. A test compares both on generated households. Then the same rules read the description and every step.
- **A person always decides.** `mustConfirm` is true for every household with a diet, a tag or a food to leave out, also when `review` is empty. `rules` has the family's rules by name, `notEnforced` the foods that no list knows.
- **Silence has to be earned.** Outside the ingredient list a word stays silent only when a line of the list explains it, or when it is a harmless word of `KITCHEN_WORDS` that does not stand in the place of a food (`recipe-prose.ts`): "bake until crisp" is silent, "add the crisp" is shown. Every other word is shown. So a food must never be added to `KITCHEN_WORDS`; a test guards that.
- **A name in a step can mean a line of the list.** "Melt the butter" means the vegan butter of the list, "the pasta" the gluten-free penne. All words of the name must be in the same line, and the last one must be the thing itself: "butter" is not the butter beans.

**What it cannot find.** A food that a step calls "it", "them", "the tin" or "the liquid" without naming it anywhere. What is inside a bought product, a brand or a dish whose name does not tell, traces, and whether a food was near an allergen. Names in other languages are found only when they are in the lists; the other ones are shown as unknown words, and so is a language the app does not know. An English word that is also a food can be overlooked when it stands where a verb stands. Kosher, halal, keto, low-carb and paleo cannot be proven by words, so they are returned in `unconfirmed`. It is a convenience filter, not an allergy guarantee, and every screen that shows a result must say "check labels".

**How well it finds names it was not made for.** Three lists put foods into titles, ingredients, descriptions and steps. The first run is the honest one, because the gaps it found were closed afterwards:

| List | Placements | Rejected | Shown | Only "cannot confirm" | Silent | Silent today |
|---|---|---|---|---|---|---|
| A reviewer's, allergens | 1,679 | 1,239 | 362 | 0 | 78 | 0 |
| A reviewer's, diets | 381 | 326 | 39 | 4 | 12 | 0 |
| A second one, allergens | 395 | 313 | 79 | 0 | 3 | 0 |
| A second one, diets | 86 | 81 | 4 | 1 | 0 | 0 |
| Steps that name no food | 102 | 10 | 68 | 0 | 24 | 13 |

The second and the third list were written by the author of the fixes, who knew the word lists, so they are kinder than a stranger's. The third has steps such as "Discard any that stay closed." and "Melt some and brush it over.", with the food missing in the list. No word rule can find all of these. This is why a person always confirms, and why the review names the family's rules next to the ingredients and the steps. On 103 ordinary recipes the check lets 102 through and shows 1.5 things on average, 5 at most.

## Performance

Measured on an Apple laptop. Hermes numbers come from the `hermes` CLI of the installed React Native (the same VM the Expo app uses), run by the test suite.

| Case | Node 22 | Hermes |
|---|---|---|
| 500 recipes x 60 slots, cold (parsing included, best of 3) | about 30 ms (about 75 ms for the very first call in a process) | not measured |
| 500 recipes x 60 slots, warm parse cache | about 12 ms | not measured |
| 200 recipes x 28 slots, cold | 23 to 33 ms | 117 ms (about 220 ms with two excluded ingredients) |
| 200 recipes x 28 slots, warm parse cache | 4 to 5 ms | 20 ms (about 35 ms with two excluded ingredients) |

`suggestMeals`, 300 recipes of 10 varied lines, 4 staples, 2 excluded allergen groups, in Hermes on the same laptop while it was busy (median of 5 runs, of 10 in the last column):

| Pantry | First time | Parsed lines kept | Results of the food rules kept too |
|---|---|---|---|
| 60 items | 509 ms | 75 ms | 23 ms |
| 150 items | 515 ms | 80 ms | 28 ms |
| 300 items | 522 ms | 85 ms | 36 ms |
| 500 items | 537 ms | 95 ms | 46 ms |

The longest single step was 1 to 4 ms (median of the runs).

Most of the cold time is parsing ingredient lines, and in Hermes (an interpreter, no JIT) the first call costs a few times more than in Node. Pass `options.parseCache` (`createParseCache()`) to keep parsed lines between calls: a reroll then skips parsing and takes well under 50 ms. Coverage against the pantry is cached per ingredient name inside a plan, so recipes that share an ingredient share the pantry lookups. Plan the first time while a loading state is showing, and keep one parse cache for the life of the sheet. The test budgets are 100 ms on Node (cold, median of five runs) and 100 ms on Hermes (warm), both multiplied by `PERF_BUDGET_SCALE` (CI sets 4; see `__tests__/README.md`), with 50 ms as the goal for a warm 200 x 28 plan on Hermes.

## Files

- `planner.ts`: `planMeals`, weights, constraints, selection.
- `eligibility.ts`: the rules that remove a recipe, for the planner and the suggestions, and their cache.
- `recipe-check.ts`: the check of a recipe that a model wrote (below). `recipe-advice.ts` takes storage and safety advice out of its text, and `foods.ts` has the words it reads a recipe with.
- `suggest.ts`: `suggestMeals`, its points and its cache.
- `reasons.ts`: the sentences under a suggestion.
- `steps.ts`: running a calculation in pieces.
- `analyze.ts`: line parsing, pantry index, coverage measures, exclusion scan, tag and perishable lists.
- `shopping.ts`: `buildShoppingList`.
- `rng.ts`: FNV-1a hash and mulberry32.
- `dates.ts`: calendar maths.
- `types.ts`: the public types.

Changing a weight, a word list or the selection rule changes plans. Bump `PLANNER_VERSION` when you do, so callers can tell stored plans apart. Version 2: section headings in an ingredient list (`isSectionHeader`) are set aside in `RecipeCoverage.headings`, so they no longer count as missing ingredients or unparseable lines. The excluded-ingredient scan still reads them, so `excludeIngredients: ['peanut']` removes a recipe whose only mention is a heading such as `For the peanut sauce:`. Version 3: `constraints.dietaryRestrictions` (hard) and `preferredCuisines` with the `cuisine` weight (soft) were added; plans with neither are unchanged apart from the version number and `ScoreBreakdown.cuisine` (0).
