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

P5 (grocery list) and P6 (apply plan) must treat `shoppingList` that way, and must not assume stock is tracked. Several entries with the same name (two cartons of eggs with different expiry dates) are fine: cartons that have not expired are used soonest-expiring first, and a carton already counted for an earlier meal's expiry bonus is passed over for the next one.

## Determinism

The same input and seed give the same plan, on every engine. Nothing reads `Math.random` or the clock. Dates are `YYYY-MM-DD` strings and all calendar maths uses `Date.UTC`, so the plan does not depend on the host timezone. (The shared vitest config pins `America/Chicago`; the tests also set `process.env.TZ` to seven other zones around daylight-saving changes and compare the plans.) The order of `recipes` and `pantry` does not change the result: recipes are sorted by id first, ties go to the lower title and then the lower id, and every random number depends only on `(seed, date, slot, recipe id)`, never on how many numbers were drawn before. The test suite also runs the planner in the real Hermes VM that ships with React Native and requires the identical JSON.

Seeds: a safe integer is used as is (modulo 2^32). Any other seed, including 0.25 or 0.75, is hashed from its text with FNV-1a, so fractional seeds do not collapse to 0.

Duplicate recipe ids are rejected with a `duplicate_recipe_id` warning. One copy is kept: the one with the smallest JSON text, so which one never depends on input order.

## Hard constraints

A recipe that fails any of these is never picked.

- **Slot fit.** A recipe tagged with meal slots (`breakfast`, `lunch`, `dinner`, `snack`) fits only those slots. Without a meal-slot tag, a recipe tagged only `dessert`, `side` or `drink` (also plural, `side dish`, `beverage`; see `NON_MEAL_TAGS`) fits no slot at all, so a dessert is never planned as dinner. Any other recipe fits lunch and dinner. Turn all of this off with `options.enforceSlotFit: false`.
- **Tags.** Case, spaces, hyphens and underscores fold to one hyphen (`Gluten free`, `gluten_free` and `Gluten-Free` are one tag). `includeTags`: the recipe has all of them. `excludeTags`: it has none. Tags imply others (`TAG_IMPLICATIONS`): vegan implies vegetarian and dairy-free, for include and exclude alike. Nothing else is implied, and it does not run backwards.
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

- `ALLERGEN_ALIASES`: `peanut` also means groundnut and arachis; `sesame` means tahini; `dairy` means milk, butter, cream, cheese, yogurt, ghee and whey (plus buttermilk, parmesan, mozzarella, cheddar, feta and ricotta, which a word match would otherwise miss); `gluten` means wheat, flour, barley, rye, bread, pasta and soy sauce (plus spaghetti, noodle, couscous, breadcrumb, tortilla and macaroni); `egg` means mayonnaise; `shellfish` means shrimp, prawn, crab, lobster and scallop (plus clam, mussel, oyster and crawfish). The expansion goes one way: excluding `tahini` does not exclude `sesame`. Note that `gluten` lists flour and soy sauce, so it also removes rice flour and gluten-free soy sauce.
- `EXCLUSION_SYNONYMS`: `coriander` and `cilantro` mean each other (the ingredient module keeps the spice and the herb apart).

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
| jitter | +0 to 0.2 | Seeded. Separates near ties. |

The main ingredient is the first required line whose match key is not in `NON_MAIN_INGREDIENTS` (salt, oil, garlic, onion, flour, and so on). Dietary, slot and effort tags (`NON_VARIETY_TAGS`, plus any `includeTags`) never count for variety. Every planned slot returns its `ScoreBreakdown` and reasons (pantry coverage, expiring items by name once each, shared perishables, favourites, variety, and a `seeded_pick` reason when the pick was not the best score).

The planner is greedy, so it is not optimal over the whole week: a good recipe may be spent early. That is the price of a plan that is explainable and fast.

## Coverage and the shopping list

Each planned or locked slot carries a `RecipeCoverage` computed for its own date:

