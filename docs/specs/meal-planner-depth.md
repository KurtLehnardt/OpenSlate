# Meal planner depth: several dishes, repeating meals, meal categories, meals for some members

Status: design for review. Refs #252. Part of #191 (Skylight parity). Related: #244 and `docs/specs/household-sync.md` (household sync), #279 (sync phase 3), #281 (sync phase 5). No code changes in this document; the build plan in section 12 is split into small pull requests that each merge on their own.

## 1. Problem

The meal planner holds exactly one meal per day and category, and nothing else about a meal can vary. Families plan a main with sides ("tacos, rice, beans"), repeat meals ("taco night every Tuesday", "oatmeal every morning"), plan a meal for some people only ("the kids eat early on Wednesdays") and call their meals something other than breakfast, lunch, dinner and snack. Issue #252 asks for all four.

Today the schema forbids the first, the app has no concept of the second or third, and the four category names are hard-coded in several places.

## 2. How Skylight does it

Source: [Using the Meal Planner](https://skylight.zendesk.com/hc/en-us/articles/44739809442587-Using-the-Meal-Planner) (cited by #252, read on 2026-12-22).

- Up to four meal categories, Breakfast, Lunch, Dinner and Snack by default. Each can be renamed (and given a colour) with a pencil icon, and shown or hidden from the Filter menu.
- "Meals can contain multiple menu items." An item can come from the recipe box or be a new entry.
- An item can repeat: the person chooses how often and when the repeat stops.
- A meal made from a recipe can be assigned to one or more profiles "to assign this meal to only those Profiles".
- Meals show on the calendar in the Schedule view, and a planned recipe's ingredients can be added to the grocery list.

The article does not say whether categories can be reordered, which repeat frequencies exist, or how editing one repeat differs from editing all of them.

## 3. Scope and non-goals

In scope:

- Several dishes per meal, in an order the family chooses, each a typed name or a recipe.
- Repeating meals: every day, or every 1 to 4 weeks on chosen weekdays, with an optional end date, and "this day only" or "this and future days" when one is changed.
- Rename and hide each of the four meal categories.
- Meals for some members only, with a member filter on the planner (optional; last in the build plan, but its column ships with the schema so it never needs a second sync shape change).
- A way to edit and remove a planned meal from the grid. Today there is none: tapping a typed meal does nothing, tapping a recipe meal opens the recipe, and `useRemoveMeal` (`apps/mobile/hooks/mutations/useMealMutations.ts`) is not called from anywhere.
- Schema v11, backup format 11 and sync shape 2.

Non-goals:

- More than four categories, reordering categories and category colours. Four fixed keys keep the schema and the sync shape as they are (section 5.2); colours would need a palette decision under the theme-token rule (`apps/mobile/theme/no-color-literals.test.ts`).
- Plan my week proposing sides. The planner (`packages/shared/src/meal-planner`) keeps proposing one recipe per slot.
- Monthly or yearly repeats. The repeat is stored as an `RRULE:` line, so they can come later by relaxing a validator, with no migration (section 5.3).
- Per-dish members and per-member quantities on the shopping list.
- The web app (section 11).

## 4. What the code assumes today

| Place | Assumption |
| --- | --- |
| `apps/mobile/lib/db/migrations.ts`, v1 | `meals` has `UNIQUE (household_id, date, meal_type)` and `CHECK (meal_type IN ('breakfast', 'lunch', 'dinner', 'snack'))`. |
| `apps/mobile/lib/db/migrations.ts`, v2 | `events.meal_id REFERENCES meals(id) ON DELETE CASCADE`, the partial unique index `events_meal`, and CHECK `events_meal_single`: a meal has at most one linked event and that event never recurs. |
| `apps/mobile/lib/db/repos/meals.ts` | `upsertSlot` writes with `ON CONFLICT (household_id, date, meal_type)`, so planning a slot again replaces its meal. |
| `apps/mobile/lib/db/repos/events.ts` | `upsertForMeal` links one event per meal and only ever updates its title, so times the person edited survive a replan. |
| `apps/mobile/lib/meal-event-time.ts` | `MEAL_SLOTS`, `DEFAULT_MEAL_TIMES`, `mealEventTitle` (a blank title becomes the capitalised slot key). |
| `apps/mobile/app/(tabs)/meals/index.tsx`, `components/meals/MealCell.tsx` | `MEAL_TYPES` hard-coded, headers made by capitalising the key, `getMeal(date, type)` finds one meal per cell. |
| `apps/mobile/lib/meal-plan/apply.ts`, `hooks/useMealPlanReview.ts` | Plan my week keys existing meals by slot and writes with `upsertSlot`. |
| `apps/mobile/lib/meal-plan/week-groceries.ts`, `components/meals/AddWeekToListSheet.tsx` | The week's groceries come from each meal's `recipe_id`. |
| `apps/mobile/lib/meal-plan/settings.ts` | `households.settings.meal_plan` holds `meal_times` and `slots` keyed by the four meal types. |
| `apps/mobile/lib/sync/merge.ts` | `NATURAL_KEYS` has `meals (household_id, date, meal_type)` (fold `created_last`) and `events (meal_id)`; `CASCADE_CHILDREN.meals` is `events, event_members`. |

The pantry is not tied to meals: the in-stock check and "Add missing to list" work per recipe (`lib/meal-plan/recipe-stock.ts`, `app/recipe/[id].tsx`), and the pantry repository never reads `meals`.

## 5. Data model

The schema change has one hard constraint that decides most of the choices below: household sync (phases 1 and 2 merged, phase 3 not yet shipped) treats every change to a synced table as a new sync shape, a natural key as a fold the engine must know, and every migration of a synced table as a row-local function (`migrations.ts` header, household-sync 8.5 and 8.7). The recommended model changes the sync engine's rules not at all: no new natural key, no new cascade child of a natural-key table, no table rebuild.

### 5.1 Several dishes per meal

| | A. One row per dish (rebuild `meals`, add `position`, key `(household_id, date, meal_type, position)`), as #252 suggests | B. A `meal_items` child table | C. The first dish stays in `meals.title` and `meals.recipe_id`; the others go in a JSON column `meals.extra_dishes` (recommended) |
| --- | --- | --- | --- |
| Migration | Table rebuild with `fkOff` (the UNIQUE is an inline constraint). It would be the first shipped step to use `fkOff`, and `events.meal_id` references the table. | `CREATE TABLE` only. | `ADD COLUMN` with a constant default only. |
| Existing meals | Each row becomes position 0. Lossless. | Unchanged, or back-filled as the first item (ids derived from the meal id). | Unchanged. Lossless by construction. |
| Two devices add a dish to the same meal at once | Both take position 1: a natural-key collision, and the fold deletes one dish on every device. | Two rows, both kept. | Last write wins on the meal row: one dish is kept (section 7.6). |
| Reordering dishes | Swapping positions is a key swap, the hardest case of the sync push (household-sync 8.1, #292). | Several row updates. | One row update. |
| The slot | No row stands for the slot, so the linked event, members and repeats have nothing to hang on. | `meals` stays the slot. | `meals` stays the slot. |
| Sync engine | Natural key changes; new swap and fold cases. | New cascade child of a natural-key table (`CASCADE_CHILDREN`, push ordering of its deletions, the losing meal's items in a fold). | None. |
| Recipe link of a later dish | Foreign key. | Foreign key. | Not a foreign key: the recipes repository clears it on delete, and readers treat an unknown id as no link (5.6). |
| An app build from before v11 | Sees one dish per row, and its `upsertSlot` conflict target no longer exists. | Sees the first dish only. | Sees the first dish only. |

Recommendation: C. A meal's dishes are a short list that is always read and written with the meal, which is the reason `ics_subscriptions.member_ids` is a JSON column rather than a join table (`migrations.ts`, v8). C keeps the slot row, its natural key, its linked event and its fold exactly as they are, needs no rebuild, and makes a reorder atomic. Its cost, a lost dish when two people edit the same meal within one sync interval, is the same class of conflict household-sync 8.3 already accepts for every row ("renaming a chore on the phone while ticking it done on the iPad").

### 5.2 Meal categories

| | Settings JSON on the household (recommended) | A `meal_categories` synced table |
| --- | --- | --- |
| Stable ids | The four `meal_type` keys. Renaming never touches a meal row. | New ids; `meals.meal_type` becomes a foreign key. |
| Migration | None. `households.settings` is already backed up and synced. | Rebuild of `meals` (the CHECK and the natural key change), a mapping of every row, a new natural key, a shape change. |
| More than four | Not possible, which matches Skylight's limit. | Possible. |

Recommendation: settings JSON, as #252 suggests. `households.settings.meal_plan.categories` holds an optional entry per key:

```json
{ "meal_plan": { "categories": { "snack": { "name": "Dessert" }, "breakfast": { "hidden": true } } } }
```

A missing entry, name or flag means the default name ("Breakfast", "Lunch", "Dinner", "Snack") and shown. Reading is lenient and writing is strict, as for every other `meal_plan` key (`lib/meal-plan/settings.ts`): a name is trimmed, 1 to 24 characters, unique among the four (ignoring case), and at least one category stays shown. The order stays breakfast, lunch, dinner, snack. Older builds ignore the key, and `households.patchSettings` merges with `json_patch`, so an older build saving its meal settings keeps it.

### 5.3 Repeating meals

| | A. The events model: an `RRULE` on a meals row, overrides as rows with a parent and an original date | B. Materialise each occurrence as a real meals row ahead of time | C. A `meal_series` table; occurrences are computed, never stored; a skip list for exceptions (recommended) |
| --- | --- | --- | --- |
| Where the series lives | On a meals row, which holds its first slot through the natural key, so an override of the first day cannot exist. | A template row plus generated rows. | Its own row, which holds no slot. |
| Linked calendar event | Would have to recur, which `events_meal_single` forbids; dropping that CHECK means rebuilding `events`, and the sync push relies on it (household-sync 8.1). | One ordinary event per occurrence. | None stored; a read-only calendar source shows the occurrences (section 8, phase 7). |
| Sync | Override moves and series splits, the source of most sync fixes so far (#286, #288, #289). | Two devices generating the same occurrences: needs derived ids, and a device that generates a day another deleted brings it back unless every device prunes against the exceptions. Generated rows also fold against a meal the family planned in that slot, and `created_last` can delete the family's meal. | One plain row. No natural key, no generated rows. |
| Readers | Every reader expands. | No reader changes. | The grid, the shopping list, Plan my week and the calendar source expand, through one pure function. |

Recommendation: C. The rule is stored as an `RRULE:` line, the format tasks and events already use, so the series reuses `lib/event-repeat.ts` (build, parse, describe), the custom repeat editor of the task form (`lib/task-form-schedule.ts`) and the date-key expansion of `lib/task-schedule.ts` (`scheduleDays`: anchor day, rule and end date expanded with `rrule` in floating UTC through `lib/recurrence.ts`, so a daylight saving change can never move a day). That expansion becomes a shared helper for tasks and meal series. What C does not take from events is the override model: an exception is a skipped date, and a changed day is an ordinary meal in that slot.

The rule subset accepted in v11: `FREQ=DAILY` (interval 1), or `FREQ=WEEKLY` with `INTERVAL` 1 to 4 and optional `BYDAY` (default: the start date's weekday). No `COUNT` and no `UNTIL`: the end is the `end_date` column, as for tasks (v9). The subset is enforced by the repository and the row validator, not by a CHECK, so a later build can accept more (a monthly repeat) without a migration; an older build then holds such a series in quarantine (household-sync 8.6), which is the designed behaviour.

**A slot shows its meal and every repeat that falls on it.** The day's meals row (if any) is listed first, then each series that occurs that day in that category and has not skipped it, oldest series first (`created_at`, then `id`). There is no shadowing rule. So a one-dish series ("salad every day") adds to whatever else is planned, which also covers Skylight's repeating menu items, and a whole-meal series ("taco night: tacos, rice, beans") fills the slot on its own.

Changing a repeat on day D:

- **This day only.** D is added to `skip_dates`, and the edited dishes are written into D's meals row (created if the slot has none, appended as extra dishes if it has one), with the series' members.
- **This and future days.** If D is the series' `start_date`, the series is updated in place. Otherwise the series is split: its `end_date` becomes D minus one day, and a new series starts on D with the edited content, the same rule and the skip dates from D on (the old series keeps the earlier ones). D is an occurrence, so a weekly rule keeps its phase.
- **Skip this day** adds D to `skip_dates`. **Stop repeating from this day** sets `end_date` to D minus one day, or deletes the series when D is its start.
- **Make a meal repeat.** Setting a repeat on a planned meal moves its dishes and members into a new series that starts on the meal's date, and deletes the meals row (its linked event goes with it, by cascade) in the same transaction.

### 5.4 Meals for some members

| | A `meal_members` join table, as `event_members` and `task_members` (v4) | A JSON column `member_ids` (recommended) |
| --- | --- | --- |
| Sync | A new natural key `(meal_id, member_id)` with a fold, and a new cascade child of `meals`. | None. |
| Concurrent edits | Separate rows. | Last write wins on the meal row. |
| Removed member | Cascade deletes the join row. | The id stays; readers ignore members who are not active, as for `ics_subscriptions.member_ids`. |
| Filter | SQL. | In JavaScript, over at most a week of meals. |

Recommendation: `member_ids` on `meals` and on `meal_series`. Empty means the whole family, and so does a list in which no member is active.

### 5.5 The recommended model

- `meals` stays the slot: one row per household, date and category, natural key unchanged. `title` and `recipe_id` are the first dish. New: `extra_dishes` (JSON array of `{ "title": string, "recipe_id": string or null }`, the dishes after the first, in order) and `member_ids` (JSON array of member ids).
- `meal_series`, a new synced table: one row per repeating meal, with the same content columns as `meals` (`meal_type`, `title`, `recipe_id`, `extra_dishes`, `member_ids`) plus `recurrence`, `start_date`, `end_date` and `skip_dates`.
- Categories in `households.settings.meal_plan.categories`; the four `meal_type` keys are the stable ids.

### 5.6 Rules

- At most 8 dishes per meal or series (`extra_dishes` at most 7). A dish title is trimmed, 1 to 200 characters, no control characters. The repository enforces both on every write; the row validator checks `extra_dishes` entries (it does not start checking the length of `meals.title`, so no existing backup is refused).
- Removing the first dish promotes the second into `title` and `recipe_id`. Removing the last dish removes the meal.
- `skip_dates`: sorted, unique `YYYY-MM-DD` keys, at most 400. The repository drops keys outside `[start_date, end_date]` when it writes.
- Recipe links: `meals.recipe_id` and `meal_series.recipe_id` are foreign keys with `ON DELETE SET NULL`. A link inside `extra_dishes` is not a foreign key, so `recipes.remove` clears matching ids in `meals.extra_dishes` and `meal_series.extra_dishes` in the same transaction (the writes are logged like any edit, so other devices receive them). Every reader treats an id that names no recipe as a dish without a link: a row from sync, a backup or an older build can still carry one.
- Hidden categories hide, never delete: their meals and series stay in the database and come back when the category is shown again (section 10.4).
- Days are household calendar days (`YYYY-MM-DD`, as `meals.date`); no time zone arithmetic is involved in expanding a series.

## 6. Migration v11 and backup format 11

### 6.1 The step

```sql
ALTER TABLE meals ADD COLUMN extra_dishes TEXT NOT NULL DEFAULT '[]'
  CONSTRAINT meals_extra_dishes CHECK (CASE WHEN json_valid(extra_dishes) THEN json_type(extra_dishes) = 'array' ELSE 0 END);
ALTER TABLE meals ADD COLUMN member_ids TEXT NOT NULL DEFAULT '[]'
  CONSTRAINT meals_member_ids CHECK (CASE WHEN json_valid(member_ids) THEN json_type(member_ids) = 'array' ELSE 0 END);

CREATE TABLE meal_series (
  id TEXT PRIMARY KEY,
  household_id TEXT NOT NULL REFERENCES households(id) ON DELETE CASCADE,
  meal_type TEXT NOT NULL CHECK (meal_type IN ('breakfast', 'lunch', 'dinner', 'snack')),
  title TEXT NOT NULL,
  recipe_id TEXT REFERENCES recipes(id) ON DELETE SET NULL,
  extra_dishes TEXT NOT NULL DEFAULT '[]' CHECK (CASE WHEN json_valid(extra_dishes) THEN json_type(extra_dishes) = 'array' ELSE 0 END),
  member_ids TEXT NOT NULL DEFAULT '[]' CHECK (CASE WHEN json_valid(member_ids) THEN json_type(member_ids) = 'array' ELSE 0 END),
  recurrence TEXT NOT NULL CHECK (substr(recurrence, 1, 6) = 'RRULE:' AND length(recurrence) <= 200),
  start_date TEXT NOT NULL CHECK (start_date GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'),
  end_date TEXT CHECK (end_date IS NULL OR (end_date GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]' AND end_date >= start_date)),
  skip_dates TEXT NOT NULL DEFAULT '[]' CHECK (CASE WHEN json_valid(skip_dates) THEN json_type(skip_dates) = 'array' ELSE 0 END),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX meal_series_household ON meal_series (household_id, meal_type, start_date);
CREATE INDEX meal_series_recipe ON meal_series (recipe_id) WHERE recipe_id IS NOT NULL;
```

The step's `run` calls `installSyncTriggers(t, 'meals')` (the no-op guard must cover the new columns) and `installSyncTriggers(t, 'meal_series')`. `meal_series` is appended to `SYNCED_TABLES` (its parents, `households` and `recipes`, come earlier, and appending keeps every other table's position, as v4, v5 and v8 did), so it is in backups, the change log and the synced set without further code. `rows.ts` gets the columns, with `json: { extra_dishes: [], member_ids: [], skip_dates: [] }`. Written with the `migrations.ts` helpers (`jsonOf`, `DATE_GLOB`, `timestamps`), as earlier steps are. Name: `meal_planner_depth`.

CHECKs stay at the JSON type and the date shape on purpose. A CHECK cannot be relaxed without a table rebuild and a shape change, while the validator can (household-sync 8.6), so counts, lengths and the rule subset live in the repository and the row validator.

### 6.2 The house rules

- **No rebuild, no `fkOff`, no back-fill.** Two `ADD COLUMN`s with a constant default (as v3 and v9 did) and one `CREATE TABLE`. SQLite tests each new column's CHECK against every existing row while adding it; `'[]'` passes. No row is copied, deleted or rewritten, no cascade fires, no `updated_at` moves, and nothing is logged (the runner deletes any `change_log` row a step writes in any case).
- **Row-local and deterministic** (the synced-row rule in the `migrations.ts` header): the new value of a `meals` row is a function of that row only (`extra_dishes = '[]'`, `member_ids = '[]'`). The same function is `SYNC_ROW_UPGRADES[2]` (`lib/sync/codec.ts`) and is applied to every `meals` row by `BACKUP_UPGRADES[11]`. One exported function serves all three, and a test applies it to the same row through each path.
- **No random ids.** No row is created, so no synced row gets an id.
- **Frozen schemas.** `migrations-v1-golden.test.ts` and `v1-schema.json` to `v10-schema.json` are not edited. v11 is pinned the same way: `v11-schema.json` in `migrations-v11.test.ts`, and the `migrations.ts` header lists it.

### 6.3 Existing meals

Every existing meal keeps its `id`, `household_id`, `date`, `meal_type`, `title`, `recipe_id`, `created_at` and `updated_at`, and reads as a meal with one dish for the whole family. Its linked event keeps its id, times, title and members: the title rule of section 8 gives a one-dish meal the same title as today. Nothing needs mapping, so the migration is lossless by construction, and `migrations-v11.test.ts` proves it on data rather than by argument (section 12, phase 1).

### 6.4 Backup format 11

- `schemaVersion` becomes 11. `BACKUP_UPGRADES[11]` adds `extra_dishes: '[]'` and `member_ids: '[]'` to every `meals` row that lacks them (every row, because `validateBackup` requires one shape per table; a value already present is kept), and a backup without `meal_series` restores with none. So a backup from format 1 to 10 restores exactly as an upgraded device reads.
- A format 11 backup round-trips `extra_dishes`, `member_ids`, `meal_series` and the category settings unchanged.
- An app on v10 refuses a format 11 backup with the update message (`backup-v11-on-v10.test.ts`, as `backup-v10-on-v9.test.ts`).
- The row validator (`lib/db/row-validator.ts`, shared by restore and sync) checks `extra_dishes` entries (an object with a string `title` and a string or null `recipe_id`, at most 7), `member_ids` (strings, at most 100, as for subscriptions), `recurrence` (the subset of 5.3), `skip_dates` (date keys, at most 400) and `end_date >= start_date`. A raw NUL in a JSON column refuses the row, as for every column that is not free text; a NUL inside a decoded dish title is refused too (the repository strips control characters when it writes).

### 6.5 An older build on a v11 database

Installed by hand only (the App Store does not downgrade). `runMigrations` skips every step at or below `user_version`; the older build selects `*` and drops unknown columns (`rows.ts`, `decodeRow`), so it shows the first dish of each meal and no repeats. Its `upsertSlot` replaces `title` and `recipe_id` and leaves `extra_dishes` in place, so a meal it re-plans keeps the old extra dishes. Accepted for a hand-installed downgrade.

### 6.6 Numbering against the sync plan

`docs/specs/household-sync.md` names the phase 5 step `v11 sync_files` (14.2) and calls the phase 5 synced set "shape 2" (8.7, 9, 17). Migrations are append-only, so whichever merges first takes the number. This plan lands first (section 7.5), so phase 5 becomes v12 `sync_files` and shape 3. The phase 1 pull request of this plan updates those references in `household-sync.md` (8.7, 12.5, 14.2, 14.3, 16.4 and 17) and the scope of #281. It is not done in this documentation pull request because #302 is editing that file.

## 7. Household sync impact

### 7.1 Sync shape 2

v11 changes a synced table (`meals` gains two columns) and adds one to the synced set (`meal_series`), so it bumps `SYNC_SHAPE_VERSION` to 2 with `lib/sync/testing/shape-2.json` (`shape-1.json` stays as it is). `SYNC_ROW_UPGRADES[2]` is the row function of 6.2 and touches only `meals`. The shape test's "shape 1 is every logged table but albums and media" becomes the same statement for shape 2, with `meal_series` included: `SYNC_TABLES` is derived from `SYNCED_TABLES`, so the table joins with no codec change. Records are generic `Row` records with the row as JSON in `data` (`modules/openslate-household-sync/cloudkit-schema.ckdb`), so CloudKit needs no schema change.

### 7.2 Natural keys and folds

| Table | Key | Change |
| --- | --- | --- |
| `meals` | `(household_id, date, meal_type)`, fold `created_last` | None. The loser of a fold (two devices planning the same empty slot at once) now loses its extra dishes and members with it. |
| `events` | `meal_id`, `events_meal` | None: still one linked event per meals row. |
| `meal_series` | none | New table without a unique key besides `id`, and not a cascade child of a natural-key table, so `NATURAL_KEYS` and `CASCADE_CHILDREN` (`lib/sync/merge.ts`) do not change. |

Its foreign keys (`households` CASCADE, `recipes` SET NULL) are read by the engine from `PRAGMA foreign_key_list`, so the held-back and orphan rules (household-sync 8.1 step 3, 8.4) apply to it with no new code. The ids inside the JSON columns are not foreign keys: the engine never waits for, quarantines or orphans a row because of them, and readers tolerate ids they do not know (5.4, 5.6).

### 7.3 Phases 1 and 2 (merged)

No engine logic changes. The phase 1 pull request of this plan touches `SYNC_SHAPE_VERSION`, `SYNC_ROW_UPGRADES`, `shape-2.json`, the shape test, the row validator, and adds scenario tests to the existing suites: an older-shape device pauses on a shape 2 record (`versions.test.ts`), a shape 1 `meals` record from a fake older device is upgraded and applied, and the convergence test (`convergence.test.ts`) edits dishes, members and series on two fake devices. The CloudKit module of phase 2 is unaffected.

### 7.4 Phases 3 to 5 (not shipped)

- Phase 3 (#279), the first build that can turn sync on: no change, provided v11 has landed (7.5). The first upload sends `meal_series` with everything else.
- Phase 4 (#280): no change.
- Phase 5 (#281): v12 and shape 3 instead of v11 and shape 2 (6.6), including its acceptance test "a phase 4 build pauses on shape 2", which becomes shape 3.

### 7.5 Ordering: ship v11 before sync phase 3

Recommended: merge phase 1 of this plan (schema v11 and shape 2) before #279. Until #279 ships, no build can turn sync on, so no household's data is in iCloud and no family's device holds a shape 1 record. Landing shape 2 first means the first record any household ever uploads is shape 2: no device in the field ever pauses with "Update OpenSlate" because of this feature, and no cloud row ever needs the shape 1 to 2 upgrade. The row upgrade is still written and tested (the shape test requires it, and a developer testing #279 from a branch may hold shape 1 records), but it never runs on a family's data.

If #279 shipped first, the design would still be correct (household-sync 8.7): devices still on shape 1 pause until updated, and cloud rows move to shape 2 when edited. It would cost every family that turned sync on a paused device until each device is updated. Bundling every synced column of this feature (dishes, members, series) into the one migration, even though the members and repeat screens come later, is what makes a single shape change enough.

Phase 1 is small and does not depend on anything in #279, so it can land first without holding up the sync work.

### 7.6 Accepted conflict behaviour

Last write wins per row (household-sync 8.3), so:

- Two people editing the same meal's dishes or members at once: one version is kept.
- Two people planning the same empty slot at once: one meal survives with its dishes (the existing `meals` fold).
- Two people changing or skipping days of the same series at once: one version of the series is kept, so a skipped day can come back.
- A category rename at the same time as another household settings change: one is kept (the `households` row).

If families report lost dishes, a later shape can add a merging fold for `meals` (like `pantry_fold`: the winner is still chosen from `created_at` and `id`, and takes the loser's dishes). It is not part of this plan, because it changes the engine.

## 8. Linked calendar events

- **One event per meals row, as today.** Not one per dish: three events at 18:00 for one dinner clutter the calendar, dishes in a JSON list have no ids to link to, and `events_meal` already ties one event to one meal. `events_meal`, `events_meal_single` and `upsertForMeal`'s conflict target do not change.
- **Title.** `mealEventTitle` joins the dish titles with ", " ("Tacos, rice, beans"). Over 60 characters it keeps whole titles that fit and adds "+N". A blank first title falls back to the category's display name ("Supper"), not the capitalised key. A one-dish meal keeps exactly today's title, so no existing event changes on upgrade. `upsertForMeal` keeps updating only the title, so a time the person edited on the calendar survives.
- **Members.** When a meal's `member_ids` change, `meals.update` sets the linked event's members to match in the same transaction (through `lib/db/repos/assignees.ts`), as it already moves the event when the date changes. Members changed on the calendar stay until the meal's members change again.
- **Repeating meals have no stored events.** `events_meal_single` forbids a recurring meal event, and one event per occurrence would mean generated rows (5.3, option B). Phase 7 adds a read-only calendar source instead: a provider in `lib/external-calendar/providers.ts`, the seam ICS subscriptions use ("Registering one is a single entry"), lists each occurrence at the category's meal time for 45 minutes (`mealEventTimes`), titled like a meal event, filtered by the series' members, never written to SQLite, and opens the Meals tab at that week when tapped. A day changed with "this day only" is a meals row and gets an ordinary linked event.
- **Hidden categories** create no new events (they cannot be planned into); existing linked events are ordinary events and stay.

## 9. Plan my week, the shopping list and the pantry

- **Existing meals for planning** (`hooks/useMealPlanReview.ts`). A slot counts as existing when it has a meals row or a series occurs in it; the title shown is its first dish. Existing slots stay locked as today, and the review's Replace action still lets the family plan into one.
- **Apply** (`lib/meal-plan/apply.ts`). A created meal has one dish and no members (the whole family). A replaced meal gets the planned recipe as its only dish: `upsertSlot` takes the dish list, and replacing clears `extra_dishes`; `member_ids` stay. Replacing a slot that holds a series occurrence also adds that day to the series' `skip_dates`, in the same transaction. A meal whose first dish is already the planned recipe is `unchanged`, whatever its extra dishes. Idempotence and the `previous` plan rule are unchanged.
- **Hidden categories** are left out of the planning slots: `resolveMealPlanSettings` drops hidden keys from `slots`, the slot chips show only shown categories by their names, and a plan never writes into a hidden category.
- **Add week to shopping list** (`lib/meal-plan/week-groceries.ts`). The week's recipes are every linked dish (first and extra) of every meals row in the range, plus every linked dish of every series occurrence in the range, leaving out hidden categories and skipped days. A dish without a recipe adds nothing, as a typed meal does today. The member filter on the grid does not narrow the shopping list. Merging, pantry and staples subtraction, and topping up are unchanged.
- **Pantry.** Unchanged. The in-stock check and "Add missing to list" stay per recipe, and each linked dish opens its recipe from the meal sheet.

## 10. UI

### 10.1 The grid

- Columns are the shown categories in the fixed order, headed by their names (`numberOfLines={1}`, full name in the accessibility label). Hiding categories gives the others more width.
- A cell lists its dishes: on iPad (regular width) up to three dish lines, then "+N more"; on iPhone (compact) the first dish on up to two lines and a "+N" badge. A dish from a series shows a repeat glyph; a meal for some members shows their avatars (up to three, then "+N"). Row height grows to the tallest cell, capped at three dish lines.
- An empty cell opens the picker as today. A filled cell opens the meal sheet (10.2); the recipe opens from there.
- A member filter row, with the selection logic the calendar uses (`lib/calendar-filter.ts`), shows only dishes of meals and series that include a selected member or the whole family (phase 5).

### 10.2 The meal sheet

A page sheet like the picker, headed "Dinner · Tuesday 23 December" (category name, and the date through the `lib/dates.ts` helpers). It is new, and it is also the first way to edit or remove a planned meal.

- **Dishes:** each row shows the title (opens the recipe when linked) with Move up, Move down and Remove buttons. Buttons, not drag and drop, so VoiceOver can reorder. "Add dish" opens the picker in add mode, which appends instead of replacing.
- **For** (phase 5): "Everyone" and one chip per active member, several at once.
- **Repeat** (phase 6): Does not repeat, Every day, Every week on <day>, Every 2, 3 or 4 weeks on <day>, Custom (weekdays and interval, the task form's editor); Ends: Never or On a date. Summarised with `describeCustomRepeat`.
- **Remove meal**, with a confirmation.
- A series occurrence shows its section as "Repeats every Tuesday", with Skip this day, Edit and Stop repeating.

### 10.3 Editing a repeat

Saving an edit or removal of an occurrence asks "This day only" or "This and future days", with the action sheet and alert shapes of `lib/event-edit-prompt.ts` (modes `this` and `thisAndFollowing`; on the series' first day the second choice changes the whole series). The results are those of section 5.3. Single-day changes after this day stay as they are: they are ordinary meals, and their days stay skipped in the new series.

### 10.4 Category settings

A new row in Settings, Tasks & meals (`lib/settings/menu.ts`, category `tasks-meals`): "Meal categories", subtitle "Names and which ones show", screen `app/settings/meal-categories.tsx`, behind the same admin gate as Meal planning (`showAdminControls`, `requireAdminAccess`).

- Four rows, one per key: a name field (placeholder: the default name; empty restores it) and a "Show on the meal planner" switch. The last shown category's switch is disabled, with a hint saying why. "Reset names" restores all four names.
- Hiding a category that has meals or repeats from today on asks first: "Snack has 3 planned meals from today on. They stay saved and come back when you show Snack again. Until then they are not shown and not added to the shopping list."
- The meal times in Meal planning and every other place that names a category read the names through one pure helper, `lib/meal-plan/categories.ts`.

### 10.5 Accessibility

- A cell reads as one sentence: "Dinner, Tuesday 23 December: tacos, rice and beans. For Ann and Bo. Taco night repeats every Tuesday." (member names joined with `joinNames`, `lib/member-assign.ts`). An empty cell: "Add dinner for Tuesday 23 December".
- Every control is at least `MIN_TAP_TARGET` (44 points) with an `accessibilityRole` and an `accessibilityLabel` ("Move rice up", "Remove rice", "Skip taco night on Tuesday 23 December").
- Colours come from `useAppTheme()` tokens; times shown (meal times, the calendar source) go through `lib/dates.ts` (`time-format-guard.test.ts`); new copy stays device-neutral (`device-neutral-copy.test.ts`).
- Long names and larger text (#255) truncate on screen and are read in full.

### 10.6 iPad and iPhone

- iPad: the seven-by-four grid stays the default; the meal sheet is a page sheet over the grid; the settings screen uses the split layout's detail pane like the other Tasks & meals rows.
- iPhone: the compact grid keeps its full-width layout with one dish per cell and the count badge; the meal sheet is a full-height page sheet; the member filter scrolls horizontally.

## 11. The web app

Recommended: out of scope. `apps/web` keeps its own Supabase schema (`supabase/migrations/00006_meals_recipes.sql`, with the same one-meal-per-slot key), shares no data with the iOS app, and is a non-goal of household sync. Bringing it along would mean a Postgres migration, row-level security and a second UI for no shared benefit. `packages/shared` changes stay additive: `MealType`, `PLAN_SLOTS`, the planner and the shared `Meal` type do not change, and the mobile meal types move to `apps/mobile/lib/db/rows.ts` (`useMealsQuery` stops extending the shared `Meal`). Web parity, if wanted, is a separate issue under #191.

## 12. Build plan

Each phase is one pull request that merges on its own and leaves the app working. Phase 1 should merge before sync phase 3 (#279), section 7.5. Phases 5 and 6 both touch the meal sheet; run them one after the other or rebase the second.

| Phase | Scope | Acceptance tests | Depends on |
| --- | --- | --- | --- |
| 1. Schema v11, backup format 11, sync shape 2 | Migration v11 `meal_planner_depth` (6.1) with its triggers; `meal_series` in `SYNCED_TABLES`; `rows.ts`; row validator checks (6.4); `BACKUP_UPGRADES[11]`; `SYNC_SHAPE_VERSION = 2`, `shape-2.json`, `SYNC_ROW_UPGRADES[2]` (one exported row function shared with the backup step); the `migrations.ts` header; the renumbering in `household-sync.md` (6.6). No repository or screen change. | `migrations-v11.test.ts`: from the shipped v10 schema (and the v1, v4 and v9 chains), a database of real-looking meals (every category, with and without a recipe, linked events with edited times and members, long and non-ASCII titles) keeps every column of every row, reads `extra_dishes` and `member_ids` as `[]`, keeps `updated_at`, writes no `change_log` row, keeps every `events.meal_id` link, passes `foreign_key_check`, and matches the golden `v11-schema.json`; an update of only `extra_dishes` logs a `U` and moves `updated_at`; `meal_series` inserts, updates and deletes are logged. Backup: formats 1 and 10 restore with the defaults and no series; format 11 round-trips the new columns and table; `backup-v11-on-v10.test.ts`; the validator refuses each malformed value of 6.4. Sync: the shape test passes on shape 2; the row upgrade equals the backup step's function on the same row; a shape 1 `meals` record is upgraded and applied; a shape 1 device pauses on a shape 2 record; the convergence test edits dishes, members and series. `test`, `typecheck` and `lint` pass. | none |
| 2. Repositories and pure helpers for dishes, members and series (no UI) | `meals` repository: dish list read and write (add, reorder, remove, promote the second dish, remove the meal with the last dish), `setMembers`, `upsertSlot` taking dishes and clearing extra dishes on replace, limits of 5.6. `meal_series` repository: create, update, skip, split, stop, delete. Pure `lib/meal-series.ts` (occurrences in a date range through the expansion shared with `lib/task-schedule.ts`) and `lib/meal-dishes.ts` (a slot's dishes in the order of 5.3, member filter, active members). `recipes.remove` clears JSON recipe links. `mealEventTitle` from dishes; linked event members follow meal members. Mobile meal types in `rows.ts`. | Adding a second dish keeps the first; reorder and remove, including removing the first and the last; replace clears extra dishes and keeps members; limits refused with a message; occurrences for daily, weekly, every 2 weeks with several weekdays, an inclusive end date, skipped days and range edges; split and stop at the start and mid-series; slot order with a meal and two series; inactive members ignored; deleting a recipe clears its JSON links in one transaction, and an unknown recipe id reads as no link; a one-dish meal's event title is unchanged over the phase 1 fixture; changing members updates the linked event's members in the same transaction. | 1 |
| 3. Rename and hide meal categories (no migration) | `meal_plan.categories` in `lib/meal-plan/settings.ts` (lenient read, strict patch), `lib/meal-plan/categories.ts`, the settings screen and menu row (10.4), category names on the grid headers, picker, Plan my week chips and review, meal times and the blank-title event fallback; hidden categories left out of the grid, planning slots and the week's shopping list; the hide confirmation. | Settings: names trimmed, 1 to 24 characters, unique; at least one shown; unknown keys refused; a patch leaves the other `meal_plan` keys alone; the choice survives backup and restore. Screen: admin gate, 44-point targets, labels, no colour literals. Grid and Plan my week show only shown categories under their names; a hidden category's meals stay in the database and come back when shown; the week's shopping list leaves them out; a blank meal event title uses the category name. | none (can land before phase 1) |
| 4. Several dishes per meal | The meal sheet (dishes, add, reorder, remove, remove meal, open recipe), the picker's add mode, multi-dish cells (10.1), extra dishes in "Add week to shopping list", Plan my week apply as in section 9. | A slot holds more than one dish and adding a second does not replace the first; reorder and removal from the sheet; a typed meal can now be edited and removed; cells show three lines on iPad and one with a count on iPhone; the linked event's title lists the dishes and the event is still created, retitled and deleted with the meal; the week's shopping list includes extra dishes' recipes; replace in Plan my week clears extra dishes; accessibility labels, 44-point targets, tokens and the date helpers; `no-color-literals`, `time-format-guard` and `no-cloud-code` pass. | 2 |
| 5. Meals for some members (optional) | "For" chips in the meal sheet, the member filter on the grid, member avatars in cells, accessibility sentences. | A meal assigned to some members shows only for them when the grid is filtered by member, and for everyone when no member is selected; a meal whose members are all removed shows for everyone; the linked event's members follow; the assignment survives backup and restore. | 4 |
| 6. Repeating meals | The repeat editor in the meal sheet, occurrences on the grid with the repeat glyph, Skip this day, "This day only" and "This and future days" (10.3), Stop repeating, make a meal repeat, series in Plan my week (existing, replace skips the day) and in the week's shopping list. | A meal can repeat every day or weekly on chosen weekdays and its repeats appear on the grid; skip, single-day edit (skip plus a meals row), split, stop and delete each give the documented rows; making a meal repeat removes its row and linked event in one transaction; Plan my week shows occurrences as existing and a replace skips that day; the week's shopping list includes occurrences and leaves out skipped days and hidden categories; series survive backup and restore; a two-device scenario on the fake CloudKit converges after series edits. | 2, 4 |
| 7. Repeating meals on the calendar | A read-only `meal_series` provider in `lib/external-calendar` (section 8), respecting hidden categories, skipped days, members and the calendar's member filter; tapping opens the Meals tab at that week. | Occurrences appear at the category's meal time for 45 minutes, including on a daylight saving change day; a skipped day and a hidden category show nothing; nothing is written to SQLite; the provider's events open the right week; accessibility labels. | 6 |

## 13. Open questions

For the owner:

- Concurrent edits of one meal's dishes, or of one series, keep one version (7.6). Accept for now, with the merging fold as a later option? Recommended: yes.
- Should a hidden category's meals stay off the shopping list (recommended) or still be bought?
- Repeating meals on the calendar through a read-only source (phase 7), or not on the calendar at all? Recommended: phase 7.
- Making a planned meal repeat removes its linked event (5.3); until phase 7 the day has no calendar entry. Acceptable?
- Category colours (Skylight has them): defer (recommended) or design a palette of theme tokens?

For the implementation:

- The exact title length for the event title join (60 characters proposed) and the dish limits (8 dishes, 200 characters) are starting values.
- Whether the series expansion helper takes over `scheduleDays` in `lib/task-schedule.ts` or wraps it; either way tasks and meals must fall on the same days for the same rule.
