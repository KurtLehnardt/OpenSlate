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

The result is a `MealPlan`: `slots` (one per date and slot, each with `recipeId`, `source`, `reasons`, `score` and `coverage`), `shoppingList`, `warnings`, `seed` and `plannerVersion`. `planMeals` never throws. Bad input gives warnings and empty slots.

## Determinism

The same input and seed give the same plan, on every engine. Nothing reads `Math.random` or the clock. Dates are `YYYY-MM-DD` strings and all calendar maths is timezone free. The order of `recipes` and `pantry` does not change the result: recipes are sorted by id first, and the jitter for a candidate depends only on `(seed, date, slot, recipe id)`, never on how many numbers were drawn before. The tests run the module under `America/Chicago` (shared config); nothing in it depends on the host timezone.

## Hard constraints

A recipe that fails any of these is never picked.

- **Slot fit.** A recipe tagged with meal slots only fits those slots. A recipe with no meal-slot tag fits lunch and dinner. Turn off with `options.enforceSlotFit: false`.
- **includeTags.** The recipe has all of them. **excludeTags.** It has none of them. Tags ignore case and surrounding spaces.
- **excludeIngredients.** No ingredient line contains the excluded name as whole words, compared by match key (so `peanut` excludes `peanut butter` and `salted peanuts`, and `egg` does not exclude `eggplant`). Optional lines count too.
- **excludeRecipeIds.**
- **maxWeekdayPrepMinutes.** Monday to Friday only. A recipe with no prep time is allowed.
- **noRepeatDays** (default 7, 0 turns it off). The same recipe may not appear on dates closer than N days. 7 allows the same weekday next week. Planned slots, `alreadyPlanned` slots and `recentlyEaten` meals all count, on both sides of a date.
- **alreadyPlanned.** These slots keep their recipe (`source: 'locked'`), and count for repeats and variety. Their ingredients stay off the shopping list unless `options.includeAlreadyPlannedInShoppingList` is true.

## Scoring

Dates run in order and slots run breakfast, lunch, dinner, snack. Each slot takes the eligible recipe with the highest score. An exact tie goes to the lower recipe id. The weights are exported as `DEFAULT_WEIGHTS` and can be overridden with `options.weights`.

| Term | Weight | Meaning |
|---|---|---|
| pantry | +3.0 x coverage | covered required lines / required lines, using `pantryCoversIngredient`. A pantry item that has expired by the slot date does not cover. |
| expiring | up to +1.5 | Each covering item that expires d days after the slot date (d from 0 to 5) has urgency 1 - d/6. The bonus is 1.5 x min(1, sum of urgencies / 2). An item earns it once per plan. |
| favorite | +1.0 | `favorite: true`. |
| rating | +0.25 per star above 3 | -0.5 to +0.5. No rating is neutral. |
| recency | up to +0.5 | 0.5 x min(1, days since the nearest use / 14). Never used counts as 14 or more. |
| mainRepeat | -1.5 | Same main ingredient as a meal on the same or an adjacent day. |
| tagRepeat | -1.0 | A shared non-dietary tag with a meal on the same or an adjacent day. |
| jitter | +0 to 0.2 | Seeded. Separates near ties and makes a reroll with a new seed differ. |

The main ingredient is the first required line whose match key is not in `NON_MAIN_INGREDIENTS` (salt, oil, garlic, onion, flour, and so on). Dietary, slot and effort tags (`NON_VARIETY_TAGS`, plus any `includeTags`) never count for variety. Every planned slot returns its `ScoreBreakdown`, so the UI can show why.

The planner is greedy, so it is not optimal over the whole week: a good recipe may be spent early. That is the price of a plan that is explainable and fast.

## Coverage and the shopping list

Each planned or locked slot carries a `RecipeCoverage` computed for its own date:

- `covered`: required lines with the pantry item that covers them and its days to expiry.
- `missing`: required lines the pantry does not cover.
- `unparseable`: lines with no ingredient name (`1 lb and 4 oz`, `!!!`). Blank lines are skipped. A recipe with unparseable lines adds one `unparseable_lines` warning.
- `optional`: lines marked optional. They never count as missing and never reach the shopping list.
- `coverage`: covered / (covered + missing), 0 when there are no required lines.

Pantry quantities are not read: an item is either there or not. Planned meals do not use up pantry stock.

`shoppingList` merges the `missing` lines of the planned slots, grouped by match key and sorted by key. Quantities are scaled by `householdSize / servings` (unscaled when the recipe has no servings), then added with `addMeasure`, which uses `mergeQuantities`: `1 cup flour` and `2 tbsp flour` become `1 1/8 cups flour`, and amounts that cannot be added (`1 cup rice`, `1 package rice`) stay separate measures. Each item lists the recipes that need it. `buildShoppingList` is exported for P5.

## Edge cases

- **No recipes.** Every slot is empty with a `no_recipes` reason, and there is one `no_recipes` warning.
- **Fewer recipes than slots, or the repeat window blocks everything.** Decision: repeat, with a warning, rather than leave a gap. The planner picks the eligible recipe whose nearest use is farthest away, adds a `repeat_fallback` reason to the slot and a `repeat_relaxed` warning. Only the repeat window is relaxed, never a tag, ingredient, prep or slot rule. A `fewer_recipes_than_slots` warning says it up front. Set `options.allowRepeatFallback: false` to leave those slots empty instead.
- **Constraints nobody can satisfy.** The slot is empty, its reason counts what removed each recipe ("3 with an excluded tag, 2 not for snack"), and one `slots_empty` warning is added.
- **Bad input** (invalid dates, no valid slots, bad household size, duplicate ids, unknown locked recipe, a range over 366 days): warnings, and a partial or empty plan. An `internal_error` warning is a last-resort guard and the tests assert it never appears.

## Performance

500 recipes x 60 slots (20 days x 3 slots, 60 pantry items, 5 to 11 lines per recipe) plans in about 35 ms on Node 22 (best of 3, parsing included) and about 75 ms on the very first cold call. Most of that is parsing ingredient lines. Pass `options.parseCache` (`createParseCache()`) to keep parsed lines between calls: a reroll then takes about 22 ms. Hermes is roughly 5 times slower than Node, so expect 100 to 200 ms for a warm plan and more for the first one; run it in the sheet's loading state, not during a gesture. The test budget is 100 ms on Node.

## Files

- `planner.ts`: `planMeals`, weights, constraints, selection.
- `analyze.ts`: line parsing, pantry index, coverage measures.
- `shopping.ts`: `buildShoppingList`.
- `rng.ts`: FNV-1a hash and mulberry32.
- `dates.ts`: calendar maths.
- `types.ts`: the public types.

Changing a weight, a word list or the selection rule changes plans. Bump `PLANNER_VERSION` when you do, so callers can tell stored plans apart.