- `covered`: required lines with the pantry item that covers them and its days to expiry.
- `missing`: required lines the pantry does not cover.
- `unparseable`: lines with no ingredient name (`1 lb and 4 oz`, `!!!`). Blank lines are skipped. A recipe with unparseable lines adds one `unparseable_lines` warning.
- `optional`: lines marked optional. They never count as missing and never reach the shopping list.
- `coverage`: covered / (covered + missing), 0 when there are no required lines.

`shoppingList` merges the `missing` lines of the planned slots, grouped by match key and sorted by key. Each item is named by its match key (`egg`, `diced tomato`), not by the first raw line that mentioned it. For each line the amount is the top of a range (`2-3 cloves` buys 3), scaled by `householdSize / servings` (unscaled when the recipe has no servings), then added with `addMeasure`, which uses `mergeQuantities`: `1 cup flour` and `2 tbsp flour` become `1 1/8 cups flour`, and amounts that cannot be added (`1 cup rice`, `1 package rice`) stay as separate measures. After merging, bare counts and containers (eggs, cans, cloves, bunches) are rounded up to whole units, while measured amounts (cups, grams) keep their fraction. Each item lists the recipes that need it. `buildShoppingList` is exported for P5.

## Edge cases

- **No recipes.** Every slot is empty with a `no_recipes` reason, and there is one `no_recipes` warning.
- **Fewer recipes than slots, or the repeat window blocks everything.** Decision: repeat, with a warning, rather than leave a gap. The planner picks the eligible recipe whose nearest use is farthest away (no draw), adds a `repeat_fallback` reason to the slot and a `repeat_relaxed` warning. Only the repeat window is relaxed, never a tag, ingredient, prep or slot rule. A `fewer_recipes_than_slots` warning says it up front. Set `options.allowRepeatFallback: false` to leave those slots empty instead.
- **Constraints nobody can satisfy.** The slot is empty, its reason counts what removed each recipe ("3 with an excluded tag, 2 not for snack"), and one `slots_empty` warning is added.
- **Bad input** (invalid dates, no valid slots, bad household size or weights, duplicate ids, unknown locked recipe, a range over 366 days): warnings, and a partial or empty plan. An `internal_error` warning is a last-resort guard and the tests assert it never appears.

## Performance

Measured on an Apple laptop. Hermes numbers come from the `hermes` CLI of the installed React Native (the same VM the Expo app uses), run by the test suite.

| Case | Node 22 | Hermes |
|---|---|---|
| 500 recipes x 60 slots, cold (parsing included, best of 3) | about 30 ms (about 75 ms for the very first call in a process) | not measured |
| 500 recipes x 60 slots, warm parse cache | about 12 ms | not measured |
| 200 recipes x 28 slots, cold | 23 to 33 ms | 117 ms (173 ms with two excluded ingredients) |
| 200 recipes x 28 slots, warm parse cache | 4 to 5 ms | 20 ms (32 ms with two excluded ingredients) |

Most of the cold time is parsing ingredient lines, and in Hermes (an interpreter, no JIT) the first call costs a few times more than in Node. Pass `options.parseCache` (`createParseCache()`) to keep parsed lines between calls: a reroll then skips parsing and takes well under 50 ms. Coverage against the pantry is cached per ingredient name inside a plan, so recipes that share an ingredient share the pantry lookups. Plan the first time while a loading state is showing, and keep one parse cache for the life of the sheet. The test budgets are 100 ms on Node (cold) and 100 ms on Hermes (warm), with 50 ms as the goal for a warm 200 x 28 plan on Hermes.

## Files

- `planner.ts`: `planMeals`, weights, constraints, selection.
- `analyze.ts`: line parsing, pantry index, coverage measures, exclusion scan, tag and perishable lists.
- `shopping.ts`: `buildShoppingList`.
- `rng.ts`: FNV-1a hash and mulberry32.
- `dates.ts`: calendar maths.
- `types.ts`: the public types.

Changing a weight, a word list or the selection rule changes plans. Bump `PLANNER_VERSION` when you do, so callers can tell stored plans apart.
