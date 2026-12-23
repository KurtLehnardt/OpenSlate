# Meal planner depth: several dishes, repeating meals, meal categories, meals for some members

Status: design for review, revision 2 (after the round-1 review of #304 and the owner's answers, recorded in section 13). Refs #252. Part of #191 (Skylight parity). Related: #244 and `docs/specs/household-sync.md` (household sync), #279 (sync phase 3), #281 (sync phase 5). No code changes in this document; the build plan in section 12 is split into small pull requests that each merge on their own.

## 1. Problem

The meal planner holds exactly one meal per day and category, and nothing else about a meal can vary. Families plan a main with sides ("tacos, rice, beans"), repeat meals ("taco night every Tuesday", "oatmeal every morning"), plan a meal for some people only ("the kids eat early on Wednesdays") and call their meals something other than breakfast, lunch, dinner and snack. Issue #252 asks for all four.

Today the schema forbids the first, the app has no concept of the second or third, and the four category names are hard-coded in several places.

## 2. How Skylight does it

Source: [Using the Meal Planner](https://skylight.zendesk.com/hc/en-us/articles/44739809442587-Using-the-Meal-Planner) (cited by #252, read on 2026-12-22).

- Up to four meal categories, Breakfast, Lunch, Dinner and Snack by default. Each can be renamed and given a colour with a pencil icon, and shown or hidden from the Filter menu.
- "Meals can contain multiple menu items." An item can come from the recipe box or be a new entry.
- An item can repeat: the person chooses how often and when the repeat stops.
- A meal made from a recipe can be assigned to one or more profiles "to assign this meal to only those Profiles".
- Meals show on the calendar in the Schedule view, and a planned recipe's ingredients can be added to the grocery list.

The article does not say whether categories can be reordered, which repeat frequencies exist, or how editing one repeat differs from editing all of them.

## 3. Scope and non-goals

In scope:

- Several dishes per meal, in an order the family chooses, each a typed name or a recipe.
- Repeating meals: every day, or every 1 to 4 weeks on chosen weekdays, with an optional end date, and "this day only" or "this and future days" when one is changed. Repeats show on the calendar (phase 7).
- Rename, hide and colour each of the four meal categories, with a palette of four category colours in the theme tokens (section 10.7).
- Meals for some members only, with a member filter on the planner (optional; late in the build plan, but its column ships with the schema so it never needs a second sync shape change).
- Diet warnings (#173) for every linked dish and every repeat, not only the first dish.
- A way to edit, rename and remove a planned meal from the grid. Today there is none: tapping a typed meal does nothing, tapping a recipe meal opens the recipe, and `useRemoveMeal` (`apps/mobile/hooks/mutations/useMealMutations.ts`) is not called from anywhere.
- Schema v11, backup format 11 and sync shape 2.

Non-goals:

- More than four categories, and reordering categories. Four fixed keys keep the schema and the sync shape as they are (section 5.2).
- Plan my week proposing sides. The planner (`packages/shared/src/meal-planner`) keeps proposing one recipe per slot.
- Monthly or yearly repeats. The repeat is stored as an `RRULE:` line, so they can come later by relaxing a validator, with no migration (section 5.3).
- A per-dish merge of concurrent edits. Last write wins on a meal's dishes, for good (section 7.6).
- Per-dish members and per-member quantities on the shopping list.
- The web app (section 11).

## 4. What the code assumes today

| Place | Assumption |
| --- | --- |
| `apps/mobile/lib/db/migrations.ts`, v1 | `meals` has `UNIQUE (household_id, date, meal_type)` and `CHECK (meal_type IN ('breakfast', 'lunch', 'dinner', 'snack'))`. |
| `apps/mobile/lib/db/migrations.ts`, v2 | `events.meal_id REFERENCES meals(id) ON DELETE CASCADE`, the partial unique index `events_meal`, and CHECK `events_meal_single`: a meal has at most one linked event and that event never recurs. |
| `apps/mobile/lib/db/repos/meals.ts` | `upsertSlot` writes with `ON CONFLICT (household_id, date, meal_type)`, so planning a slot again replaces its meal. |
| `apps/mobile/lib/db/repos/events.ts` | `upsertForMeal` inserts the linked event when there is none, and otherwise updates only its title, so times the person edited survive a replan. |
| `apps/mobile/lib/meal-plan/apply.ts`, `hooks/mutations/useMealMutations.ts` | Only Plan my week's apply creates meal events, and only when its "Add to calendar" option is on (from `meal_plan.add_to_calendar`, `lib/meal-plan/review.ts`). A meal planned by hand with the picker (`usePlanMeal`) gets no event. Apply leaves the event of an unchanged meal alone, so a title edited on the calendar survives. |
| `apps/mobile/lib/meal-event-time.ts` | `MEAL_SLOTS`, `DEFAULT_MEAL_TIMES`, `mealEventTitle` (a blank title becomes the capitalised slot key). |
| `apps/mobile/app/(tabs)/meals/index.tsx`, `components/meals/MealCell.tsx` | `MEAL_TYPES` hard-coded, headers made by capitalising the key, `getMeal(date, type)` finds one meal per cell. |
| `apps/mobile/lib/meal-plan/diet-check.ts`, `app/(tabs)/meals/index.tsx`, `components/meals/MealCell.tsx` | Diet warnings (#173): `recipeDietProblem` checks a recipe against the household's restrictions. The grid computes problems keyed by meal id from the first dish's recipe only, the cell shows a badge and puts "Warning: <problem>" in its accessibility label, and the picker asks "Check this recipe" before planning a recipe with a problem. |
| `apps/mobile/hooks/useMealPlanReview.ts`, `lib/meal-plan/review.ts` | Plan my week keys existing meals by slot with one recipe each. `fixedMeals` passes each existing slot's recipe as `alreadyPlanned`, and `pastMeals` passes meals before the range as `recentlyEaten`, which the planner's no-repeat window counts. |
| `apps/mobile/lib/meal-plan/apply.ts` | Writes with `upsertSlot`; with "include existing meals" (`includeLocked`) it buys only each locked slot's `recipeId`. |
| `apps/mobile/lib/meal-plan/week-groceries.ts`, `components/meals/AddWeekToListSheet.tsx` | The week's groceries come from each meal's `recipe_id`. |
| `apps/mobile/lib/meal-plan/settings.ts` | `households.settings.meal_plan` holds `meal_times` and `slots` keyed by the four meal types; an empty or invalid `slots` falls back to `['dinner']`. |
| `apps/mobile/lib/sync/merge.ts` | `NATURAL_KEYS` has `meals (household_id, date, meal_type)` (fold `created_last`) and `events (meal_id)`; `CASCADE_CHILDREN.meals` is `events, event_members`. |

The pantry is not tied to meals: the in-stock check and "Add missing to list" work per recipe (`lib/meal-plan/recipe-stock.ts`, `app/recipe/[id].tsx`), and the pantry repository never reads `meals`.

## 5. Data model

The schema change has one hard constraint that decides most of the choices below: household sync (phases 1 and 2 merged, phase 3 not yet shipped) treats every change to a synced table as a new sync shape, a natural key as a fold the engine must know, and every migration of a synced table as a row-local function (`migrations.ts` header, household-sync 8.5 and 8.7). The recommended model changes the sync engine's rules not at all: no new natural key, no new cascade child of a natural-key table, no table rebuild.

### 5.1 Several dishes per meal

| | A. One row per dish (rebuild `meals`, add `position`, key `(household_id, date, meal_type, position)`), as #252 suggests | B. A `meal_items` child table | C. The first dish stays in `meals.title` and `meals.recipe_id`; the others go in a JSON column `meals.extra_dishes` of dish objects with ids (recommended) |
| --- | --- | --- | --- |
| Migration | Table rebuild with `fkOff` (the UNIQUE is an inline constraint). It would be the first shipped step to use `fkOff`, and `events.meal_id` references the table. | `CREATE TABLE` only. | `ADD COLUMN` only (constant default or NULL). |
| Existing meals | Each row becomes position 0. Lossless. | Unchanged, or back-filled as the first item (ids derived from the meal id). | Unchanged. Lossless by construction. |
| Two devices add a dish to the same meal at once | Both take position 1: a natural-key collision, and the fold deletes one dish on every device. | Two rows, both kept. | Last write wins on the meal row: one version of the dish list is kept (section 7.6). |
| Reordering dishes | Swapping positions is a key swap, the hardest case of the sync push (household-sync 8.1, #292). | Several row updates. | One row update; dish ids stay stable keys. |
| The slot | No row stands for the slot, so the linked event, members and repeats have nothing to hang on. | `meals` stays the slot. | `meals` stays the slot. |
| Sync engine | Natural key changes; new swap and fold cases. | New cascade child of a natural-key table (`CASCADE_CHILDREN`, push ordering of its deletions, the losing meal's items in a fold). | None. |
| Recipe link of a later dish | Foreign key. | Foreign key. | Not a foreign key: the recipes repository clears it on delete, and readers treat an unknown id as no link (5.6). |
| An app build from before v11 | Sees one dish per row, and its `upsertSlot` conflict target no longer exists. | Sees the first dish only. | Sees the first dish only. |

Recommendation: C. A meal's dishes are a short list that is always read and written with the meal, which is the reason `ics_subscriptions.member_ids` is a JSON column rather than a join table (`migrations.ts`, v8). C keeps the slot row, its natural key, its linked event and its fold exactly as they are, needs no rebuild, and makes a reorder atomic.

Its cost is permanent, and the owner accepted it (section 13): when two people edit the same meal's dishes within one sync interval, one version of the whole list is kept (household-sync 8.3, rule 4). No later fold can fix that: a fold resolves two rows on one natural key, while this is one row edited twice, and the change log keeps no earlier version to merge against. Each dish is still an object with an id generated by the repository (`{ "id", "title", "recipe_id" }`, section 5.5), so reordering has stable keys and a per-dish merge would stay possible if it were ever designed. It would need more than ids (removed dishes would need tombstones, a later shape change), so this plan does not count on it.

### 5.2 Meal categories

| | Settings JSON on the household (recommended) | A `meal_categories` synced table |
| --- | --- | --- |
| Stable ids | The four `meal_type` keys. Renaming never touches a meal row. | New ids; `meals.meal_type` becomes a foreign key. |
| Migration | None. `households.settings` is already backed up and synced. | Rebuild of `meals` (the CHECK and the natural key change), a mapping of every row, a new natural key, a shape change. |
| More than four | Not possible, which matches Skylight's limit. | Possible. |

Recommendation: settings JSON, as #252 suggests. `households.settings.meal_plan.categories` holds an optional entry per key:

```json
{ "meal_plan": { "categories": { "snack": { "name": "Dessert", "color": "raspberry" }, "breakfast": { "hidden": true } } } }
```

A missing entry, name, colour or flag means the default name ("Breakfast", "Lunch", "Dinner", "Snack"), the default colour (section 10.7) and shown. Reading is lenient and writing is strict, as for every other `meal_plan` key (`lib/meal-plan/settings.ts`): a name is trimmed, 1 to 24 characters, unique among the four (ignoring case); a colour is one of the four swatch keys, never a hex value (several categories may share one); at least one category stays shown. The order stays breakfast, lunch, dinner, snack. Older builds ignore the key, and `households.patchSettings` merges with `json_patch`, so an older build saving its meal settings keeps it.

### 5.3 Repeating meals

| | A. The events model: an `RRULE` on a meals row, overrides as rows with a parent and an original date | B. Materialise each occurrence as a real meals row ahead of time | C. A `meal_series` table; occurrences are computed, never stored; a skip list for exceptions (recommended) |
| --- | --- | --- | --- |
| Where the series lives | On a meals row, which holds its first slot through the natural key, so an override of the first day cannot exist. | A template row plus generated rows. | Its own row, which holds no slot. |
| Linked calendar event | Would have to recur, which `events_meal_single` forbids; dropping that CHECK means rebuilding `events`, and the sync push relies on it (household-sync 8.1). | One ordinary event per occurrence. | None stored; a read-only calendar source shows the occurrences (section 8, phase 7). |
| Sync | Override moves and series splits, the source of most sync fixes so far (#286, #288, #289). | Two devices generating the same occurrences: needs derived ids, and a device that generates a day another deleted brings it back unless every device prunes against the exceptions. Generated rows also fold against a meal the family planned in that slot, and `created_last` can delete the family's meal. | Plain rows. No natural key, no generated rows; a split writes one row (below). |
| Readers | Every reader expands. | No reader changes. | The grid, the shopping list, Plan my week and the calendar source expand, through one pure function. |

Recommendation: C. What C does not take from events is the override model: an exception is a skipped date, and a changed day is an ordinary meal in that slot.

**The rule.** Stored as an `RRULE:` line, the format tasks and events already use, and built only through `buildCustomRule` (`lib/event-repeat.ts`). Accepted in v11:

- `RRULE:FREQ=DAILY` (interval 1, no `BYDAY`);
- `RRULE:FREQ=WEEKLY;INTERVAL=n;BYDAY=<days>;WKST=SU` with `n` from 1 to 4, `BYDAY` required (it always holds the start date's weekday, below), and `WKST=SU` required when `n` is above 1. `buildCustomRule` writes exactly this: it adds `WKST=SU` whenever weekdays are chosen and the interval is above 1, because the app's weeks start on Sunday and rrule's default is Monday, and the two disagree about which days share a week. `INTERVAL=1` is left out, as `buildCustomRule` leaves it out. The validator reads the parts as a set, so their order does not matter.

No `COUNT` and no `UNTIL`: the end is the `end_date` column, as for tasks (v9). The subset is enforced by the repository and the row validator, not by a CHECK, so a later build can accept more (a monthly repeat) without a migration; an older build then holds such a series in quarantine (household-sync 8.6), which is the designed behaviour. Expansion reuses the date-key expansion of `lib/task-schedule.ts` (`scheduleDays`: anchor day, rule and end date expanded with `rrule` in floating UTC through `lib/recurrence.ts`, so a daylight saving change can never move a day), which becomes a shared helper for tasks and meal series.

**Every series starts on an occurrence.** As for events (`repeatProblem` in `lib/event-repeat.ts`: "the start date has to fall on one of the chosen weekdays"), the editor shows the start date's weekday selected and does not let it be cleared, and the repository refuses a weekly rule whose `BYDAY` lacks the start date's weekday. So `start_date` is always the first occurrence, and a stop or a split can never leave a series whose days all lie before its start.

**A slot shows its meal and every repeat that falls on it.** The day's meals row (if any) is listed first, then each series that occurs that day in that category and has not skipped it, oldest series first (`created_at`, then `id`). There is no shadowing rule. So a one-dish series ("salad every day") adds to whatever else is planned, which also covers Skylight's repeating menu items, and a whole-meal series ("taco night: tacos, rice, beans") fills the slot on its own.

**Lineage: a split writes one row.** A repeat that the family edits "from this day on" becomes a lineage of series rows. `meal_series.split_from` names the lineage's root: it is NULL on a series that was never split off anything (that series is its own root), and it holds the root's id on every series split off the root or off any later member, however deep. It is a soft reference: no foreign key. The lineage of root R is every live series whose id is R or whose `split_from` is R, whether or not R itself is still live, ordered by `start_date`, then `id`. Each member's effective end is the earlier of:

- its own `end_date`;
- the day before the `start_date` of the next member of its lineage.

This is a pure function of the rows, the same on every device, and at most one member of a lineage covers any day. "This and future days" therefore inserts one row and does not write the series it splits: there is no pair of rows that must change together, so no concurrent edit of the old series can undo the split or show two menus of one repeat on one day. Because every member names the root, splits made on different devices fall into one order wherever they were made: a split of a successor on one device and a split of the original on another, made offline at the same time, end each other at their start days instead of both running on.

**A lineage member is never deleted.** Its `start_date` is what ends the member before it, so deleting it would bring the earlier menu back from that day on. Where a stop would otherwise delete a member, it empties it instead: `end_date = start_date`, and `start_date` added to `skip_dates`, so it has no occurrence left but still ends the member before it. One row, which converges like any row. A series alone in its lineage (no other live member with its root) has nothing to end, and is deleted when it is stopped on its first day.

**Derived ids.** Two devices doing the same thing produce the same row, which then resolves as one row (household-sync 8.3) instead of two:

- a member split off on day D in the lineage of root R gets `uuidv5("split|" + R + "|" + D)`, whichever member was split, so two splits on the same day anywhere in one lineage are one row;
- the series made from meal M ("make this meal repeat") gets `uuidv5("repeat|" + M.id)`; it is a root.

Both are written with `INSERT ... ON CONFLICT (id) DO UPDATE` (every column), so a derived id that already exists here (an emptied member, or a version that arrived by sync) is rewritten, never a primary-key failure.

`uuidv5` is RFC 4122 version 5, pinned to the byte so that two builds can never derive different ids: SHA-1 (`sha1` from `@noble/hashes/legacy`; `@noble/hashes` 1.8 is already a dependency, no new package) of the 16 bytes of the namespace followed by the UTF-8 bytes of the name; the first 16 bytes of the digest, with the high nibble of byte 6 set to `5` and the two high bits of byte 8 set to `10`; written as lowercase hex in 8-4-4-4-12 groups. The OpenSlate namespace is `3b5b670f-c470-4398-8ff3-d9ff6549c6da`, fixed here and never changed. Known answers for the phase 2 test:

| Namespace | Name | `uuidv5` |
| --- | --- | --- |
| RFC 4122 DNS, `6ba7b810-9dad-11d1-80b4-00c04fd430c8` | `www.example.com` | `2ed6657d-e927-568b-95e1-2665a8aea6a2` |
| OpenSlate | `split|00000000-0000-4000-8000-000000000001|2027-01-05` | `49f833b0-22d0-5b3b-8212-0112e8ce3f5a` |
| OpenSlate | `repeat|00000000-0000-4000-8000-000000000002` | `c9c67124-0353-5359-9798-10bb2012b926` |

A version 5 id can never equal a `generateId()` id (version 4), and the validator does not require version 4. Every other new id is `generateId()`.

Changing a repeat on day D, where X is the lineage member that covers D and R is its root:

- **This day only.** Refused, before anything is written, when the day's meal plus the edited dishes would exceed 8 dishes ("Tuesday's dinner already has 7 dishes. Remove one first."). Otherwise D is added to X's `skip_dates` and the edited dishes are written into D's meals row: created when the slot has none (with the series' members, and `first_dish_id` = `COALESCE(X.first_dish_id, X.id)`), appended as extra dishes when it has one (the existing meal keeps its own members, and an appended dish whose id the meal already uses gets a new id). If D's occurrence was on the calendar (section 8), the new or changed meals row gets its linked event, so the day does not drop off the calendar.
- **This and future days.** If D is X's `start_date`, X is updated in place. Otherwise the member `uuidv5("split|" + R + "|" + D)` is written with `split_from` = R, `start_date` = D, the edited content, the rule (with D's weekday kept in `BYDAY`), X's `end_date`, and X's skip dates from D on. X is not written.
- **Skip this day** adds D to X's `skip_dates`.
- **Stop repeating from this day.** If X starts before D, X's `end_date` becomes D minus one day. Every lineage member that starts on or after D (X itself when D is its start) is emptied, or deleted when it is alone in its lineage. Nothing that ended X before is removed, so the stop holds even if X's own new end is lost to a concurrent edit (7.6).
- **Make a meal repeat.** The meal M stays as it is, with its dishes, members and linked event: it is that day's meal. Let R be `uuidv5("repeat|" + M.id)`.
  - When R exists and its lineage still has an occurrence after M's date, M has a repeat already: M's sheet shows "Repeats every Tuesday" and editing it edits that lineage, as for an occurrence (10.2).
  - Otherwise R is written (`ON CONFLICT (id) DO UPDATE`) starting on M's date, with M's content and members, `first_dish_id` = `COALESCE(M.first_dish_id, M.id)` (so M's first dish keeps its id in the series), M's weekday forced into `BYDAY`, `skip_dates` = M's date only (so the first day is not shown twice), and `end_date` NULL. The other members of R's lineage (left from an earlier repeat of M that was stopped) are deleted in the same transaction, so they cannot cut the new repeat short.
  - Rewriting R over an earlier lineage skips, besides M's date, every later day of the new rule that the old lineage still skips (on R or on a member it deletes; not an emptied member's own first day) or that has a meal in M's slot, capped at the limit keeping the newest: a day the family changed (a "this day only" meal, a Plan my week replace) never shows two menus, even when a stop dropped its skip (#329 review). Only meals for everyone or for one of the repeat's members count, and a first write skips M's date only. A plain skip with no meal that a stop dropped is lost, so that day shows again in the new repeat; the family can skip it again.
  Later days come from the series.
- **Skipped days at the cap.** When X already holds the maximum number of skipped days (5.6), a skip or a "this day only" on D first writes a member starting on D with X's content (a split with nothing changed), which carries only the skips from D on, and then skips D on that member. A daily repeat with a weekly one-day change reaches the cap only after years, and is never refused.

### 5.4 Meals for some members

| | A `meal_members` join table, as `event_members` and `task_members` (v4) | A JSON column `member_ids` (recommended) |
| --- | --- | --- |
| Sync | A new natural key `(meal_id, member_id)` with a fold, and a new cascade child of `meals`. | None. |
| Concurrent edits | Separate rows. | Last write wins on the meal row. |
| Removed member | Cascade deletes the join row. | The id stays; readers ignore members who are not active, as for `ics_subscriptions.member_ids`. |
| Filter | SQL. | In JavaScript, over at most a week of meals. |

Recommendation: `member_ids` on `meals` and on `meal_series`. Empty means the whole family, and so does a list in which no member is active.

### 5.5 The recommended model

- `meals` stays the slot: one row per household, date and category, natural key unchanged. `title` and `recipe_id` are the first dish. New:
  - `extra_dishes`: JSON array of dish objects `{ "id": string, "title": string, "recipe_id": string or null }`, the dishes after the first, in order;
  - `first_dish_id`: the first dish's id, NULL meaning the row's own `id` (every existing row, with no rewrite). When a dish moves to the front its id moves into this column, and the old first dish takes its id into `extra_dishes`, so every dish keeps one id through any reorder;
  - `member_ids`: JSON array of member ids.
- `meal_series`, a new synced table: one row per repeating meal, with the same content columns as `meals` (`meal_type`, `title`, `recipe_id`, `first_dish_id`, `extra_dishes`, `member_ids`) plus `recurrence`, `start_date`, `end_date`, `skip_dates` and `split_from`.
- Categories (names, colours, hidden flags) in `households.settings.meal_plan.categories`; the four `meal_type` keys are the stable ids.

Dish ids are generated by the repository (`generateId()`) when a dish is added. Copying dishes between a meal and a series ("this day only", "make this meal repeat") keeps their ids, the first dish's id included (`COALESCE(first_dish_id, id)` of the source row), and an id that would repeat one the target already has is replaced by a new one: dish ids only need to be unique within a meal.

### 5.6 Rules and limits

- At most 8 dishes per meal or series (`extra_dishes` at most 7). The repository enforces every limit on every write and refuses with a message; the row validator enforces the limits below on every row from a backup or another device. There is no legacy data in the new columns to protect, so the limits are strict from the start:
  - a dish title: trimmed, 1 to 200 characters, no control characters;
  - a dish id, `first_dish_id`, a `recipe_id` inside a dish, a member id and `split_from`: strings of 1 to 100 characters;
  - dish ids unique within the meal, checked against the first dish's id as `COALESCE(first_dish_id, id)` (so a row with a NULL `first_dish_id` and an extra dish whose id is the row's id is refused);
  - `member_ids` at most 100 entries; `skip_dates` at most 400 entries (a lineage never hits this limit, 5.3).
  The validator does not start checking the length of `meals.title`, so no existing backup is refused.
- **Legacy first-dish titles.** `meals.title` has never been checked, so a meal from before v11 can have a blank title, one longer than 200 characters, or one with line breaks, tabs or other control characters (pasted text). Whenever the phase 2 repository moves a first dish's title into `extra_dishes` (a reorder, for one), it normalises the title first. It turns tabs and line breaks (`\t`, `\n`, `\r`, U+0085) into a space, removes every other control character, collapses runs of spaces into one, trims it, replaces a blank result with the fallback name (the category's display name, as for a blank event title, section 8) and cuts it to 200 characters. Lengths count UTF-16 code units, as the validator counts them (an emoji counts 2), and a cut never splits a surrogate pair. Otherwise one reorder of an old meal would write a row the validator refuses. Every later backup would then be refused before it is made (`assertRestorable`), and other devices would hold the row in quarantine.
- Removing the first dish promotes the second into `title`, `recipe_id` and `first_dish_id`. Removing the last dish removes the meal.
- `skip_dates`: sorted, unique `YYYY-MM-DD` keys. The repository drops keys outside `[start_date, end_date]` when it writes.
- Recipe links: `meals.recipe_id` and `meal_series.recipe_id` are foreign keys with `ON DELETE SET NULL`. A link inside `extra_dishes` is not a foreign key, so `recipes.remove` clears matching ids in `meals.extra_dishes` and `meal_series.extra_dishes` in the same transaction (the writes are logged like any edit, so other devices receive them). Every reader treats an id that names no recipe as a dish without a link: a row from sync, a backup or an older build can still carry one.
- Hidden categories hide, never delete: their meals and series stay in the database and come back when the category is shown again (section 10.4).
- Days are household calendar days (`YYYY-MM-DD`, as `meals.date`); no time zone arithmetic is involved in expanding a series.

## 6. Migration v11 and backup format 11

### 6.1 The step

```sql
ALTER TABLE meals ADD COLUMN extra_dishes TEXT NOT NULL DEFAULT '[]'
  CONSTRAINT meals_extra_dishes CHECK (CASE WHEN json_valid(extra_dishes) THEN json_type(extra_dishes) = 'array' ELSE 0 END);
ALTER TABLE meals ADD COLUMN first_dish_id TEXT;
ALTER TABLE meals ADD COLUMN member_ids TEXT NOT NULL DEFAULT '[]'
  CONSTRAINT meals_member_ids CHECK (CASE WHEN json_valid(member_ids) THEN json_type(member_ids) = 'array' ELSE 0 END);

CREATE TABLE meal_series (
  id TEXT PRIMARY KEY,
  household_id TEXT NOT NULL REFERENCES households(id) ON DELETE CASCADE,
  meal_type TEXT NOT NULL CHECK (meal_type IN ('breakfast', 'lunch', 'dinner', 'snack')),
  title TEXT NOT NULL,
  recipe_id TEXT REFERENCES recipes(id) ON DELETE SET NULL,
  first_dish_id TEXT,
  extra_dishes TEXT NOT NULL DEFAULT '[]' CHECK (CASE WHEN json_valid(extra_dishes) THEN json_type(extra_dishes) = 'array' ELSE 0 END),
  member_ids TEXT NOT NULL DEFAULT '[]' CHECK (CASE WHEN json_valid(member_ids) THEN json_type(member_ids) = 'array' ELSE 0 END),
  recurrence TEXT NOT NULL CHECK (substr(recurrence, 1, 6) = 'RRULE:' AND length(recurrence) <= 200),
  start_date TEXT NOT NULL CHECK (start_date GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'),
  end_date TEXT CHECK (end_date IS NULL OR (end_date GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]' AND end_date >= start_date)),
  skip_dates TEXT NOT NULL DEFAULT '[]' CHECK (CASE WHEN json_valid(skip_dates) THEN json_type(skip_dates) = 'array' ELSE 0 END),
  -- Lineage (section 5.3): the root of the lineage this series was split into, NULL on a root. A soft reference, not a foreign key.
  split_from TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX meal_series_household ON meal_series (household_id, meal_type, start_date);
CREATE INDEX meal_series_recipe ON meal_series (recipe_id) WHERE recipe_id IS NOT NULL;
CREATE INDEX meal_series_split ON meal_series (split_from) WHERE split_from IS NOT NULL;
```

The step's `run` calls `installSyncTriggers(t, 'meals')` (the no-op guard must cover the new columns) and `installSyncTriggers(t, 'meal_series')`. `meal_series` is appended to `SYNCED_TABLES` (its parents, `households` and `recipes`, come earlier, and appending keeps every other table's position, as v4, v5 and v8 did), so it is in backups, the change log and the synced set without further code. `rows.ts` gets the columns, with `json: { extra_dishes: [], member_ids: [], skip_dates: [] }`. Written with the `migrations.ts` helpers (`jsonOf`, `DATE_GLOB`, `timestamps`), as earlier steps are. Name: `meal_planner_depth`.

`split_from` is deliberately not a foreign key: a self-reference with `ON DELETE SET NULL` would add a held-back and orphan case to the sync push for a column only the reader uses, and the lineage rule must keep working when the root itself is gone (5.3), which a foreign key that rewrites the members on delete would break. The three indexes are plain, so none is a natural key.

CHECKs stay at the JSON type and the date shape on purpose. A CHECK cannot be relaxed without a table rebuild and a shape change, while the validator can (household-sync 8.6), so counts, lengths and the rule subset live in the repository and the row validator.

### 6.2 The house rules

- **No rebuild, no `fkOff`, no back-fill.** Three `ADD COLUMN`s, each nullable or with a constant default (as v3 and v9 did), and one `CREATE TABLE`. SQLite tests each new column's CHECK against every existing row while adding it; `'[]'` passes. No row is copied, deleted or rewritten, no cascade fires, no `updated_at` moves, and nothing is logged (the runner deletes any `change_log` row a step writes in any case).
- **Row-local and deterministic** (the synced-row rule in the `migrations.ts` header): the new value of a `meals` row is a function of that row only (`extra_dishes = '[]'`, `first_dish_id = NULL`, `member_ids = '[]'`). The migration produces it with SQL column defaults; one exported function produces the same row for `SYNC_ROW_UPGRADES[2]` (`lib/sync/codec.ts`) and for every `meals` row in `BACKUP_UPGRADES[11]`. A test migrates a row and checks it equals that function's output for the same row.
- **No random ids.** No row is created, so no synced row gets an id.
- **Frozen schemas.** `migrations-v1-golden.test.ts` and `v1-schema.json` to `v10-schema.json` are not edited. v11 is pinned the same way: `v11-schema.json` in `migrations-v11.test.ts`, and the `migrations.ts` header lists it.

### 6.3 Existing meals

Every existing meal keeps its `id`, `household_id`, `date`, `meal_type`, `title`, `recipe_id`, `created_at` and `updated_at`, and reads as a meal with one dish (whose id is the meal's id) for the whole family. Its linked event keeps its id, times, title and members: the title rule of section 8 gives a one-dish meal the same title as today. Nothing needs mapping, so the migration is lossless by construction, and `migrations-v11.test.ts` proves it on data rather than by argument (section 12, phase 1).

### 6.4 Backup format 11

- `schemaVersion` becomes 11. `BACKUP_UPGRADES[11]` adds `extra_dishes: '[]'`, `first_dish_id: null` and `member_ids: '[]'` to every `meals` row that lacks them (every row, because `validateBackup` requires one shape per table; a value already present is kept), and a backup without `meal_series` restores with none. So a backup from format 1 to 10 restores exactly as an upgraded device reads.
- A format 11 backup round-trips the new columns, `meal_series` and the category settings unchanged.
- An app on v10 refuses a format 11 backup with the update message (`backup-v11-on-v10.test.ts`, as `backup-v10-on-v9.test.ts`).
- The row validator (`lib/db/row-validator.ts`, shared by restore and sync) checks every limit of section 5.6: `extra_dishes` entries (an object with a string `id`, a string `title` and a string or null `recipe_id`), unique dish ids (against `COALESCE(first_dish_id, id)`), `member_ids`, `recurrence` (the subset of 5.3, including the start weekday in `BYDAY`), `skip_dates`, `end_date >= start_date` and `split_from` (not the row's own id). `meal_series.title` joins `meals.title` in `FREE_TEXT_COLUMNS`, so a NUL there is stripped rather than refusing the whole backup. A raw NUL in a JSON column refuses the row, as for every column that is not free text; a NUL inside a decoded dish title is refused too (the repository strips control characters when it writes).
- The restore summary (`lib/backup/flows.ts`, `COUNT_LABELS`) lists `meal_series` as "repeating meals".

### 6.5 An older build on a v11 database

Installed by hand only (the App Store does not downgrade). `runMigrations` skips every step at or below `user_version`; the older build selects `*` and drops unknown columns (`rows.ts`, `decodeRow`), so it shows the first dish of each meal and no repeats. Its `upsertSlot` replaces `title` and `recipe_id` and leaves `extra_dishes` and `first_dish_id` in place, so a meal it re-plans keeps the old extra dishes, and the first dish keeps the old id. Accepted for a hand-installed downgrade.

### 6.6 Numbering against the sync plan

`docs/specs/household-sync.md` names the phase 5 step "v11 `sync_files`" and calls the phase 5 synced set "shape 2". Migrations are append-only, so whichever merges first takes the number. This plan lands first (section 7.5), so phase 5 takes the next free schema version and the next sync shape (v12 and shape 3 if nothing else lands in between). The phase 1 pull request of this plan updates every such reference in `household-sync.md`, wording them as "the next free version" rather than a number: sections 4 (the changed files list), 8.1 (the aside about a `sync_records` column "(schema v11)"), 8.7, 9, 12.5, 14.2, 14.3, 16.4 and 17, and the scope of #281. It is done in #305, together with the schema change it describes, and not in this documentation pull request (which changes no other spec).

## 7. Household sync impact

### 7.1 Sync shape 2

v11 changes a synced table (`meals` gains three columns) and adds one to the synced set (`meal_series`), so it bumps `SYNC_SHAPE_VERSION` to 2 with `lib/sync/testing/shape-2.json`. `SYNC_ROW_UPGRADES[2]` is the row function of 6.2 and touches only `meals`. The shape test's "shape 1 is every logged table but albums and media" becomes the same statement for shape 2, with `meal_series` included: `SYNC_TABLES` is derived from `SYNCED_TABLES`, so the table joins with no codec change.

`shape-1.json` stays as it is, and a new test keeps it meaningful: every table of shape 1, with its columns run through `SYNC_ROW_UPGRADES[2]`, has exactly the columns of that table in the current shape, and every table the current shape adds is listed as new in shape 2. Without it nothing would read `shape-1.json` after the bump.

Records are generic `Row` records with the row as JSON in `data` (`modules/openslate-household-sync/cloudkit-schema.ckdb`), so CloudKit needs no schema change.

### 7.2 Natural keys and folds

| Table | Key | Change |
| --- | --- | --- |
| `meals` | `(household_id, date, meal_type)`, fold `created_last` | None. The loser of a fold (two devices planning the same empty slot at once) now loses its extra dishes and members with it. |
| `events` | `meal_id`, `events_meal` | None: still one linked event per meals row. |
| `meal_series` | none | New table without a unique key besides `id`, and not a cascade child of a natural-key table, so `NATURAL_KEYS` and `CASCADE_CHILDREN` (`lib/sync/merge.ts`) do not change. Two devices doing the same split or the same "make repeat" write the same derived id (5.3), which the engine treats as one row. |

Its foreign keys (`households` CASCADE, `recipes` SET NULL) are read by the engine from `PRAGMA foreign_key_list`, so the held-back and orphan rules (household-sync 8.1 step 3, 8.4) apply to it with no new code. `split_from` and the ids inside the JSON columns are not foreign keys: the engine never orders, waits for, quarantines or orphans a row because of them, and readers tolerate ids they do not know (5.3, 5.4, 5.6).

### 7.3 Phases 1 and 2 (merged)

No engine logic changes. The phase 1 pull request of this plan touches `SYNC_SHAPE_VERSION`, `SYNC_ROW_UPGRADES`, `shape-2.json`, the shape tests (7.1), the row validator, and adds scenario tests to the existing suites: an older-shape device pauses on a shape 2 record (`versions.test.ts`), a shape 1 `meals` record from a fake older device is upgraded and applied, and the convergence test (`convergence.test.ts`) edits dishes, members and series. The CloudKit module of phase 2 is unaffected.

### 7.4 Phases 3 to 5 (not shipped)

- Phase 3 (#279), the first build that can turn sync on: no change, provided v11 has landed (7.5). The first upload sends `meal_series` with everything else.
- Phase 4 (#280): no change.
- Phase 5 (#281): the next free version and shape instead of v11 and shape 2 (6.6), including its acceptance test "a phase 4 build pauses on shape 2".

### 7.5 Ordering: ship v11 before sync phase 3

Recommended: merge phase 1 of this plan (schema v11 and shape 2, #305) before #279. Until #279 ships, no build can turn sync on, so no household's data is in iCloud and no family's device holds a shape 1 record. Landing shape 2 first means the first record any household ever uploads is shape 2: no device in the field ever pauses with "Update OpenSlate" because of this feature, and no cloud row ever needs the shape 1 to 2 upgrade. The row upgrade is still written and tested (the shape test requires it, and a developer testing #279 from a branch may hold shape 1 records), but it never runs on a family's data.

If #279 shipped first, the design would still be correct (household-sync 8.7): devices still on shape 1 pause until updated, and cloud rows move to shape 2 when edited. It would cost every family that turned sync on a paused device until each device is updated. Bundling every synced column of this feature (dishes with ids, members, series with lineage) into the one migration, even though the members and repeat screens come later, is what makes a single shape change enough.

Phase 1 is small and does not depend on anything in #279, so it can land first without holding up the sync work. #279 is marked as blocked by #305 (a comment on each), so the order is visible where phase 3 is tracked.

### 7.6 Accepted conflict behaviour

Last write wins per row (household-sync 8.3), and for a meal's dishes that is the permanent design (5.1; owner's answer in section 13). Every case, with what the family sees:

| Concurrent actions | Result on every device |
| --- | --- |
| Two people edit the same meal's dishes or members. | One version of the meal is kept; the other person's changes to that meal are gone. |
| Two people change household settings at once (meal categories, meal times, any other key). `households.settings` is one row, so the version saved last is kept whole; a rename on one device and a meal time on another in the same sync interval lose one of them. | One version of the settings is kept. The category reader accepts any stored value, so a lost or merged-by-hand value never breaks the planner (5.2). |
| Two people plan the same empty slot. | One meal survives with its dishes and members (the existing `meals` fold, `created_last`). |
| Two people skip, or one skips and one edits, the same series. | One version of the series is kept, so a skipped day can come back. |
| "This day only" on day D (a skip on the series plus a meals row) and an edit of the same series elsewhere. | If the skip is lost, day D shows the edited meal and the repeat until someone skips D again. One day, never a run of days. |
| "This and future days" from D on one device, and an edit or a skip of the old series on another. | No doubling: the split wrote only the new member, and the lineage rule ends the old series the day before D whatever its version says. A skip the other device made on the old series for a day after D is lost (the new member carries the skip dates the old series had when it was split). |
| Two splits in one lineage, on different devices, on different days: of the same series, or one of the original and one of a member split off it (made offline at the same time). | Every member names the root, so the lineage rule orders all of them by start day: each runs until the day before the next one starts, as if they had been made one after the other. At most one menu of the repeat shows on any day. Two splits on the same day anywhere in the lineage write one row (derived id). |
| "Stop repeating" and an edit of the same series. | The members after the stop day were emptied, not deleted, so if the series' own new end date is lost it still ends where the next member starts. A series alone in its lineage goes on; the family stops it again. A split made elsewhere at the same time, after the stop day, survives the stop, so its days come back. |
| Two people make the same meal repeat. | One series (derived id). Making it repeat again later edits that series (5.3). |
| A category change and another household settings change. | One is kept (the `households` row). |

## 8. Linked calendar events

- **One event per meals row, as today.** Not one per dish: three events at 18:00 for one dinner clutter the calendar, and `events_meal` already ties one event to one meal. `events_meal`, `events_meal_single` and `upsertForMeal`'s conflict target do not change.
- **When an event exists.** As today, only Plan my week's apply creates linked events, when its "Add to calendar" option is on (section 4). The meal sheet never creates one; the one exception is "this day only" (below).
- **Title.** `mealEventTitle` joins the dish titles with ", " ("Tacos, rice, beans"). Over 60 characters it keeps whole titles that fit and adds "+N". A blank first title falls back to the category's display name ("Supper"), not the capitalised key. A one-dish meal keeps exactly today's title, so no existing event changes on upgrade.
- **Retitling** when the dishes change in the meal sheet goes through a new `events.retitleForMeal(mealId)`: an `UPDATE events SET title = ? WHERE meal_id = ?` that changes an existing linked event and never inserts one, so a meal planned by hand still gets no event. It runs only when the dish titles changed, so an unchanged meal keeps a title edited on the calendar, as apply already does (`apply.ts`). Apply itself keeps using `upsertForMeal` as today.
- **Members.** When a meal's `member_ids` change, `meals.update` sets the linked event's members to match in the same transaction, through `lib/db/repos/assignees.ts`, copying only ids that name a member row of the household (`setMembers` throws on any other id, and a member id can arrive by sync while its member record waits in quarantine). So the event's members can differ from the meal's: an id not yet here is left out, and members changed on the calendar stay until the meal's members change again. The planner reads the meal's members, the calendar reads the event's.
- **Repeating meals have no stored events.** `events_meal_single` forbids a recurring meal event, and one event per occurrence would mean generated rows (5.3, option B). Phase 7 adds a read-only calendar source instead: a provider in `lib/external-calendar/providers.ts`, the seam ICS subscriptions use ("Registering one is a single entry"). It lists each occurrence at the category's meal time for 45 minutes (`mealEventTimes`), titled like a meal event and carrying the category's swatch key (10.7), which the calendar views resolve to a colour with the current theme, only while `meal_plan.add_to_calendar` is on, leaving out hidden categories and skipped days, filtered by the series' members and the calendar's member filter. It writes nothing to SQLite and opens the Meals tab at that week when tapped.
- **"This day only" keeps the day on the calendar.** The day's occurrence was on the calendar when `add_to_calendar` is on and the category is shown. In that case the meals row that now holds the day gets its linked event (`upsertForMeal`), because the provider stops listing the skipped day. Otherwise no event is created.
- **Making a meal repeat** keeps the meal and its event (5.3); the series' first day is skipped, so the provider does not list that day twice.
- **Hidden categories** create no new events (they cannot be planned into); existing linked events are ordinary events and stay.

## 9. Plan my week, the shopping list and the pantry

- **Existing meals for planning** (`hooks/useMealPlanReview.ts`, `lib/meal-plan/review.ts`). A slot counts as existing when it has a meals row or a series occurs in it. The planner sees every linked dish, not only the first:
  - `fixedMeals` passes, per existing slot, its first linked dish as `alreadyPlanned` (the planner takes one recipe per slot);
  - every other linked dish of every meals row and every occurrence, inside the range and in the days before it, goes to `recentlyEaten` with its date. The planner counts `recentlyEaten` entries on any day for its no-repeat window, so a side eaten on Monday is not proposed again on Tuesday.
  Existing slots stay locked as today, and the review's Replace action still lets the family plan into one.
- **Apply** (`lib/meal-plan/apply.ts`).
  - A created meal has one dish and no members (the whole family).
  - A replaced meal gets the planned recipe as its only dish: `upsertSlot` takes the dish list, and replacing clears `extra_dishes` and `first_dish_id`; `member_ids` stay.
  - A slot that holds only a series occurrence whose first linked dish is the planned recipe is `unchanged`: nothing is written.
  - Replacing a slot that holds a series occurrence with another recipe adds that day to the series' `skip_dates`, in the same transaction, and writes the meal.
  - A meal whose first dish is already the planned recipe is `unchanged`, whatever its extra dishes. Idempotence and the `previous` plan rule are unchanged.
  - "Include existing meals" (`includeLocked`) buys every linked dish of each locked slot, meals and occurrences, the same set "Add week to shopping list" buys.
- **Hidden categories** are left out of the planning slots: `resolveMealPlanSettings` drops hidden keys from `slots`, and when that leaves none it falls back to the first shown category (not to `dinner`, which may be hidden). The slot chips show only shown categories by their names, and a plan never writes into a hidden category.
- **Add week to shopping list** (`lib/meal-plan/week-groceries.ts`). The week's recipes are every linked dish (first and extra) of every meals row in the range, plus every linked dish of every series occurrence in the range, leaving out hidden categories (owner's answer, section 13) and skipped days. A dish without a recipe adds nothing, as a typed meal does today. The member filter on the grid does not narrow the shopping list. Merging, pantry and staples subtraction, and topping up are unchanged.
- **Pantry.** Unchanged. The in-stock check and "Add missing to list" stay per recipe, and each linked dish opens its recipe from the meal sheet.

## 10. UI

### 10.1 The grid

- Columns are the shown categories in the fixed order, headed by their names (`numberOfLines={1}`, full name in the accessibility label) with the category colour (10.7). Hiding categories gives the others more width.
- A cell lists its dishes: on iPad (regular width) up to three dish lines, then "+N more"; on iPhone (compact) the first dish on up to two lines and a "+N" badge. A dish from a series shows a repeat glyph; a meal for some members shows their avatars (up to three, then "+N"). Row height grows to the tallest cell, capped at three dish lines.
- **Diet warnings** (#173). Problems are computed per linked dish (`recipeDietProblem`) for the meals row's dishes and every occurrence's dishes, and kept per slot, not per meal id. The cell shows the badge when any of them has a problem.
- An empty cell opens the picker as today. A filled cell opens the meal sheet (10.2); the recipe opens from there.
- A member filter row, with the selection logic the calendar uses (`lib/calendar-filter.ts`), shows only dishes of meals and series that include a selected member or the whole family (phase 5).

### 10.2 The meal sheet

A page sheet like the picker, headed "Dinner · Tuesday 23 December" (category name and colour, and the date through the `lib/dates.ts` helpers). It is new, and it is also the first way to edit or remove a planned meal.

- **Dishes:** each row shows the title (opens the recipe when linked), the diet warning when its recipe has one (icon and text), and Rename, Move up, Move down and Remove buttons. Rename edits the dish title in place (a recipe dish keeps its link). Buttons, not drag and drop, so VoiceOver can reorder. "Add dish" opens the picker in add mode, which appends instead of replacing; it keeps the "Check this recipe" question before adding a recipe with a diet problem.
- **For** (phase 5): "Everyone" and one chip per active member, several at once.
- **Repeat** (phase 6): Does not repeat, Every day, Every week on <day>, Every 2, 3 or 4 weeks on <day>, Custom (weekdays and interval). Ends: Never or On a date (stored in `end_date`). The editor is the event form's `components/events/CustomRepeatEditor.tsx`, trimmed by props for meals: frequencies Daily and Weekly only, interval 1 to 4 for weekly and 1 for daily, no "after a number of times" end, the start weekday shown selected and locked. The rule is built with `buildCustomRule` only (5.3). Summarised with `describeCustomRepeat`. Adding a dish with a diet problem to a series asks first, as the picker does.
- **Remove meal**, with a confirmation.
- A series occurrence shows its section as "Repeats every Tuesday", with Skip this day, Edit and Stop repeating. So does a meal that was made repeating while its repeat still has days after it (5.3): editing the repeat there edits that series, never a second one.

### 10.3 Editing a repeat

Saving an edit or removal of an occurrence asks "This day only" or "This and future days", with the action sheet and alert shapes of `lib/event-edit-prompt.ts` (modes `this` and `thisAndFollowing`; on the series' first day the second choice changes the whole series). The results are those of section 5.3. Single-day changes after this day stay as they are: they are ordinary meals, and their days stay skipped in the new series. "This day only" is refused with its message when the day would exceed 8 dishes (5.3).

### 10.4 Category settings

A new row in Settings, Tasks & meals (`lib/settings/menu.ts`, category `tasks-meals`): "Meal categories", subtitle "Names, colours and which ones show", screen `app/settings/meal-categories.tsx`, behind the same admin gate as Meal planning (`showAdminControls`, `requireAdminAccess`).

- Four rows, one per key: a name field (placeholder: the default name; empty restores it), four colour swatches (10.7) and a "Show on the meal planner" switch. The last shown category's switch is disabled, with a hint saying why. "Reset" restores all four names and colours.
- Hiding a category that has meals or repeats from today on asks first: "Snack has 3 planned meals from today on. They stay saved and come back when you show Snack again. Until then they are not shown on the meal planner and not added to the shopping list."
  - The words are "not shown on the meal planner" on purpose. Phase 3 leaves the calendar alone: a hidden category's meals that already have a calendar event keep it. Phase 7 (the read-only calendar source) leaves hidden categories out, and filters the existing meal events of hidden categories in the calendar views, so the calendar then matches the planner.
- The meal times in Meal planning and every other place that names or colours a category read it through one pure helper, `lib/meal-plan/categories.ts`.

### 10.5 Accessibility

- A cell reads as one sentence: "Dinner, Tuesday 23 December: tacos, rice and beans. For Ann and Bo. Taco night repeats every Tuesday." (member names joined with `joinNames`, `lib/member-assign.ts`). An empty cell: "Add dinner for Tuesday 23 December".
- When a dish has a diet problem, the sentence ends with a warning per flagged dish, as the cell's label does today: "Warning: satay sauce: contains peanut." The meal sheet reads the same warning on the dish's row.
- Every control is at least `MIN_TAP_TARGET` (44 points) with an `accessibilityRole` and an `accessibilityLabel` ("Move rice up", "Rename rice", "Remove rice", "Skip taco night on Tuesday 23 December"). A colour swatch is a radio button named by its colour ("Saffron"), with its selected state.
- Colour is never the only cue: a category is always named, and a dish's repeat and diet state have their own glyphs and words (WCAG 1.4.1).
- Colours come from `useAppTheme()` tokens; times shown (meal times, the calendar source) go through `lib/dates.ts` (`time-format-guard.test.ts`); new copy stays device-neutral (`device-neutral-copy.test.ts`).
- Long names and larger text (#255) truncate on screen and are read in full.

### 10.6 iPad and iPhone

- iPad: the seven-by-four grid stays the default; the meal sheet is a page sheet over the grid; the settings screen uses the split layout's detail pane like the other Tasks & meals rows.
- iPhone: the compact grid keeps its full-width layout with one dish per cell and the count badge; the meal sheet is a full-height page sheet; the member filter scrolls horizontally.

### 10.7 Category colours

Four swatches, named after food so the names read well aloud: `saffron`, `basil`, `raspberry` and `blueberry`. Defaults: breakfast saffron, lunch basil, dinner raspberry, snack blueberry. A category stores a swatch key, never a colour value, so every theme draws its own variant.

Tokens, added to `Palette` (`theme/colors.ts`) and to every theme (`theme/themes.ts`), two per swatch:

- `mealSaffron`, `mealBasil`, `mealRaspberry`, `mealBlueberry`: the category colour, for graphics only (the header dot and underline, the cell's edge stripe, the calendar item colour). Never text.
- `mealSaffronTint` and the three others: a fill behind text (filled cells, the meal sheet header). Derived exactly as `accentLight` is in `theme/themes.ts`: `mix(colour, background, 90%)` in light themes and `mix(colour, background, 82%)` in the dark theme. Only `textPrimary` is drawn on a tint.

| Swatch | Light, high contrast, sepia, pastel (and the classic palette) | Dark |
| --- | --- | --- |
| saffron | `#B45309` | `#FBBF24` |
| basil | `#15803D` | `#4ADE80` |
| raspberry | `#BE185D` | `#F472B6` |
| blueberry | `#4338CA` | `#A5B4FC` |

The colours sit in the semantic groups of `theme/themes.ts` (light, dark, high contrast), as `success` and `purple` do. The lowest contrast of any swatch, measured on each theme's page, card and muted surface (the mobile `background`, `surface` and `surfaceSecondary` are the web `--background`, `--card` and `--muted` converted by `buildPalette`) and with the 90% / 82% tints:

| Palette | Lowest colour against page, card, muted (WCAG 1.4.11 needs 3:1) | Lowest `textPrimary` on a tint (1.4.3 needs 4.5:1) |
| --- | --- | --- |
| Light | 4.60 | 16.8 |
| Dark | 5.71 | 13.4 |
| High contrast | 4.32 | 17.8 |
| Sepia | 3.83 | 12.4 |
| Pastel | 3.98 | 8.6 |
| Classic (`colors` in `theme/colors.ts`) | 4.56 | 14.2 |

`textSecondary` reaches only about 4.0:1 on the light tints (3.8:1 in the classic palette), which is why only `textPrimary` goes on a tint. The authority is the final palette, not this table: phase 3 adds the pairs to `theme/contrast.test.ts` (each colour at 3:1 against `background`, `surface` and `surfaceSecondary`, and `textPrimary` at 4.5:1 on each tint), looping over every theme in `THEME_LIST` and over the classic `colors` palette, which `THEME_LIST` does not include. A value that fails there is darkened (light) or lightened (dark) until it passes.

Calendar items are coloured in the views, not in the provider: the phase 7 provider is not React code and `ExternalEvent.color` is a plain colour string, so it could not follow the theme (light blueberry on the dark page is about 2.3:1). It returns the swatch key instead (a new optional field on `ExternalEvent`), and the calendar views resolve it with `useAppTheme()`, so a theme change recolours the items without a refetch. Event titles on a coloured block already pick their ink with `readableOnLoose` (`components/calendar/DayView.tsx`, `WeekView.tsx`, `MonthView.tsx`). The four hues differ in lightness as well as hue, but they are not chosen to be told apart by colour alone; the names and glyphs carry the meaning (10.5).

## 11. The web app

Recommended: out of scope. `apps/web` keeps its own Supabase schema (`supabase/migrations/00006_meals_recipes.sql`, with the same one-meal-per-slot key), shares no data with the iOS app, and is a non-goal of household sync. Bringing it along would mean a Postgres migration, row-level security and a second UI for no shared benefit. `packages/shared` changes stay additive: `MealType`, `PLAN_SLOTS`, the planner and the shared `Meal` type do not change, and the mobile meal types move to `apps/mobile/lib/db/rows.ts` (`useMealsQuery` stops extending the shared `Meal`). Web parity, if wanted, is a separate issue under #191.

## 12. Build plan

Each phase is one pull request that merges on its own and leaves the app working. Phase 1 merges before sync phase 3 (#279), section 7.5. Phases 3, 4 and 6 all touch `app/(tabs)/meals/index.tsx`, `lib/meal-plan/apply.ts` and `lib/meal-plan/week-groceries.ts`, and phases 5 and 6 both touch the meal sheet: whichever lands second rebases on the first.

| Phase | Scope | Acceptance tests | Depends on |
| --- | --- | --- | --- |
| 1. Schema v11, backup format 11, sync shape 2 (#305) | Migration v11 `meal_planner_depth` (6.1) with its triggers; `meal_series` in `SYNCED_TABLES`; `rows.ts`; row validator checks and `meal_series.title` in `FREE_TEXT_COLUMNS` (6.4); `BACKUP_UPGRADES[11]`; "repeating meals" in the restore summary (`lib/backup/flows.ts`); `meal_series: ['meals']` in `LOCAL_TABLE_QUERY_KEYS` (`hooks/useLocalInvalidation.ts`); `SYNC_SHAPE_VERSION = 2`, `shape-2.json`, `SYNC_ROW_UPGRADES[2]` (one exported row function shared with the backup step); the `migrations.ts` header; `buildShippedV10` in `lib/db/testing/v1-fixture.ts`; the version and table list pinned in `lib/db/migrations.test.ts`; the renumbering in `household-sync.md` (6.6). No repository or screen change. | `migrations-v11.test.ts`: from the shipped v10 schema (and the v1, v4 and v9 chains), a database of real-looking meals (every category, with and without a recipe, linked events with edited times and members, long and non-ASCII titles) keeps every column of every row, reads `extra_dishes` and `member_ids` as `[]` and `first_dish_id` as NULL, keeps `updated_at`, writes no `change_log` row, keeps every `events.meal_id` link, passes `foreign_key_check`, and matches the golden `v11-schema.json`; a migrated row equals the exported row function's output; an update of only `extra_dishes` logs a `U` and moves `updated_at`; `meal_series` inserts, updates and deletes are logged. Backup: formats 1 and 10 restore with the defaults and no series; format 11 round-trips the new columns and table; `backup-v11-on-v10.test.ts`; the validator refuses each malformed value of 6.4 and strips a NUL in `meal_series.title`. Sync: the shape test passes on shape 2; the shape 1 test of 7.1; a shape 1 `meals` record is upgraded and applied; a shape 1 device pauses on a shape 2 record; the convergence test edits dishes, members and series. `useLocalInvalidation.test.ts` and `migrations.test.ts` pass with the new table. `test`, `typecheck` and `lint` pass. | none; blocks #279 |
| 2. Repositories and pure helpers for dishes, members and series, no UI (#306) | `meals` repository: dish list read and write with repository-generated dish ids (add, rename, reorder keeping ids through `first_dish_id`, remove, promote the second dish, remove the meal with its last dish), `setMembers`, `upsertSlot` taking dishes and clearing extra dishes on replace, the limits of 5.6. `meal_series` repository (5.3): create, update, skip (a new member at the skip cap), split (the member `uuidv5("split|" + root + "|" + D)` with `split_from` = root, upserted, writing one row), stop (ending the covering member and emptying every member that starts on or after the day; a lineage member is never deleted, a series alone in its lineage may be), make-repeat (derived id, row kept, start weekday forced, first day skipped, `first_dish_id` copied; when the repeat already has later days the meal edits it; otherwise upserted and its old lineage members deleted), "this day only" (cap check, members kept, colliding dish ids replaced, event when the day was on the calendar). Pure `lib/meal-series.ts` (rule subset validation, occurrences in a date range through the expansion shared with `lib/task-schedule.ts`, the root-based lineage rule of 5.3, `uuidv5` pinned as in 5.3 with `sha1` from `@noble/hashes/legacy`) and `lib/meal-dishes.ts` (a slot's dishes in the order of 5.3, member filter, active members, per-dish diet problems). `recipes.remove` clears JSON recipe links. `mealEventTitle` from dishes; `events.retitleForMeal`; linked event members follow meal members, existing member ids only. Mobile meal types in `rows.ts`. | Adding a second dish keeps the first; reorder keeps every dish id; rename; remove, including the first dish (the second is promoted with its id) and the last (the meal and its event go); replace clears extra dishes and keeps members; limits refused with a message. Occurrences for daily, weekly, every 2 weeks with several weekdays (`WKST=SU`), an inclusive end date, skipped days and range edges; a rule outside the subset, or without the start weekday, refused. `uuidv5` gives the three known answers of 5.3. Lineage: a split writes exactly one row; the old series ends the day before the new member; members split off on different days, from the root or from a later member, order as in 5.3; two splits on the same day anywhere in one lineage give the same id. Stop: split at D, then stop the new member on D: nothing shows from D on (the member is emptied, not deleted); stop between two members empties the later one too. Make-repeat keeps the meal and its event, skips its day and keeps the first dish's id; making the same meal repeat twice edits the one series instead of failing; making it repeat again after a stop rewrites the series and deletes its old members. The skip cap starts a new member instead of refusing. "This day only" into a meal with 7 dishes plus 2 is refused before any write; into an existing meal it keeps that meal's members and replaces a dish id the meal already uses; the validator refuses a row whose extra dish reuses `COALESCE(first_dish_id, id)`; it creates the linked event only when the day was on the calendar. Retitling changes an existing linked event and never creates one; an unchanged meal keeps a calendar-edited title. Changing members updates the event's members in the same transaction and skips an id with no member row. Deleting a recipe clears its JSON links in one transaction; an unknown recipe id reads as no link. A one-dish meal's event title is unchanged over the phase 1 fixture. | #305 |
| 3. Rename, colour and hide meal categories, no migration (#307) | `meal_plan.categories` (names, colour swatch keys, hidden flags) in `lib/meal-plan/settings.ts` (lenient read, strict patch; 5.2), `lib/meal-plan/categories.ts`, the settings screen and menu row (10.4), the category palette tokens (10.7) in `theme/colors.ts` and `theme/themes.ts` with their contrast pairs. Category names and colours on the grid headers, picker, Plan my week slot chips and review, meal times and the blank-title event fallback; hidden categories left out of the grid, planning slots (falling back to the first shown category) and the week's shopping list; the hide confirmation. | Names trimmed, 1 to 24 characters, unique; colours limited to the four swatch keys; at least one shown; unknown keys refused; a patch leaves the other `meal_plan` keys alone; the choice survives backup and restore. `theme/contrast.test.ts`: every swatch at 3:1 against `background`, `surface` and `surfaceSecondary`, and `textPrimary` at 4.5:1 on every tint (mixed 90% / 82% as `accentLight`), in every theme of `THEME_LIST` and in the classic `colors` palette. Screen: admin gate, swatches as labelled radio buttons. Grid and Plan my week show only shown categories under their names and colours; with `slots: ['dinner']` and dinner hidden, planning uses the first shown category; a hidden category's meals stay in the database and come back when shown; the week's shopping list leaves them out; a blank meal event title uses the category name. Common UI criteria (below). | none (can land before #305) |
| 4. Several dishes per meal (#308) | The meal sheet (dishes, add, rename, reorder, remove, remove meal, open recipe, per-dish diet warning), the picker's add mode, multi-dish cells (10.1) with the diet badge over every linked dish, extra dishes in "Add week to shopping list", Plan my week as in section 9 (all linked dishes to the planner, `includeLocked` buying every linked dish, replace clearing extra dishes). | A slot holds more than one dish and adding a second does not replace the first; rename, reorder and removal from the sheet; a typed meal can now be renamed and removed; cells show three lines on iPad and one with a count on iPhone; an extra dish whose recipe breaks a restriction shows the badge on the cell, its warning in the cell's VoiceOver sentence and on its row in the sheet; the add-mode picker asks before adding such a recipe; the linked event's title lists the dishes, an existing event is retitled, and no event is created for a meal planned by hand; the week's shopping list and "include existing meals" both include extra dishes' recipes; a side planned on Monday is not proposed on Tuesday within the no-repeat window; replace in Plan my week clears extra dishes. Common UI criteria. | #306 |
| 5. Meals for some members, optional (#309) | "For" chips in the meal sheet, the member filter on the grid, member avatars in cells, accessibility sentences. | A meal assigned to some members shows only for them when the grid is filtered by member, and for everyone when no member is selected; a meal whose members are all removed shows for everyone; the linked event's members follow (existing members only); the assignment survives backup and restore. Common UI criteria. | #308 |
| 6. Repeating meals (#310) | The repeat editor (the trimmed `CustomRepeatEditor`, 10.2), occurrences on the grid with the repeat glyph and the diet badge, Skip this day, "This day only" and "This and future days" (10.3), Stop repeating, make a meal repeat, series in Plan my week (existing, every linked dish to the planner, same-recipe slot `unchanged`, replace skips the day) and in the week's shopping list. | A meal can repeat every day or weekly on chosen weekdays (every 1 to 4 weeks) and its repeats appear on the grid; the editor offers no other frequency, no count end, and keeps the start weekday; skip, single-day edit (the day skipped, a meals row with the edited dishes, its event when the day was on the calendar), split, stop and delete each give the rows of 5.3; making a meal repeat keeps the meal and its event and the first day shows once; an occurrence whose recipe breaks a restriction shows the badge and the VoiceOver warning, and adding such a recipe to a series asks first; Plan my week shows occurrences as existing, a same-recipe slot is unchanged, and a replace skips that day; the week's shopping list includes occurrences and leaves out skipped days and hidden categories; series survive backup and restore. Two devices on the fake CloudKit (`lib/sync/testing`): A splits series S from D while B skips a later day of S with a later stamp; after both sync, every device shows S until the day before D and the new member from D, never both menus on one day. Nested: A, offline, splits S at D1 and then the new member at D3, while B splits S at D2; after both sync, every device shows one menu per day in start order, and never two from max(D2, D3) on; the same-day variant (A and B split different members of one lineage on the same day) converges to one row. A and B making the same meal repeat converge to one series. Common UI criteria. | #306, #308 |
| 7. Repeating meals on the calendar (#311) | A read-only `meal_series` provider in `lib/external-calendar` (section 8): occurrences at the category's meal time for 45 minutes carrying the category's swatch key (a new optional field on `ExternalEvent`), resolved to a colour by the calendar views with `useAppTheme()`, only while `meal_plan.add_to_calendar` is on, respecting hidden categories, skipped days, the series' members and the calendar's member filter; tapping opens the Meals tab at that week. Freshness: `MEAL_CALENDAR_TOKEN` added to the invalidation keys of `meal_series` and `households` (`hooks/useLocalInvalidation.ts`), because providers otherwise refresh only on the five-minute poll (`lib/external-calendar/refresh.ts`). The hook turns the token into a predicate (`isMealCalendarQuery`) that matches only the meal provider's queries (`['external-events', start, end, 'meal_series']`) and the providers' `['external-events', 'active']` check, so a meal or settings write never reads the device calendars or expands the subscribed ones again. The calendar views also leave out the linked events of meals in a hidden category (10.4), from the meal's `meal_type`, which `events.listRange` joins. | Occurrences appear at the category's meal time for 45 minutes, including on a daylight saving change day; nothing appears while "Add to calendar" is off; a skipped day and a hidden category show nothing; a skip or an edit shows on the calendar at once, without waiting for the poll; nothing is written to SQLite; the provider returns a swatch key and no colour value, and switching between a light and the dark theme recolours the occurrences without a refetch; tapping opens the right week; accessibility labels. Common UI criteria (for the provider, "colours from theme tokens" means the swatch key resolved in the views). | #310 |

Common UI criteria, for phases 3 to 7: colours from theme tokens through `useAppTheme()` (`no-color-literals.test.ts`); every new control at least 44 by 44 points with an `accessibilityLabel` and `accessibilityRole`; dates and times through `lib/dates.ts` (`time-format-guard.test.ts`); device-neutral copy; no network code (`no-cloud-code.test.ts`); new logic in pure functions with unit tests; `test`, `typecheck` and `lint` pass.

## 13. Decisions and open questions

The owner's answers to the first revision (2026-12-22):

- **Concurrent edits keep one version.** Last write wins on a meal's dishes and on a series is accepted, for good (5.1, 7.6). Dish objects carry ids from v11 so reordering has stable keys, but no per-dish merge is planned.
- **Hidden categories stay off the shopping list** (section 9).
- **Repeats show on the calendar:** phase 7 is in the plan (section 8).
- **Category colours are designed now,** as part of phase 3: four swatches in the theme tokens, light and dark, with WCAG contrast (10.7).

Decided in this revision, from the round-1 review:

- A lineage column (`split_from`) and derived ids, rather than accepting a doubled or resumed series (5.3, 7.6). After the round-2 review, `split_from` names the lineage's root rather than the direct parent, a lineage member is emptied rather than deleted, and "make this meal repeat" on a meal that already repeats edits that repeat.
- Repeats appear on the calendar only while "Add to calendar" is on (section 8).
- A "this day only" edit gets a linked event exactly when that day was on the calendar (section 8).
- Diet warnings cover every linked dish and every repeat: badge, VoiceOver sentence and the questions before adding (10.1, 10.2, 10.5).
- Extra dishes count for the no-repeat window and for "include existing meals" groceries (section 9).
- Making a meal repeat keeps the meal and its event (5.3).

Decided after the round-2 review (no third round):

- `split_from` holds the lineage's root; a series ends the day before the next live member of its lineage by (`start_date`, `id`), whether or not the root is live; split ids derive from the root and the day (5.3, F2 and F3 of the review).
- A lineage member is never deleted; a stop on its first day empties it (5.3, F1).
- "Make this meal repeat" on a meal whose repeat still has later days edits that repeat; otherwise it rewrites the derived series and removes its old members (5.3, F4).
- Dish id uniqueness is checked against `COALESCE(first_dish_id, id)`, make-repeat copies the first dish's id, and a colliding dish id is replaced on "this day only" (5.5, 5.6).
- The `uuidv5` bytes and the OpenSlate namespace are pinned, with known answers (5.3).
- The palette tints use the `accentLight` mix (90% / 82%), the contrast test covers the classic palette too, and calendar items carry a swatch key that the views resolve (10.7).

For the implementation:

- The event title join length (60 characters) and the limits of 5.6 are starting values.
- Whether the series expansion helper takes over `scheduleDays` in `lib/task-schedule.ts` or wraps it; either way tasks and meals must fall on the same days for the same rule.
