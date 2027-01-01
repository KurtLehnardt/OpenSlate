# Recipe ideas: suggestions, AI meal plans, and recipes by voice or from a photo of the fridge

Part of issues #484 (recipe suggestions), #313 (AI meal plan) and #83 to #89 (AI with the family's own key). This is a design. It contains no product code. Only one PR, the optional last-but-one, needs a database migration or changes what household sync sends.

Paths are relative to `apps/mobile/` unless they start with `docs/`, `packages/` or `apps/`. Sizes are in points (pt). The recipes, dates and pantry items in the examples are invented. Sources are listed in section 18 as [S1], [S2] and so on. They were read on 2026-12-27.

## 1. Who it is for, and the questions it answers

A family has an iPad (6th generation, iPadOS 17.7) on the kitchen wall and an iPhone 17 (iOS 27) in the same synced household. The old iPad cannot run Apple Intelligence and never will. The family wants help that is free and works without internet where possible, and nobody wants to rank recipes by hand.

The three features answer three questions:

| Question | Feature | Needs a language model |
|---|---|---|
| What should we eat tonight? | "Suggested for tonight" from the family's own recipes | no |
| What can I make with what is here? | "What can I make?" from the pantry, typing, voice or a photo of the fridge | no. Recognizing a photo uses a model that only names things |
| Can you think of something new, or plan the week around a wish? | A new recipe, and "Ask AI" in Plan my week | yes |

The first two must be good on the wall iPad with no network and no AI. The third is an addition for those who turn it on.

## 2. Decisions in short

1. **Three flavors, in this order.** A: a scoring function over the family's own data, on every device. B: Apple's built-in model, on devices that have it, or a provider the family pays with its own API key. C: a downloaded Qwen model, last, and only if a device needs it.
2. **AI is never between the family and a plan.** The offline result is on screen first. AI is a second step that can replace parts of it. When AI fails, nothing on screen gets worse.
3. **No "Sign in with Claude".** Anthropic does not permit third-party apps to use a person's Claude plan, and its two new sign-in products do not fit an app without a server (section 9.1). The family can use its own API key, stored in the Keychain of one device.
4. **Code enforces allergies and diets, never a model.** Recipes are filtered before a model sees them. A generated recipe is checked line by line afterwards, and the check fails closed.
5. **A person corrects the ingredient list before anything is suggested from voice or a photo.** Neither writes to the pantry by itself.
6. **No ratings.** Liking is read from the meal history and from one optional heart.
7. **No new sync shape.** Favorites are a tag, leftovers are a pantry item, and a generated recipe uses the `source` value that already exists. The phone can create a recipe or a plan with AI, and the wall iPad shows the result through the sync that exists today.
8. **A control that cannot work on a device is not shown there.** One pure function decides this for every screen.
9. **Children can use everything that stays on the device and only picks or recognizes.** Everything that writes text with a model, or sends something out, needs a parent.
10. **The build is 18 small PRs.** The first seven need no AI, no native build and no migration.

## 3. What today's data can and cannot say

### 3.1 Signals

| Signal | Exists today | Where, or how it is added |
|---|---|---|
| Ingredients on hand | yes, as presence only | `pantry_items.name`. Amounts are never compared: "1 egg" covers "12 eggs" (`packages/shared/src/meal-planner/types.ts`) |
| Always on hand | yes | `is_staple` and the staples in the meal settings (`effectiveStaples`) |
| Expiry | yes, when somebody typed it | `pantry_items.expires_on` |
| Diets, ingredients to leave out | yes, for the whole household. Nobody has a diet of their own | `households.settings` |
| Preferred cuisines | yes | `meal_preferences.cuisines` |
| When a recipe was last made | almost | The latest past date of a linked dish in `meals` and in repeating meals. **A planned meal counts as made.** The app never asks "did you cook it?" |
| How often it is made | almost | The same dates, counted |
| Favorite | no. The planner already accepts it, but the app never fills it in | PR 1: a heart, stored as the recipe tag `Favorite` |
| Star rating | no | Not added (decision 6) |
| Leftovers | no | PR 6: a pantry item in the category `Leftovers` |
| Cooking time | no. Imports put it into the description as text | Only the tags `Quick` and `Slow cooker` are used. Columns are the optional PR 17 |
| Servings | no, also only text | Not used. `family_size` therefore cannot change amounts, and no text says "serves 4" |

### 3.2 A gap in Plan my week that is fixed first

`hooks/useMealPlanReview.ts` loads only the meals of the week on screen. When a family plans next week on Sunday, the planner does not know what they ate this week. The "do not repeat for 7 days" rule and the "not eaten lately" bonus therefore stop at the week's edge. Suggestions need the history anyway, so PR 1 loads it once and gives it to both.

`lib/recipe-ideas/history.ts` reads the 366 days before today through `meals.listRange` and the repeating meals, counts every linked dish, and returns for each recipe the last date, the number of times in the last 180 days, and the dates in the coming 7 days. A typed meal without a link counts when its title is equal to the title of exactly one recipe, ignoring case and spaces.

### 3.3 Leftovers

"Save leftovers" is on the sheet of a meal of today or yesterday, and on the ideas screen ("What can I make?"), where the name is typed. It opens a small form:

> **Save leftovers**\
> Name: Beef stew\
> Use by: Saturday, October 17\
> *FDA advice: use leftovers from the refrigerator within 3 to 4 days.*\
> [Save]

- The date is filled in as the day of the meal plus 3 days, the careful end of the range [S1]. On the ideas screen it is today plus 3. The person can change it, from today to 13 days ahead. A model is never asked.
- The line about how long leftovers keep is fixed, and it is the only text of the leftovers feature about it. Elsewhere the app keeps what a recipe says of its own dish, as some starter recipes do.
- It is stored as a pantry item named "Beef stew (leftovers)" in the category `Leftovers`. No new column is needed. "Beef stew leftovers", typed as a name, is stored the same way.
- **The name is in the pantry already.** One name is one item, and saving writes over it. Its amount, unit and staple mark stay. When its date is still good and earlier than the one that would be filled in, the form starts with that earlier date, so an older portion does not get a later one. A date that the person sets in the form is used as set. A date that has passed is replaced. When the item is not in the category `Leftovers` (a frozen "Turkey leftovers"), the form says that the name is in the pantry already, and the button reads "Replace".
- The toast says the date that was stored, with Undo. Undo removes what was new, and gives an item that was there its category and date back. It does nothing when the item was changed since.
- Two devices that save a dish at once end with one item and the same date on both.
- The name filled in is the title of the linked recipe, else the dish of the meal. With several dishes, one is chosen. A dish that is leftovers already is not offered, so a date does not start again.
- It is not an ingredient. One adapter, `lib/recipe-ideas/stock.ts`, removes the category before the planner, the recipe screen and the shopping lists read the pantry. The pantry chips of the ideas screen and the names suggested while typing leave the category out too, so leftovers are not sent to an AI service as an ingredient. The category decides, not the name, also for an item marked as a staple.
- A device with an older version has no adapter. Its planner and shopping lists are still right, because `pantryCoversIngredient('Rice (leftovers)', '1 cup rice')` is false in today's code. This was tried for six names, and a test keeps it so. Its Pantry screen shows the item with its date. Its "What can I make?" does offer the name as a pantry chip.
- Leftovers are offered before any recipe: "Leftovers: Beef stew. Use by Saturday." with "Plan it" and "Used up", on Meals, on Today and in the sheet of the ideas. The earliest date comes first. They are offered without any recipe in the app, and not when "Suggest meals" is off. There is no "Not tonight" or "Never suggest" for them. A tap on the text of the Meals line or of a card opens the pantry item.
- "Plan it" writes a typed meal "Beef stew (leftovers)" without a recipe link, so nothing is added to the shopping list and the stew does not count as made again. The pantry item stays, because a dinner may not finish it. Leftovers that are the dinner of today or tomorrow are not offered for the other of the two.
- "Used up" removes the pantry item, with Undo. It is also on the ideas screen. A second tap within a second does not count, because the next suggestion takes the place of the one used up.
- **Food warning.** Leftovers keep the warning of their dish. The dish is found by its title among the recipes. A recipe with that title can add its warning and never clears one: the food may be takeout of the same name, or the recipe may have changed since the dinner. So in a family with food rules, leftovers without such a warning say "Ingredients not known." The warning is on the suggestion, on the card, on the ideas screen and on the planned meal. Leftovers that break a food setting are still offered, with the warning, because they are food that was already served.
- After the date they are not offered. The pantry shows them as expired, as it does for everything. An item without a date is not offered either.

## 4. Flavor A: the scoring

### 4.1 Where it lives

A new pure module `packages/shared/src/meal-planner/suggest.ts`:

```ts
suggestMeals(input: SuggestInput): { ideas: Suggestion[]; leftOut: LeftOutRecipe[]; relaxed: boolean; warnings: PlanWarning[]; ... }
```

It reads no clock, uses no random number and never throws. The rules that remove a recipe move out of `planner.ts` into `eligibility.ts`, and both use them. There is one allergen rule in the app, not two. The planner's results must not change; its tests prove that. Two changes are intended: a zero-width character or soft hyphen in a word no longer hides an allergen, and an ingredient to leave out that arrives as bare text counts as a list of one.

The food settings are a required part of the input. A diet that is not known enforces nothing, so the result carries the planner's warning about it. A meal date before today is refused. A calculation in small pieces keeps the settings it was started with: when they change, the caller drops it and starts again.

### 4.2 What is removed before scoring

In this order: ingredients to leave out, diets and excluded tags (exactly the planner's rules); recipes that do not fit the meal (`fitsSlots`); recipes already planned from today to 7 days after the meal, or to the end of the no-repeat window when that is longer (with a window of 14 days: 13 days after the meal, as the planner does); recipes made within the household's no-repeat window (default 7 days); recipes the person dismissed today.

If fewer than three remain, the no-repeat window alone is relaxed. The missing places are filled with the recipes made longest ago, and their text says so: "Made 4 days ago." An allergy or a diet is never relaxed.

### 4.3 The score

| Part | Points | Rule |
|---|---|---|
| Stock | 0 to 3.0 | 3.0 × weighted coverage. A line counts 1. Water, ice, salt, pepper and cooking oil count 0.25, so a recipe does not win because the family owns salt. Staples count as on hand, and "salt and pepper" does when both are. Optional lines count for nothing. A line that cannot be read ("2 cups") counts 1 and is never on hand: something may be missing, so the points are not full |
| Expiring | 0 to 1.5 | 1.5 × min(1, sum of urgencies ÷ 2). Urgency of an item that expires in d days (0 to 5) is 1 − d ÷ 6. The planner's formula |
| Rested | 0 to 1.0 | min(1, days since last made ÷ 28). Not made in the last year, which is as far as the history goes: 0.7. So a proven recipe that rested for a month beats an untried one, and an untried one beats what was made two weeks ago |
| Liked | 0 to 1.0 | Favorite: 1.0. Otherwise 0.5 × min(1, times in 180 days ÷ 4) |
| Cuisine | 0 or 0.75 | The recipe carries a preferred cuisine as a tag |
| Quick | 0 or 0.3 | Tag `Quick`, Monday to Friday |
| Too late | 0 or −1.0 | Tag `Slow cooker`, for tonight, after 14:00 |
| Same main ingredient | 0 or −1.5 | As a meal of the day before, the same day or the day after |
| Same kind | 0 or −1.0 | Shares a tag that counts for variety with such a meal (`NON_VARIETY_TAGS` is unchanged, plus `favorite`) |
| Chosen | 0 to 2.0 | Only in "What can I make?": 2.0 × chosen ingredients used ÷ chosen ingredients |

The list is filled one by one. The best recipe comes first. For the next places, a recipe with the same main ingredient as one already listed loses 1.5, and one that shares a variety tag loses 1.0, so three ideas are three different dinners. Equal scores go to the lower title, then the lower id.

There is no random part. The list changes when the data, the day or the part of the day changes, and at no other time. Two devices with the same data show the same list, so suggestions need no sync.

### 4.4 Worked example

Wednesday, October 14, 11:00, for dinner. The household leaves out shellfish. Yesterday was an Italian pasta bake. Salt, pepper, olive oil and butter are staples. The pantry has chicken thighs (expires Friday), spinach (expires tomorrow), eggs (October 28), milk (October 18), rice, spaghetti, cheddar cheese, onions, garlic, diced tomatoes, black beans, tortillas, carrots and soy sauce.

The numbers come from a throwaway script that calls the real parser and pantry code of `packages/shared`. They become the first test of PR 2.

| Recipe | On hand | Stock | Expiring | Rested | Liked | Quick | Variety | Score |
|---|---|---|---|---|---|---|---|---|
| Chicken and rice skillet (made 35 days ago, 2 times) | 7 of 9 | 6.25 ÷ 8.25 → 2.27 | chicken 0.67 + spinach 0.83 → 1.13 | 1.00 | 0.25 | | | **4.65** |
| Spinach and cheddar omelet (never made, `Quick`) | 5 of 5 | 3.00 | spinach 0.83 → 0.63 | 0.70 | 0 | 0.30 | | **4.63** |
| Beef stew (70 days, favorite, `Slow cooker`) | 3 of 8 | 2.25 ÷ 7.25 → 0.93 | 0 | 1.00 | 1.00 | | | **2.93** |
| Spaghetti with tomato sauce (16 days, 5 times, `Italian`) | 6 of 8 | 4.5 ÷ 6.5 → 2.08 | 0 | 0.57 | 0.50 | | −1.00 | **2.15** |
| Black bean tacos (6 days ago) | 4 of 7 | removed: inside the 7 days | | | | | | |
| Shrimp stir fry | | removed: "Possibly contains shellfish" | | | | | | |

Shown at 11:00: skillet, omelet, stew. After 14:00 the stew loses 1.0 and has 1.93, so the spaghetti takes third place. Without a usable pantry (section 4.6) the first two parts are 0, and the order at 11:00 is stew (2.00), skillet (1.25), omelet (1.00).

"What can I make?" with eggs, spinach and cheese chosen: the omelet uses all three, but "cheese" is only a close match for "cheddar cheese" and counts half, so it gets 2.0 × 2.5 ÷ 3 = 1.67 and has 6.29. The skillet uses one of three and has 4.65 + 0.67 = 5.31.

### 4.5 The text under an idea

At most two sentences, in this order. The first ones that apply are used.

1. Stock, when there is a usable pantry: "You have everything." or, from half of the ingredients on, "You have 7 of 9 ingredients." Below half it is left out. The counts are those of the recipe screen (`markRecipeStock`), so "7 of 9" never becomes "6 of 9" after a tap. The one exception is "salt and pepper", which the recipe screen calls missing although both are on hand. With a line that cannot be read, "You have everything." is never said, because nobody knows; the sentence is then left out.
2. Expiry within 3 days: "Use the spinach today.", "Use the spinach by tomorrow.", "Use the chicken thighs by Friday." The date is the one the family typed.
3. "A favorite."
4. Rest: 14 to 27 days "Not made for 2 weeks.", 28 to 59 "Not made for a month.", from 60 "Not made for 2 months.", and without a meal in the history "Not planned in the last year." The history goes back 366 days, so "never" would be a guess.
5. "You make this often." from 4 times in 180 days.
6. "You like Mexican food." ("BBQ food", "Soul Food")

In the example: "You have 7 of 9 ingredients. Use the spinach by tomorrow." and "You have everything. Use the spinach by tomorrow." and "A favorite. Not made for 2 months." If nothing expires, the skillet reads "You have 7 of 9 ingredients. Not made for a month."

When one to three things are missing, a second line names them: "To buy: chicken broth, lemon." What is no food ("to taste", "½") is not named.

### 4.6 Empty and small cases

On the Meals tab an empty case never takes room above the week: there is no line. The sheet "More ideas" shows the text when it is open while the case arises, and "Show them again" is also in the settings.

| Case | What is shown |
|---|---|
| No recipes | "Add a few recipes and OpenSlate can suggest dinner." with "Add a recipe" |
| 1 to 3 recipes | All that are allowed, the ones not made lately first. The window is relaxed as in 4.2 |
| Pantry not in use: fewer than 5 items that are neither staples nor expired | Stock and expiry are 0 and not mentioned. "What can I make?" opens with typing, not with the pantry |
| Everything is left out by diets or allergies | "None of your recipes fits the family's food settings." with "Food settings" |
| Everything dismissed today | "No more ideas for tonight." with "Show them again" |
| Dinner is planned already | No suggestion for that day |
| The dinner category is hidden | No suggestion at all |
| A recipe has no readable ingredients | Can appear, without a stock sentence |
| An error in the engine | No suggestion line. The error goes to the log. The screen works as before |

### 4.7 Speed on the 6th generation iPad

A prototype of this scoring ran on a development Mac in the `hermes` tool that ships with React Native, with 300 recipes of 10 lines each. These are not numbers from an iPad.

| Step | Mac, Hermes |
|---|---|
| Everything, first time | about 200 ms |
| Everything again, with the parsed lines kept | about 95 ms, nearly all of it the allergy scan |
| The same with staples compared per line through `pantryCoversIngredient`, as `markRecipeStock` does for one recipe | about 2,700 ms |

The recipes of the prototype repeat many lines, and its pantry had 14 items. PR 2 was measured in the same tool with 300 recipes of 10 varied lines, two allergen groups and a growing pantry (median of 5 runs, of 10 in the last column, on a busy Mac):

| Pantry | First time | Parsed lines kept | Allergy results kept too |
|---|---|---|---|
| 60 items | 509 ms | 75 ms | 23 ms |
| 150 items | 515 ms | 80 ms | 28 ms |
| 300 items | 522 ms | 85 ms | 36 ms |
| 500 items | 537 ms | 95 ms | 46 ms |

Four rules follow:

1. Staples go into the analyzer as pantry entries. They are never compared line by line for all recipes. The keys of every pantry item are kept, and a line is compared by its keys: parsing the line again for each pantry item took 894 ms with 150 items and everything else kept.
2. The parse cache and the result of the allergy scan are kept in memory, keyed by the recipe's id and `updated_at` and by the diet settings. A change to one recipe recalculates one recipe.
3. The kept lines and names start new above a limit, so that edits do not pile up.
4. The first calculation runs after the screen has been drawn, in pieces of at most 8 ms, and gives way to touches. Until it is done the line is absent. It does not show a spinner and it does not push other content down while somebody is touching the screen.

PR 3 adds the history and the reading of the rows. Same tool, 300 recipes with 2,962 different ingredient lines, 1,116 meals and two repeats in the past year, median of 5 runs on a busy Mac, 60 to 300 pantry items:

| What | Work | Pieces | Longest piece |
|---|---|---|---|
| First time | about 700 ms | about 125 | 8 ms |
| Again, everything kept | about 30 ms | | 7 ms |
| Other food settings | about 330 ms | | |
| One recipe changed | about 30 ms | | |
| Nothing changed | nothing is calculated | | |

A piece stops at 6 ms, which leaves room for one longer step. An earlier version of this table said 160 ms for the first time. Its recipes shared a few hundred lines, and nearly all of the work is the parsing of lines that were not seen before. A single step took up to 3 ms on the Mac, so on the iPad one step can be longer than a piece should be. That is what the measurement there must show.

Every calculation on a device writes one line, step `ideas`, to `Documents/calendar-trace.log`: `work` (ms), `longest` (ms, the longest piece), `pieces`, `ms` (from the start to the result, with the pauses), `first`, and the numbers of recipes and pantry items. Read it with `xcrun devicectl device copy from --device <id> --domain-type appDataContainer --domain-identifier <bundle id> --source Documents/calendar-trace.log --destination <file>`. The file is written about a second after the line and holds the current start of the app.

The meal history is read in five parts, so that no part holds up the screen, and all of them in one transaction, so that a meal written meanwhile is not missed. Until the transaction ends every other read and write of the app waits: about 8 ms on the Mac for 1,116 meals (5 ms for the statements, 3 ms for reading the rows in Hermes). The step `history` in the same file has this time as `ms`, with `meals`, `series` and `forPlan` (Plan my week, not the suggestions).

Budgets, measured on the real iPad before PR 3 is merged with 300 recipes: no frame longer than 32 ms because of this work, a warm result within 300 ms, the first result within 5 s of the first drawing. If the first result takes longer, PR 3 stores the parsed lines in a cache file.

## 5. Screens

All wording is final unless the owner changes it. "Wall" is the iPad in landscape or portrait. On Today, nothing is smaller than 20 pt (`docs/specs/today-screen.md`). Everywhere else the app's normal text sizes apply. Buttons are at least 48 pt high on the wall and 44 pt on the iPhone.

### 5.1 "Suggested for tonight"

It appears in three places, and always means the same list.

**Meals tab.** One slim line above the week, only in the current week, for the first empty dinner of today or tomorrow. Today counts until 20:00. An earlier version of this section had three large cards here. The owner decided on 2026-12-27 against anything large above the week: the wall iPad shows all seven days, and the line must leave them there.

- The line has the heading "Suggested for tonight" or "Suggested for tomorrow" with the reason beside it, the dish below it, and the buttons "Plan it" and "More ideas". It is 53 pt high on an iPad and 49 pt on an iPhone. The wall iPad (1024x768) still shows seven whole days with compact spacing, and six with roomy spacing. The line is the first row inside the scrolling week.
- Where the room is small, the reason goes first (VoiceOver still reads it, and the sheet shows it), then "More ideas" becomes three dots. Only with very large text on a phone do the buttons stand below the dish.
- A tap on the dish opens the recipe.
- "More ideas" opens a sheet with the three ideas as cards: the picture if there is one, the title, the reasons, what is to buy, and "Plan it". The menu "..." of a card has "Not tonight" ("Not tomorrow"; gone until the day of that dinner is over, on this device), "Never suggest" (adds the recipe to a list on this device, reversible in the settings) and "Hide suggestions", with "Undo". Below the cards: "What can I make?" (PR 5).
- "Plan it" writes the dinner through the same code as the picker, which makes no calendar event. In the same transaction it looks again at what is stored: a dinner or a repeating dinner on that day stays, and a recipe that no longer fits the food settings, or is no dinner any more, is not planned, nor is anything for a day that is over. The toast names the reason. The check fails closed. A toast says "Beef stew is planned for tonight." with "Undo", which leaves a dinner alone that somebody changed since. For one second after a plan another tap does nothing, because the idea for tomorrow takes the place of the one for tonight.
- An idea is held against the food settings, its recipe and the day at every drawing. When one of them changes, the idea leaves in the same drawing, before the new calculation is done.
- When a diet or a food to leave out in the settings is unknown and so not enforced, the line says "Check your food settings." in place of the reason, and the sheet says which one. When the family has food rules and a suggested recipe has no ingredients, or some that cannot be read, the line and the card say "Ingredients not known.", because the rules had nothing to look at. Where the reason has no room beside the heading, these two sentences take the place of the heading: they are never cut off.
- When the dinner is planned elsewhere while the sheet is open, the sheet closes and a toast says so. It closes without a toast when dinner is hidden, when suggestions are turned off, or at 20:00 when tomorrow has a dinner. At midnight it stays.
- There is no line when the dinners of today and tomorrow are planned, when nothing can be suggested, when suggestions are off, or in another week. Then neither the history of the year nor the pantry is read for it, and nothing is calculated.

**Today, dinner tile.** Today shows "Not planned" with "Plan" when there is no dinner (PR #502). With this feature that state becomes, for tonight:

> Suggested for tonight\
> **Chicken and rice skillet**\
> You have 7 of 9 ingredients.\
> [Plan it] [Another idea]

- "Suggested for tonight" is the heading of the tile, in place of the category's name, which saves a line.
- The tile shows one idea and one sentence (the first of 4.5), because of its size. The first idea is the one on Meals, from the same calculation: a screen that opens with nothing changed calculates nothing. "Another idea" steps through the three and then starts again. With one idea the button is absent. A new day starts with the first idea.
- "Check your food settings." and "Ingredients not known." stand below the reason, as on the Meals line, and both when both apply. They have no line limit. The title has up to three lines, in the size of a planned dish. VoiceOver reads the heading, and then all sentences and what is to buy, as on Meals. After "Another idea" it is told the new title and its warnings.
- A tap on the text opens the Meals tab as before. "Plan it" plans tonight as on Meals, with the same rights: no PIN, also on a shared display and for a child. The tile then shows the planned dinner, and a toast on Today says so, with "Undo". The tile is higher with a suggestion than without one, so for half a second after a tile of Today moved or changed its height the tiles take no touch (`docs/specs/today-screen.md` 4). A double tap on "Undo" takes the dinner back once.
- The suggestion is only for tonight. Its code runs only when tonight has no dinner and "Suggest meals" is on, and it calculates only before 20:00 while the screen is in front. Leftovers come before the recipes (3.3): the tile shows them with "Use by Saturday.", a third button "Used up", and "Another idea" steps on through all of them and then the recipes. When tonight is planned, suggestions are off, there are no leftovers and either no recipes or none that the food rules allow, or it is 20:00, the tile is what PR #502 builds. Until the first calculation is done it is that too.
- This changes the rule of the Today spec that Today changes no data: "Plan it" writes one dinner, with Undo, and planning a meal needs no PIN today either.

**Plan my week.** The planner goes on choosing the week, because it looks at all days together. Two things change. Its rows use the sentences of section 4.5, and "Swap" opens "Other ideas for Thursday" with the three best recipes for that day, their reasons, and "Choose a recipe". Today "Swap" replaces the dish without saying why.

- A row says the sentences and, on a second line, what is to buy. They take the place of the planner's reasons and of "Pantry covers 3 of 5". When the planner has to repeat a dish and no sentence says "Made 4 days ago.", its own line about the repeat stays. A dish that is planned before that day, in this plan too, is not called rested. An item to use up is named on one row only. A day that is over says nothing about the pantry or the past. The sentences are worked out in small pieces: the rows before them stay until they are ready, and "Apply" waits.
- Neither list offers a dish that is in the week already: a proposal, a meal that stays, the meal that the row replaces, or a dish typed by name. Allergies, diets and foods to leave out are never relaxed.
- "Choose a recipe" lists by name every other recipe that fits the meal and the food settings, and says how many the food settings leave out. It does not apply the no-repeat window, because the person asks for the dish. "Never suggest" and "Not tonight" hold for the ideas and not for this list. When only planned dishes or dishes that were put aside would fit, the sheet says so, and that one can still be chosen.
- "Apply" checks each stored recipe once more, in its transaction, against the food settings that are stored then, with the check that "Plan it" uses. A dish that they leave out, that is for another meal by now, or that cannot be checked is not written, and the result says which it was. A diet or a tag that was turned off for this visit stays off, but one that was stored since the sheet last looked counts.
- A food to leave out, a diet or a tag that is stored while the sheet is open counts at once, and an edited recipe plans the week again. When that takes a locked or chosen dish away, the lock or the choice ends and the sheet says why.
- An unknown diet is told in the sheet and in Swap ("Check your food settings."), and a dish whose ingredients the food rules could not look at says "Ingredients not known."
- **An ingredient entry that cannot be read** (#528) can only come from a damaged backup or from another version. An entry can be read when it is text, or when it has text as its `item` and only text or nothing in its other fields (`quantity` and `unit` may be numbers). In `{ "item": "sauce", "allergens": { "peanut": true } }` the food is the name of a field, so this entry cannot be read. `readIngredients` (`lib/recipe-form.ts`) reads the stored entries for the planner, the suggestions, Swap, "What can I make?", the recipe screen and the form. Any text found elsewhere in an entry, such as `{ "name": "peanut butter" }`, goes to the food rules, which leave the recipe out when it names something the family does not eat. It is never counted as on hand or bought. A `quantity` or `unit` with words that are no known unit also goes to the rules as a text of its own, because "peanut" before "free range eggs" would read as "peanut free". When the rules find nothing, the recipe is offered with the warning, because the text is a guess and may not be all that the entry says: "Ingredients not known." in the suggestions, Plan my week and Swap when the family has food rules, and "Not every line could be read." in "What can I make?" always. A recipe that is picked by hand asks first. The recipe screen marks the line, the form shows all the text of the entry and keeps the entry until a person corrects or deletes its line, and a restore and sync carry it unchanged.
- **A line with a word that could not be read.** A recipe that a service copied from a photo has `[?]` in place of such a word (5.8). The line is text, so it can be saved, shown, changed and bought as it is. But "2 tbsp [?] butter" could be peanut butter, so whoever judges the recipe treats the entry like one that cannot be read: `isWhole` (`lib/recipe-form.ts`) is false, and the warnings above are shown, with the same words and in the same places. The recipe screen marks the line. The warnings end when a person writes the word in place of `[?]`. The counts of what is in stock still take the line as it is written.
- A tap on a dish changes the proposal only. A later re-plan keeps the chosen dish, as it keeps a locked one, for as long as the food settings allow it. "Shuffle" lets it go.

### 5.2 "What can I make?"

A new screen, `app/recipe/ideas.tsx`. It opens from the sheet "More ideas", from the Recipes screen, from the Pantry screen, and from an empty dinner in the picker. In the table of routes of the Today spec (section 7) it is a screen where the return to Today must wait, because it can hold a list somebody is correcting.

> **What can I make?**\
> [From the pantry] [Type] [Speak] [Photo]
>
> **Use these** (tap to remove)\
> (eggs ×) (spinach ×) (cheese ×) [+ Add]
>
> [Show ideas]

- Each way of adding fills the same list of chips. They can be mixed.
- "From the pantry" adds what expires within 3 days, and offers the rest as unselected chips. The pantry always counts as stock, also when none of it is chosen.
- "Type" is a text field with suggestions from known ingredients. The normal keyboard is always enough.
- "Speak" and "Photo" are shown only where they work (section 6).
- "Show ideas" lists up to 10 recipes that use at least one chosen ingredient, with the score of section 4.3. Here the no-repeat window does not remove anything, because the person asked. The text says "Made 6 days ago."
- Recipes for every meal are listed, breakfasts, cakes and other desserts too: the question is not about one meal, so what a recipe is tagged for leaves nothing out (`anyMeal` in `suggestMeals`). The food settings apply as everywhere.
- Groups: "Ready to cook", "Check first", "1 to 3 things to buy", "More to buy". "Ready to cook" means that every line could be read and is on hand. A recipe with nothing to buy that is not ready is under "Check first", with "Not every line could be read." or "Not every ingredient is on hand." A recipe with something to buy and a line that could not be read says "Not every line could be read." too, because what is to buy may be short of that line and the food rules could not look at it.
- A recipe set to "Never suggest", or put aside with "Not tonight" (until the day of that dinner is over), is not listed here either. "Suggest meals" turned off (section 5.7) does not affect this screen, because a person opens it on purpose. When such a recipe may be why nothing is listed, the screen says so.
- The recipe screen that opens from here also counts the chosen ingredients as on hand, so both screens show the same numbers. They are kept in memory only.
- "Add these to the pantry" is offered below the list and is never automatic.
- When no recipe fits: "None of your recipes uses these." with "Import a recipe". "New recipe from these" stands below the family's own recipes, and also below an empty list, where section 6 allows it.

**Close matches.** The pantry rule is strict on purpose: "chicken" does not cover "chicken thighs". For a chosen ingredient that would find too little. So a chosen name also matches when all its words occur in the ingredient's name. Such a match counts half, never counts as "you have", and is shown: "Needs chicken thighs. You said chicken." A list of product words stops wrong matches: "chicken" does not match "chicken broth", and "milk" does not match "coconut milk" (broth, stock, paste, sauce, powder, vinegar, syrup, starch, flour, oil, juice, extract, seed, and plant names before milk, butter and cream).

### 5.3 Speaking

1. Tap "Speak". The first time, iOS asks for the microphone and, if that is allowed, for speech recognition. After a refusal a message says which one is missing, with "Open Settings", or that Screen Time or an administrator restricts it, without that link. When the app is not in front again within 1.5 seconds after the question, the microphone stays off and the panel says so. The question for speech recognition may carry a fixed sentence of iOS, that speech data is sent to Apple; the app's text below it says that this is switched off. Typing works as before.
2. "Listening. Say what you have, for example: eggs, spinach and half a cabbage." The words appear as they are heard. A red dot and the word "Listening" show that the microphone is on. The "Speak" button is "Done" for that time. The panel is part of the screen, not a sheet.
3. It stops with "Done", after 3 seconds without a new word, or after 30 seconds. Before the first word it waits 8 seconds, because somebody may still have to open the fridge. It also stops, and keeps what was heard, when the app leaves the front, when the screensaver or a sheet covers the screen, and when a call or another app takes the microphone. Leaving the screen or choosing another source stops it and forgets the words. There is no wake word, and the microphone is never on by itself.
4. "Is this right? Tap what is wrong." The food names are chips under "Use these" already, where a tap removes them. What was heard but not understood is shown as text: "Not understood: that green stuff", with "Add anyway" and "Leave out". Nothing is looked up before "Show ideas".
5. With VoiceOver, the instruction is spoken before the microphone goes on, nothing is announced while it is on, and the result is announced after it is off. So VoiceOver is not heard as speech.

`lib/recipe-ideas/spoken.ts` splits the text without a model. It looks for the longest known names from the family's recipes, the pantry and a fixed food list. Words after "no", "without", "we don't have" and "out of" go to a separate group, "You said you don't have: eggs". They never become a chosen ingredient. "Leftover chicken" becomes the ingredient "chicken" with the note "leftover", which the panel shows.

A food that was said with a "no" is never in the chosen group, whatever else was said about it. Where words can be read in two ways, the reading that claims less wins: "no milk and spinach" is two foods that are not there. Where even that is open, the food is asked for as "Not understood": "eggs, no, spinach", "maybe milk", and the food before "no wait". The speech recognizer writes "know milk" for "no milk", so "know" before a food counts as "no".

No list of words holds every way to say "we do not have it". So a food right behind words that the splitter does not know ("the dog ate the bacon") is asked about, and so is a food that such words are said of ("the milk turned"). The same holds for a wish, a habit, a question and an allergy: "I am allergic to eggs" never chooses eggs, and is not stored. A "no" to a whole group ("no meat", "no dairy") is shown as "Not understood: no meat", because the app does not know which pantry items belong to it and could take nothing off.

"No milk" also takes a chip off that the pantry had preselected ("Whole milk"). A chip that somebody typed or said stays.

"You said you don't have" counts for this search only. A food in that group, and its kinds and parts ("whole milk", "chicken thighs"), are not counted as on hand, although the pantry or the staples have them. This holds for the ideas, for the recipe opened from them, and for what that recipe adds to a shopping list. The group is held in memory, changes neither the pantry nor the food settings, and the engine never gets it as a rule, so it cannot loosen or replace an allergy. The screen says so.

### 5.4 Photo of the fridge

Vision and Apple's model did not pass their gate (6.1), so nothing on the device reads a photo. "Photo" is shown when the family's own AI service can read one (part B of PR 15): there is a key or an own address, this person may use AI, and the list of models does not say that the chosen model takes no pictures (10.4). It does not depend on who writes new recipes.

1. "Photo" offers "Take a photo" and "Choose a photo", up to 3 photos. The hint says "Open the door wide and take one photo per shelf."
2. The app makes the copy that would be sent: at most 1568 pixels on its longer side, a new JPEG, with everything removed from the file that is not the picture. A sheet, "Send this photo to Anthropic?", shows this copy, says that everything in the picture is sent and that it should be checked for people and papers, and has "See exactly what is sent". Under it are "Not now" and "Send photo", in the same size. When there is no consent for this service yet, the consent sheet comes first (9.4). A shared display then asks for the PIN, one time for both: "PIN to send this photo", or "PIN to agree and send this photo" when there was no consent. The same happens for the next photo, after the answer for the first one, so there is one sheet and one request for each photo.
   - Nothing is sent when the screen or the sheet opens, on "Not now", when the PIN is not entered, on "Cancel", or when the app goes to the background before it. "Not now" and a failure also end the photos that are still waiting, because the same question or the same failure would come again.
   - While the copy is made, the app says "Getting the photos ready.", with "Cancel". A photo of more than 100 megapixels is refused before it is opened, as in the photo albums.
   - Then "Claude is looking at your photo." "Cancel" stops it, and the app says that the request may still be billed. A failure is one plain sentence, and nothing is sent a second time.
3. "Is this right? Tap what is wrong. Add what is missing." The names that the model is sure of are chosen, and the ones it is not sure of are in "Maybe". Every chip can be removed, and a field under the photo takes the right name and what is missing, so that the photo stays visible meanwhile. Unsure ones are in a second group, "Maybe", and are not selected. So are names that somebody said they don't have, with their kinds and parts ("whole milk" after "no milk"): their word counts more than a photo. A name that was removed does not come back with the next photo.
4. A fixed line under the chips: "A photo cannot show whether food is still good or what is in a jar. Check labels."
5. The photo is a copy in the app's caches. It is deleted when it cannot be read, on "Cancel", when another way of adding is chosen, when the app goes to the background, and when the screen closes. The names stay when the app was in the background. If the app is killed, the next launch deletes the copy, as it does for every picked picture. The screen shows the file itself and keeps no other copy. The smaller copy that is sent is deleted as soon as the request ends, also when nothing was sent, and at once when the app goes to the background, also while the PIN is being asked for. The next launch deletes it too.

"Show ideas" stays the only way forward, so a person has always seen the list before anything is suggested.

### 5.5 A new recipe

"New recipe from these" is on the ideas screen. (On an empty dinner in Plan my week it comes with PR 14.) It shows what will be used and one field:

> **New recipe**\
> Uses: eggs, spinach, cheese\
> Leaves out: shellfish\
> Anything else? *For example: something warm, in one pan*\
> Written by Apple Intelligence.\
> [Write a recipe]

What somebody said they don't have is shown as "Without: milk". A chosen food that the food settings leave out is not used, with either writer, because the check would throw the recipe away: the panel says "Not used, because of your food settings: eggs". When nothing is left, the button is off and the panel says why. The settings are read again at the tap, before anybody is asked for a PIN or a consent. While the model writes, the panel says "Writing a recipe. This can take up to a minute." with "Cancel". Cancel, another screen, another choice of ingredients and the app in the background all stop the model, and an answer that comes later is thrown away unread. A second tap starts nothing. VoiceOver says when the writing starts, why there is no recipe, and that one is ready. There is no automatic second try.

**With a provider** (PR 15, part A) the panel, the check and the way to the review form are the same. What differs:

- The line about the writer is "Written by Claude.", and while it runs "Asking Claude for a recipe. This can take up to a minute." The request goes only to the writer that the panel names. When the choice in the settings was changed after the panel was drawn, nothing is written and the panel says so.
- "See exactly what is sent" shows the whole text of the request that the button would send now, made by the same code. The panel and the settings say nothing else about what is sent: that stands in PRIVACY.md and on the consent sheet (9.4).
- The tags to skip are not sent. People type them freely, so one can hold a name, and neither the consent nor PRIVACY.md speaks of them. `recipeRequest` in `lib/ai/recipe-ai.ts` takes the stored food settings and leaves the tags out itself, so no caller can hand one over. The check on the device and the review form still use them, and Apple's model on the device still gets them.
- What somebody said they don't have goes out as a food to leave out, because that is what it is for this recipe. So neither the payload nor the consent text has a part of its own for it.
- Without a consent to the present text the button is there, and the first tap opens the consent sheet (9.4) with the real request in it. "Not now" sends nothing and stores nothing. After "Agree and send" comes the PIN, once for the consent and the request together. Only then is the consent stored and the request sent. Without a PIN on the device nobody can agree.
- After Cancel, and when the app went to the background, the panel says that a request that was already sent may still be billed. When the consent, the switch or the key went away during the request, it stops and the panel says that AI is no longer set up.
- When a food to leave out or a diet cannot be sent whole, or the food settings are damaged, nothing is sent.

The result opens in the recipe form that imports use (`app/recipe/new.tsx`), not in a new screen. Above the fields:

> **Written by AI. Read it before you cook.**\
> OpenSlate checked the ingredients against the family's food settings. It cannot see hidden ingredients in a sauce or a spice mix, so check labels.

When an ingredient line names a food that somebody said they don't have, one more line says so: "This recipe uses milk. You said you don't have it." It goes by the same rule as the search ("whole milk" is milk, "almond milk" is not) and by the text that is in the form now. The recipe can be saved all the same, because this is no food rule.

Then come the fields with the full list of ingredients and all steps. Right below them:

> **Before you save**\
> OpenSlate cannot recognize every food. Read the ingredients and the steps above.\
> Check them for: peanut, milk.\
> Check that they are: vegetarian.
>
> **Check these ingredients** (3)\
> "curry paste": read the label.\
> "asafoetida": OpenSlate does not know this ingredient.\
> This word can mean a food that is not in the ingredient list: "crunch".\
> [ ] I checked the ingredients and the steps

The names are the family's own food settings: the foods and tags to leave out, and the diets. A food to leave out that the app does not know is named too, as in the settings: ""blorf" is not a food this app knows. Only recipes with exactly this name are left out."

"Save Recipe" works after the box is ticked. A household with any diet, tag or food to leave out always has the box, also when the check found nothing, because word lists never know every food. A household without food settings has no box. A tick counts only for the text and the settings it was given for: a change of one word takes it away. Nothing is stored before "Save Recipe". Closing the form asks "Throw this recipe away?" and leaves no trace.

A saved recipe has `source = 'ai_generated'` and shows "Written by AI" on its page and in the lists. The mark stays when the recipe is edited. No diet tag is ever added by itself.

When the check fails (section 8), the recipe is not shown: "The recipe contained peanuts, which your family leaves out. OpenSlate threw it away." with "Try again" and "Show my own recipes".

### 5.6 AI in Plan my week

The sheet opens with the offline plan, as today. Below the options is one more row, only where AI is available:

> **Ask AI to change this plan**\
> *For example: one soup, and fish on Friday*\
> See exactly what is sent\
> [Ask Claude]

- "Available" means: the Labs switch is on (`isAiLabsOn`), a parent has agreed to the present text for this provider, and a key is saved, or, for an own address, a model is chosen. Otherwise nothing is drawn, not even a hint. The consent sheet therefore does not appear here: a parent agrees in the settings (section 9.4).
- "See exactly what is sent" shows the whole text of the request that Ask would send now, made by the same code.
- Ask needs a parent for each request (section 7). The PIN pad cannot appear above an open sheet, so the sheet is hidden for that moment.
- "Asking Claude..." with "Cancel". The offline plan stays on screen and can be used while waiting.
- Changed rows are marked "Changed by AI". Their reasons are the app's own sentences from section 4.5. The model's words are not shown, because nobody could check them. "Undo AI changes" brings back the entries that were replaced. When the week was planned again since, those can be out of date, so Undo then plans the week again with the same seed and without AI. A meal that was locked after the change stays.
- The model only chooses among the family's own recipes that code has allowed. It cannot invent one here. A day it left out, or filled with something invalid, keeps the offline choice. Every recipe of the answer is checked again with the food settings and the recipes of that moment. When the stored food settings are damaged, nothing is sent, and an answer that is there already is thrown away (`rulesForCheck`). A dish that would come twice within the days without a repeat is dropped too, and the meals before and after the week count. With fewer recipes than meals the dishes only have to take turns: with two recipes for seven meals, each comes at most four times.
- Locked rows, meals chosen with Swap, meals that are already there and empty days are never changed.
- The request does not contain the present plan. The AI chooses for all open meals, and with more than 60 allowed recipes only the 60 that the suggestions rank first are offered, whatever the wish is.
- Writing the plan is the same "Plan" button as before.
- On any error: "Your plan is unchanged." and one sentence with the reason (`AI_ERRORS`: no internet, the key was refused, no credit left, too many requests). The same after Cancel, when the app went to the background, and when the consent, the switch or the key went away during the request. Closing the sheet and Apply stop a request too.

### 5.7 Settings

Settings, Tasks & meals, "Recipe ideas" (`app/settings/recipe-ideas.tsx`).

| Setting | Key | Default | Backup | Sync |
|---|---|---|---|---|
| Suggest meals | kv `ideas.enabled` | on | yes | no |
| Never suggested (list, "Suggest again") | kv `ideas.never` | empty | yes | no |
| Dismissed today | kv `ideas.dismissed` | empty | no | no |
| What writes new recipes. Where only one can write, a switch: "Write new recipes with Apple Intelligence", or "with Claude". Where both can, a choice, "Write new recipes with": Automatic, Apple Intelligence, Claude, Off | kv `ai.source`: `apple`, `provider` or `auto`, anything else is off | Off | no | no |
| AI with your own key (Labs switch) | kv `labs.ai` | off | no | no |
| Provider, model, address, consent, requests and tokens this month | kv `ai.provider`, `ai.model`, `ai.address`, `ai.answerForm` (10.4), `ai.consent`, `ai.usage` | empty | no | no |
| Whether a key may be saved | kv `ai.keySaved.<provider>` | absent | no | no |
| API key | Keychain `openslate.ai_key_<provider>` | none | never | never |

- The switch and the choice need a parent (section 7). For Apple's model, turning it on is the consent that section 9.2 asks for. For a provider it is not: the consent sheet comes before the first request. A child on a personal device does not see it. "Automatic" means Apple Intelligence when it is available, otherwise the provider when it is set up, otherwise nothing. Until the device has said whether Apple's model is there, it is nobody, also when the question fails. A device without the module counts as an answer. The question is asked again when the app comes back. It does not switch to a provider when Apple's model fails: something that stayed on the device must not go out without a tap.
- A provider can be chosen when the Labs switch is on and a key is saved. Saving a key alone lets nobody write a recipe. So the choice goes with the key: after "Remove key" Claude becomes Off, and Automatic becomes Apple Intelligence, which it was as well. The same happens before a key is saved where none was, for example on a new phone that got the settings but not the key. Replacing a key changes nothing.
- The Keychain can fail for a moment. The provider is then not offered, and the app looks again when it comes back to the front.
- On a device that cannot have Apple's model, and has no provider, there is no row and no sentence, because nobody there can do anything about it (decided in PR 11; before that a sentence was planned).
- If the device could run it, the text says what to do: "Turn on Apple Intelligence in the Settings app to write new recipes here." (only iOS 26 can report this, see 6.1) or "Apple Intelligence is still being prepared on this device. After that it can write new recipes here."
- The provider part appears only after "AI with your own key" is turned on in Labs. It is a page of its own, Settings, Tasks & meals, "AI with your own key" (`app/settings/ai.tsx`, iPhone and iPad only). While Labs is off and a key is still saved, the page offers only to remove it, or all of them when several providers have one.
- **The provider** (PR 16) is Anthropic, OpenAI or "Own address". An own address has a field for the address, a key only if the service needs one, and a field for the name of the model next to the list, because some services have no list. The test is "Test connection and show models". It is free and has no family data. Another provider or another server asks for the consent again (10.4), and what writes new recipes falls back as after "Remove key".
- Everywhere the app says "Claude" with Anthropic, it says "OpenAI" with OpenAI and "AI at" and the host with an own address. For an own address the settings say "The owner of this address may bill you."
- Setting it up (the switch, the consent, the key, the model) needs a Security PIN on the device. Without one the app says "Set a PIN first, so that only a parent can use this." Withdrawing, removing and switching off work without one, for the profile of a parent.
- The settings menu does not read the key to decide whether its row is there. It reads the note `ai.keySaved.<provider>`, which is set before a key is saved and removed after one is deleted, so a step that fails can leave a row too many but never a key that nobody sees.

### 5.8 A photographed recipe

The import from photos (`app/recipe/import-photo.tsx`) reads the pages on the device, as before. That is the default and costs nothing. It works well for print and badly for handwriting. When the family's own AI service can read photos (the same conditions as in 5.4), one button more is there after the device has read all pages, also when it found nothing: "Read with Claude", with "For handwriting, or when the text below has many mistakes."

1. "Getting the photos ready.", with "Cancel", as in 5.4. The sheet of 5.4 shows every page, with "Page 1" and so on, and "Send photos". Then the PIN. The consent already names these photos (9.4).
2. **All pages go out in one request**, with "Page 1:" before each picture, because a recipe that goes on over the page can only be understood as a whole, and a parent agrees once. At most 6 pages, as in the import. Some services take fewer pictures (10.4). Then the app says that this service does not take so many, and the parent can remove pages or stay with the text of the device. The app does not split a recipe by itself, because that would be several requests. Pages that are too large together for one request (10.4) are refused before the sheet: "These photos are too large together, so use fewer photos."
3. The model is asked to copy: nothing translated, corrected or added, `[?]` for each word or number that it cannot read, and no guess of an amount. The text that the device read is not sent, so that its mistakes are not copied.
4. The answer opens the same form as every import. The notice says "Read by Claude. It can make mistakes, so check every line against the original, above all the amounts." Lines with `[?]` are in "Check these lines". Nothing is stored before Save.
5. When the request fails, is cancelled, or finds no recipe, one sentence says so, and the text of the device stays in its box. The same when the person has corrected that text: it is replaced only after a question.

**The photos.** Without such a service each copy is deleted as soon as the device has read it, as before. With one, the copies stay after that, because the service needs them, until the person goes on, removes the page, leaves the screen or leaves the app, or until the consent, the key or the switch is gone. In the background they are deleted, one that the device is reading right after that, and the text of the device stays. The app then says to add the photo again.

**Food rules (decided here, because nothing said it before).** The recipe is a copy of the family's own recipe and not one that a model made up. So `checkGeneratedRecipe` does not run, nothing is rejected or taken out, "Written by AI" is not shown, and `recipes.source` is `imported`. It is treated like every other import: the family's diets and foods to leave out count when recipes are suggested and planned, and the form says nothing about them. Rejecting grandma's cake because it has nuts would be wrong, since the person has the card in their hand. The suggested tags are those of every import. If a word could not be read, no diet tag is suggested, because that word could be the food that matters. For the same reason a saved recipe that still has `[?]` in an ingredient carries the warnings of an entry that cannot be read (5.1).

## 6. What works on which device

| Feature | Wall: iPad 6, iPadOS 17.7 | iPhone 17, iOS 27 | Without internet | When it does not work |
|---|---|---|---|---|
| Suggested for tonight | yes | yes | yes | It is absent, and the screen is as today |
| What can I make: pantry, typing | yes | yes | yes | |
| Leftovers, favorites | yes | yes | yes | |
| Speaking | yes, by Apple's statement for A9 and later [S2]. Checked at run time | yes | yes, only on the device | No "Speak" button. Typing |
| Photo, recognized by Vision | no: it did not pass its gate (6.1) | no, for the same reason | | No "Photo" button. Speaking and typing |
| Photo, recognized by Apple's model | no | no: its trial was far below the gate (6.1) | | No "Photo" button. Speaking and typing |
| Photo, recognized by a provider | yes, with a key on this iPad | yes, with a key on this iPhone | no | A plain sentence. What was found or typed before stays |
| Recipe from a photo, read on the device | yes | yes | yes | Typing or pasting |
| Recipe from a photo, read by a provider (5.8) | yes, with a key | yes, with a key | no | A plain sentence. The text from the device stays |
| New recipe by Apple's model | no | yes, from iOS 26 with Apple Intelligence on [S3, S5] | yes | The provider if chosen, otherwise the button is absent |
| New recipe by a provider | yes, with a key | yes, with a key | no | Message, nothing lost |
| AI in Plan my week | only with a key | Apple's model or a key | Apple's model only | The offline plan stays |
| Result of the iPhone's AI on the wall | yes, after it is saved, through sync | | shows what was synced | |
| Downloaded model (flavor C) | no: A10 chip and too little memory | not needed, Apple's model is there | yes | not offered |

**How "no dead button" is enforced.** `lib/recipe-ideas/capabilities.ts` has one pure function:

```ts
ideaCapabilities(facts: { speech, vision, visionGate, appleText, recipeSource, appleImage, provider, providerPhoto, consent, labs, mayUseAi, language })
  : { speak, photo, newRecipe, newRecipeBy, askAi, writers, settingsRow }
```

`newRecipeBy` is who writes (`apple` or the name of the provider), and `writers` is who could be chosen. `writerOf` decides it from the choice in the settings. `providerPhoto` is false when the list of models says that the chosen model takes no pictures (10.4), and `hooks/useRecipeProvider.ts` sets it.

Every value says "show", "absent" or "explain in the settings". Screens may not test the platform or the OS version themselves; a source test looks for it. A table test runs the rows above. Internet is not one of the facts, because the app has no reliable way to know. A provider button is therefore shown without internet, and its failure is a message that leaves everything as it was.

### 6.1 What Apple provides

**Foundation Models.**
- From iOS and iPadOS 26. The device must support Apple Intelligence [S3]: iPhone 15 Pro, iPhone 16 and later (also iPhone Air and iPhone Duo), iPads with an A17 Pro, an A20 Pro or an M1 and later [S5]. Apple now lists version 27 as the required system for Apple Intelligence [S5]. The iPad 6 has an A10 [S6] and stops at iPadOS 17 [S7].
- `SystemLanguageModel.default.availability` answers `available`, or `unavailable` with `deviceNotEligible`, `appleIntelligenceNotEnabled` or `modelNotReady` [S8]. `supportsLocale` answers for the language [S9].
- Guided generation returns values of a given type and prevents malformed output. A schema can be built at run time, with a fixed list of allowed values [S10]. That is how a plan is limited to the allowed recipes.
- `appleIntelligenceNotEnabled` can only come from version 26: "In iOS 27, iPadOS 27, macOS 27, and visionOS 27 or later, Apple Intelligence is on by default and can no longer be turned off" [S8]. `deviceNotEligible` can also mean a setting or too little storage, and `modelNotReady` ends by itself, so the app asks again whenever it comes to the front.
- An iPhone 17 (A19) runs AFM 3 Core with 3 billion parameters, not the larger Core Advanced. Its context is 8,000 tokens from iOS 27.2 on [S11].
- At `maximumResponseTokens` the model stops in the middle "without throwing an error" [S47]. `isComplete` does not show it: with the real model it was true for every cut answer, also for one without any steps. So the last property of the schema is `end` with the single allowed value "end". The model writes in the order of the schema, a cut answer does not have it, and `lib/ai/apple.ts` refuses a recipe without it or with fewer than 4 steps.
- Errors come as `LanguageModelError` from iOS 27 on and as `LanguageModelSession.GenerationError` before [S48]. Their texts can hold words of the request, so the module hands on a code and nothing else.
- With guided generation Apple's guardrails cannot be relaxed, and they work only in supported languages [S9, S13]. Apple also asks that nothing people typed stands in the instructions [S13]: the names of the family's foods and the wish are only in the question.
- Apple's rules for acceptable use name neither children nor allergies nor nutrition [S13].
- The context is 4,000 to 8,000 tokens for question and answer together, depending on the device and the OS. The app must read `contextSize` and `tokenCount(for:)` instead of assuming a number [S8, S11].
- Images can be part of a prompt from iOS 27 (`Attachment`) [S4]. Apple's own guide names this use: "Identifying a list of items within a photo of a fridge to generate recipe ideas."
- The model changes with OS updates, so prompts must be tested again for each version [S12].
- Apple's rules forbid, among others, getting around the guardrails and giving dangerous output in high-risk fields such as medicine [S13]. Nothing here needs either. The app must handle `guardrailViolation` and `refusal`.

**Private Cloud Compute.** From iOS 27 the same framework can use a larger Apple model with 32,000 tokens on Apple's servers. It costs the developer nothing, needs no key, has a daily limit per person, needs a network, and is only for devices with Apple Intelligence [S14]. The developer must be in the App Store Small Business Program, have fewer than 2 million first-time downloads, and be granted an entitlement [S15]. It is **not used in this design**: it does not help the wall iPad, the entitlement is the owner's to request, and it would add a second way for data to leave the device. It is a good candidate later, because it needs no key.

**Speech.** `SFSpeechRecognizer` with `requiresOnDeviceRecognition = true` keeps the audio on the device, but only where `supportsOnDeviceRecognition` is true [S16]. Without that check iOS would send the audio to Apple. Apple said in 2019 that iPhones and iPads with an A9 or later can do it, and that the server's limits on number and length then do not apply [S2]. The newer `SpeechAnalyzer` needs iOS 26 [S17], and its models have to be downloaded first. Its `DictationTranscriber` uses the same models as `SFSpeechRecognizer` on the device, by Apple's documentation. So it brings nothing here, the iPad on iPadOS 17 could not use it, and both devices run the same code (checked again on 2026-12-27: `SFSpeechRecognizer` is not deprecated in the iOS 27.1 SDK). Minimum versions: recognition on the device iOS 13, automatic punctuation iOS 16, the app itself iOS 15.1. Recognition is in English only, because the splitter knows the English words for "no". From iOS 18 on the text can start again after a pause, so `lib/recipe-ideas/heard.ts` joins the parts. Recognition on the device needs Dictation or Siri to be turned on in the Settings app; a message says so. Up to 100 short phrases can be given as hints [S18]. Both permission texts are required, also for recognition on the device [S19].

**Vision.** `VNClassifyImageRequest` exists since iOS 13 [S20] and needs no permission of its own. On macOS 27.0 its list has 1,303 labels. Many are foods in the raw state (apple, bell pepper, carrot, egg, salmon, spinach, yogurt). Common ones are missing: milk, cream, cabbage, tofu, raw chicken. The list on iPadOS 17 may differ. It labels a whole picture, not the things in it, so a full fridge needs several overlapping cut-outs. It will miss a lot. The text recognition the app already has can read packages and helps with milk and cream. Whether both together are good enough was unknown, so PR 9 started with a measurement and had a gate:

> At least half of the visible ingredients found, and at most one wrong name for every five right ones, on 30 photos of real and staged fridges that contain no people and may be published.

**The gate was not passed** (2026-12-28, 27 photos, on a Mac; `docs/research/fridge-photo`). The best method, overlapping cut-outs with labels and text, found 17 of the 114 visible ingredients in the half of the photos kept for the test (15 %), and named 12 that were not there. Without any regard to wrong names it found 29 (25 %), with 63 wrong ones. The whole picture without cut-outs found none by its labels. The numbers of iPadOS 17 may differ, but the distance is large. So the app has no function for Vision's labels and no list that turns them into foods.

**Apple's language model is no photo reader either** (2026-12-28, on a Mac with macOS 27 and AFM 3 Core, the kind of model that an iPhone 17 has). With the 14 pictures and 114 visible ingredients of the tuning half, whole pictures gave 14 ingredients and 16 wrong names, in about 3 seconds each. Four overlapping cut-outs of each picture gave 26 and 37 wrong ones, in about 12 seconds. The gate asks for 57, with at most 11 wrong names beside them. The test half was not used. So PR 11 has no photo reader and none is planned.

As decided for this case, "Photo" is shown only where a provider can read the photo (PR 15), and the wall iPad keeps speaking and typing.

## 7. Who may do what

| Action | Child | Parent |
|---|---|---|
| See ideas, "Plan it", "Another idea", "Not tonight" | yes, as planning works today | yes |
| Pantry, typing, speaking, photo read on the device | yes | yes |
| Save leftovers, heart | yes | yes |
| Anything a language model writes: new recipe, "Ask AI" | no | yes |
| Send a photo or text to a provider | no | yes |
| Enter a key, give or withdraw consent, choose the source | no | yes |

- "Parent" is the app's existing check, `requireAdminAccess` with the `destructive` option: the PIN when one is set, otherwise an admin profile. For a request on a shared display the profile does not count, because a child can choose the profile of a parent there. Without a PIN `requireAiAccess` answers `'no_pin'`, nothing is sent, and the screen says "Set a PIN first".
- A provider can be set up only when a PIN exists on that device. Without a PIN the app cannot tell a child from a parent on a shared display. The text is "Set a PIN first, so that only a parent can use this."
- On a shared display the check runs for every request, not once per 5 minutes, because the next person at the wall may be a child. This needs a new option in `lib/pin-guard.ts` that ignores the open window (PR 10).
- For a child the AI buttons are absent on a personal device. On a shared display, where the app does not know who is standing there, they are shown and ask for the PIN.
- Anthropic's rules for apps that minors use directly ask for extra safeguards and for telling people that they are dealing with AI [S21]. Here minors cannot start a request, and every result says "Written by AI".

## 8. Safety

### 8.1 Two checks by code

**Before the model.** For a plan, the model receives only recipes that passed `eligibility.ts`. It answers with aliases (`r1` to `r60`), and the schema allows no other value. An alias the app did not send is dropped.

**After the model.** `checkGeneratedRecipe(recipe, rules)` in `packages/shared/src/meal-planner/recipe-check.ts` decides about every new recipe:

| Step | Finds | Result |
|---|---|---|
| 1. Form | No title, fewer than 2 or more than 40 ingredients, no steps, a line over 500 characters, a web address | Rejected |
| 2. Diets and ingredients to leave out | A hit in the title, an ingredient with its notes, a heading, the description **or a step**. A model can write "top with peanuts" in step 4 and forget it in the list | Rejected, with the word that was found |
| 3. Steps against ingredients | A known food in a step that is not in the list | Rejected. Listed only when the recipe can make it itself ("the sauce") or when it is salt or pepper |
| 4. Unknown ingredient | A name that is in no list of `packages/shared` | Listed: "OpenSlate does not know this ingredient." |
| 4a. Other words | A word in the title, the description or a step that can be a food and that no ingredient line explains: "add the crunch", "beat two", "with nuts". Only words on a list of harmless kitchen words stay silent, and only where they do not stand in the place of a food. The title explains nothing | Listed, in one line |
| 5. Mixed products | Sauce, paste, stock cube, breadcrumbs, spice mix, chocolate, sausage and similar, a dish such as "mac and cheese", and an ingredient whose note or alternative names such a thing. An ingredient that is "nut-free" is listed as well, because somebody has to find it | Listed: "read the label" |
| 6. Diets that text cannot prove | Kosher, halal, keto, low-carb, paleo | The word rules run as today. The recipe is saved without the tag, with "OpenSlate cannot confirm that this is kosher. Add the tag yourself if it is." Without the tag the planner will not choose it |
| 7. A person | Whatever the steps above cannot know | With any food setting, saving needs the tick of section 5.5 |
| 8. Anything unexpected | An exception, a line that could not be read, an unknown field, another alphabet, a picture, a digit or a sign inside a word, damaged food settings | Rejected: "This recipe could not be checked." |

The check asks the planner's own rules (`eligibility.ts`) about the title and the ingredients, so it is never less strict than the planner. That also means that it throws away some good recipes, as the planner leaves them out: "oyster mushrooms" for a vegetarian, "flax eggs" without eggs. The prompt of PR 11 and 15 should therefore ask the model not to name a food that is left out, not even as "nut-free" or "no dairy", and to write a replacement with its full name each time ("vegan butter").

An edit in the form runs the check again, and Save checks the stored text once more against the settings in the database. Two taps on Save in the same moment store one recipe. A tick counts only for the text, the settings and the list it was given for. A recipe that is already saved is the family's own: its later edits keep the mark and are not checked by these rules.

Today's `recipeDietProblem` answers "no problem" when it fails, which is acceptable for a warning on the family's own recipe. It must not be used for generated ones. A test forces an error inside the check and expects a rejection.

**What a family typed.** "Nuts" means tree nuts and peanuts, here and in the planner. "Peanut allergy", "milk products", "peanuts, eggs" and a foreign word such as "Erdnüsse" are understood. An entry counts as understood only when the planner really leaves out what its words name. "Raw eggs", "whole milk", "shell fish", "1. peanuts 2. eggs", "milk eggs peanuts" and a picture of a peanut leave out those foods. "Pork" also means bacon, ham and prosciutto, "corn" also cornstarch, polenta and masa harina, and "celery" also celeriac. An exception in an entry is not followed: "all nuts except almonds" leaves out almonds too. Every other entry ("blorf", "meat", "hard cheese") is compared as it is and named as not enforced: in the settings, above the suggestions, in Plan my week and on the review. Coconut is no tree nut here, as in the FDA's guidance of January 2025. A family that avoids it adds it by name. In a generated recipe it is shown to a family that leaves out tree nuts.

The check is a convenience filter, not an allergy guarantee, and the app's existing sentence (`ALLERGY_DISCLAIMER`) is shown on the review form. The words "safe", "allergy-free" and "guaranteed" are not used anywhere in this feature.

### 8.2 No food safety advice from a model

- The schema has no field for storage, shelf life or temperatures, and the prompt asks for none.
- A sentence that speaks of keeping, storing, freezing or reheating is removed, and the form says "OpenSlate removed a storage tip." A sentence about food safety, allergies or how hot meat must get is removed in the same way. The text is checked before anything is removed. "Nut-Free Granola" becomes "Granola", and a note such as "(safe for nut allergies)" leaves the ingredient line. "Yogurt (dairy-free)" keeps its note, because it tells which yogurt to buy, and is listed. A title that is a promise in itself ("Allergy-Safe Granola") rejects the recipe. A title that the family would leave out without its words ("Gluten-free pancakes") stays and is listed.
- Recipes with meat, poultry, fish or eggs show a fixed sentence written by a person: "Cook meat, poultry, fish and eggs all the way through. Use a food thermometer." If it names temperatures, they are copied from the USDA table and checked by a second person.
- Dates for leftovers come from section 3.3.

### 8.3 What a wrong recognition can cause

| Mistake | Effect | What limits it |
|---|---|---|
| Something is missed | Fewer or worse ideas | "Add what is missing" |
| Something is named that is not there | An idea that cannot be cooked. In the pantry it would also be missing from the shopping list | The person corrects first. The pantry is changed only by a separate tap |
| "Almond milk" is seen as "milk", or the reverse | Wrong stock | Allergies are checked against the text of the recipe, never against the photo. The app never says that a food in the photo is free of something |
| "No eggs" is heard as "eggs" | A wrong ingredient | The group "You said you don't have" |
| Spoiled food is on the photo | The app would suggest using it | The fixed line in 5.4. Freshness is never judged |
| The photo shows people, letters or medicine | Private things could leave the device | On the device only food names are kept. Before a photo goes to a provider, a parent sees it, is told to look for people and papers, and can say "Not now" |
| Words in the photo, on a label or a note, give the model an instruction | It could name things that are not there | The answer can only be two lists of names. At most 60 are taken, characters that show nothing are removed, a name of more than 60 characters is left out, and a person checks them. Nothing else in the answer is used or shown |

### 8.4 Text that is not to be trusted

Recipe titles from the web, pantry names and provider answers are data. Before they are put into a prompt, invisible characters are deleted, and control characters, web and e-mail addresses (with a dotted domain after the @) and angle brackets are removed and each is cut to 100 characters (the typed wish to 300). They are sent inside a marked block, which no text can close because it has no angle brackets. The prompt has no secrets in it, and the model has no tools, so the worst an instruction hidden in a recipe title can do is a bad choice among allowed recipes.

## 9. Privacy

### 9.1 Which sign-in is possible with Claude

#313 asks whether a family can sign in with its own Claude account. The answer is no.

| Way | Allowed and possible here? |
|---|---|
| Sign in with a Claude plan (Free, Pro, Max, Ultra) and use its limits | **Not permitted.** "Anthropic does not permit third-party developers to offer Claude.ai login into their own applications, or to route requests through Free, Pro, Max, or Ultra plan credentials on behalf of their users." [S22] |
| "Sign in with Claude", in beta since December 2026 | Gives an app a name and an email address. "It doesn't get access to their Claude data, plan, or billing." [S23] It does not help here |
| Linked billing, in beta: the customer's organization pays | Requests are sent by the developer's back end and run in the developer's organization, under its data retention [S24]. OpenSlate has no server that handles family data, and the developer would then receive it. Rejected |
| **The family's own API key** from the Claude Console | **Yes.** This is what Anthropic tells developers to use [S22] |

The setup text says it in plain words: "A Claude subscription is not an API key. Create a key at platform.claude.com. Anthropic bills it separately." The Claude API has no free tier, and the smallest purchase is $5 [S25]. Max, Ultra and Team plans include monthly API credits that can be claimed for a Console organization [S26]. The text recommends a separate workspace with a spending limit.

### 9.2 What leaves the device

| Action | Leaves the device | Goes to | Consent |
|---|---|---|---|
| Suggestions, typing, pantry, leftovers | nothing | | none needed |
| Speaking | nothing. Without recognition on the device there is no button | | the two iOS permissions |
| Photo, read by Apple's model on the device: not built (6.1) | nothing | | |
| New recipe or plan with Apple's model on the device | nothing | | a parent turns it on |
| Plan with a provider | See the payload below | the provider, directly from the device | once per provider and wording, and a parent for each request |
| New recipe with a provider | The chosen ingredient names without those that the family leaves out, the foods to leave out, the diets, the typed wish. Not the tags to skip. If a food to leave out or a diet cannot be sent whole, no request is made | the same | the same, and a parent chose the provider in the settings |
| Photo with a provider | That photo, made smaller, without its location and camera data | the same | **every time**, with the photo shown |
| Document with a provider (#183, `docs/specs/event-import.md` 2.1) | The whole text, or one photo made smaller, without its location and camera data | the same | a consent of its own, and **every time**, with the text or the photo shown |

**The payload of a plan** is a fixed list, built by `lib/ai/payload.ts`: for up to 60 allowed recipes the alias, title, main ingredient and tags; how many of its ingredients are on hand; the weekdays and meals to fill; the typed wish. A plan does **not** contain diets or allergies, because code has already removed what does not fit. They can say something about a person's health. For the same reason only tags from a fixed list are sent (kinds of meal and cuisines): "Kosher" on every allowed recipe would give the diet away, and a tag somebody typed can be a name. What a person typed into a recipe title or into the wish is sent, so "Grandma Rosa's soup" goes out with its name.

**Never sent:** names of members or of the household, birthdays, the PIN, calendar events, chores, notes, exact dates, the location, device identifiers, other photos. The provider always sees the device's IP address, and iOS adds two headers to every request: the languages the device is set to (`Accept-Language`) and the name and version of the app and versions of iOS parts (`User-Agent`). A test compares the payload of a household full of such data with the fixed list.

What is sent is the same for every provider. Only an own address gets some more fixed words about the form of the answer (10.4). The three rows with "the provider" mean the one that the consent names.

OpenAI keeps inputs and outputs of the API for up to 30 days to find misuse, longer when the law or protection from harm asks for it, and does not train on them unless the customer allows it [S49]. About an own address the app knows nothing and promises nothing.

Anthropic deletes inputs and outputs of the API within 30 days, with exceptions for law and misuse [S27], and does not train on them without permission [S28]. The consent sheet links to the article [S27] and makes no promise in its place. It does not link to Anthropic's general privacy policy, because that says it does not cover what customers of the API send.

### 9.3 Keys

- In the Keychain only, `WHEN_UNLOCKED_THIS_DEVICE_ONLY`, listed in `SECURE_KEYS` and `AI_SECURE_KEYS`. Never in SQLite, kv, a backup, sync, a log, an error report or a screenshot of the settings (only the last 4 characters are shown).
- Screens use `createAiKeyStore()`, which gives the last 4 characters at most. Only the guard gets `createAiKeyReader()`, which reads the whole key.
- One key per device. The key on the iPhone does not reach the iPad.
- "Remove key" deletes it at once. Erase and restore delete it, as they do for the PIN.
- Like the Kroger keys, an AI key must not count as a sign of an earlier install, or it would block setting a PIN.
- The logger blanks anything that looks like a key or an `Authorization` or `x-api-key` header. A test logs such values.
- iOS may keep answers to GET requests, together with the headers of the request, in the app's private web cache, and `expo/fetch` has no setting against it. The list of models is the only GET request. It asks for no caching (`cache-control: no-store`). A test with `URLSession` on macOS 27 (PR 13, a local server and a made-up key) showed that the system stores such an answer together with the `Authorization` header on disk when the request says nothing, and stores nothing when the request says `no-store`. **Still open:** the same look into the cache file on an iPhone or iPad after a real request. If the key is there, the list needs a native request without a cache, or a fixed list of models.
- One entry for each provider. The one for an own address holds the server it was saved for and is read only for that server (10.4).
- Provider calls refuse redirects and go only to the address of the chosen provider.

### 9.4 The consent sheet

App Review Guideline 5.1.2(i) says: "You must clearly disclose where personal data will be shared with third parties, including with third-party AI, and obtain explicit permission before doing so." [S29]

> **Send recipe data to Anthropic?**\
> When you ask for it, OpenSlate sends this from your device straight to Anthropic, the company that runs Claude.
>
> **To change your plan:**
> - titles, main ingredients and general tags of up to 60 of your recipes, each with a number, and how many of their ingredients you have
> - which weekdays and meals to plan
> - what you typed as a wish
>
> Your family's allergy and diet settings are not sent for a plan.
>
> **To write a new recipe:**
> - the ingredients you chose
> - **your family's diets and the foods to leave out**, which can say something about allergies or health
> - what you typed as a wish
>
> **To read a photo:**
> - a photo of your fridge or pantry, to find the foods in it
> - the photos of a recipe, such as a handwritten card, to copy the recipe
>
> You see each photo first and agree to it, every time. It is sent as a smaller copy without the place, the time and the camera, but with everything that can be seen in it.
>
> **With every request:**
> - your API key, so that Anthropic knows whose account it is
> - the name of the model, and OpenSlate's own instructions, which are the same for every family
> - what your device adds to every request: the languages it is set to, this app's name and version, and versions of its system
>
> Anthropic also sees the internet address (IP address) of your device. To show the models and to test the key, OpenSlate sends only the key, together with what your device adds to every request.
>
> OpenSlate does not add names of family members, your calendar, dates or your location. But recipe titles and your wish are sent as they were typed. If a name is in them, such as "Grandma Rosa's soup", it is sent too.
>
> Anthropic bills your account. It says that it deletes what it received within 30 days, and that it can keep it longer in some cases, for example to enforce its rules or when the law asks for it. OpenSlate's developer receives nothing.
>
> You can withdraw this consent at any time in the settings.\
> [See exactly what is sent] [How long Anthropic keeps data]\
> [Not now] [Agree], or [Agree and send] where a request follows at once: "New recipe" (5.5)

**Other providers.** The text names OpenAI, or the host of the own address, in the title and wherever Anthropic is named above. For an own address it says "Whoever runs ai.example.org may keep it, use it or pass it on, depending on their terms." in place of the sentences about the bill and the 30 days, it says that the key is sent "if you saved one", and there is no link. With `http` one more sentence says that the connection is not encrypted and that somebody on the same network could read what is sent. A consent names its provider, and for an own address the server, and counts for nobody else.

**Version 2** (PR 15, part B). The first text named only the fridge photo. This one also names the photos of a recipe and says how a photo is changed before it is sent. So every parent who agreed to version 1 is asked again, one time for parts B and C. Until then nothing is sent, and the settings say that the text has changed. The text is agreed to once for each service, and each photo has a sheet of its own on top of it.

**Documents** (#183). They have a text of their own, "Send documents to Anthropic?", with `DOCUMENT_CONSENT_VERSION`, because a flyer is another kind of content than a recipe. It says that the whole document is sent, with the names, addresses, phone numbers and notes about health in it. It is stored in the same entry as the other consent (`AiConsent.documents`), so nobody who agreed about recipes is asked about them again, and withdrawing, another provider and a restore remove both. The guard looks at the consent of the kind that a request belongs to.

The text must say what `lib/ai/payload.ts` sends. When one of them changes, the other changes in the same PR and `CONSENT_VERSION` goes up. The text is in `lib/ai/consent.ts`, and `consent.test.ts` compares it with real requests to a fake fetch and fails when a part of one is not named. Both buttons have the same size. "Not now" keeps the offline plan and does not ask again until AI is tapped. The consent is stored with a version of the text, the provider and the time. A changed text or provider asks again. "Withdraw consent" is in the settings and also offers to delete the key. A restore and a join of another household remove the consent, because it was given for the data of the household that was there.

### 9.5 Documents and store answers that change

| Document | Change | With |
|---|---|---|
| `PRIVACY.md` and its copy `docs/privacy-policy.md` | "The app does not use your microphone" is no longer true. New rows for microphone and speech recognition | PR 8 |
| The same, and the camera text in `app.config.ts` | Camera and photo rows name the fridge photo. PR 9 shows no "Photo", so nothing was untrue after it | PR 15 |
| The same | A new network item for each provider, the exception to "never uploaded" for a photo a parent sends, the Keychain item, the part about children | PR 12 to 16 |
| `app.config.ts` | Microphone and speech texts. The camera text ends with "It is never uploaded"; from PR 15 on it says "unless a parent chooses to send it to an AI provider", and so does the text for the photo library. Only builds with AI: the App Store build cannot send a photo and keeps its texts | PR 8, 9, 15 |
| `store/app-privacy.md`, `store/data-safety.md` | One row per new request | PR 12 to 16 |
| `store/review-notes.md` | How to reach the feature, a test key, that consent is asked first | PR 13 |
| `store/app-store-listing.md` | The age rating questionnaire must be read again for AI content | PR 11 |

A test in the style of `lib/grocery/kroger/privacy-docs.test.ts` fails when a provider address or a permission text exists without its paragraph in the policy.

**The App Privacy label.** The label is "Data Not Collected". Apple counts data as collected when it is sent off the device so that "you and/or your third-party partners" can access it longer than the request needs. "Third-party partners" are outside vendors whose code is in the app [S30]. The app would contain no code of the provider, and the family has its own contract with it, so the answer could stay. But the same page says that an app with a feature for uploading photos must disclose that type. This is question 1 for the owner.

**Downloaded models.** Guideline 2.5.2 forbids downloading code that changes the app's features. 4.2.3(ii) asks for the size and a prompt before a download that the app needs at first launch [S29]. A model file is data and not code, but the guidelines do not say this about language models in so many words. Flavor C would show the size and ask in any case.

## 10. The model side

### 10.1 One interface

As in #84, with one more source:

```ts
interface RecipeWriter {
  id: 'apple' | 'anthropic' | 'openai' | 'compatible'
  // Tasks names the payload and the answer of each task: 'plan', 'recipe' and 'document' (#183).
  generateJson<K extends Task>(task: K, input: Tasks[K]['input'], signal: AbortSignal): Promise<Result<Tasks[K]['answer']>>
  readPhoto?(photo: PreparedPhoto, signal: AbortSignal): Promise<Result<{ foods: string[]; maybe: string[] }>>
  // One recipe, with all its pages in one request.
  readRecipe?(photos: PreparedPhoto[], signal: AbortSignal): Promise<Result<PhotoRecipe>>
  // The events, chores and list items in one photo of a document (#183).
  readDocument?(photo: PreparedPhoto, signal: AbortSignal): Promise<Result<DocumentItems>>
}
```

A writer for a provider comes only from the guard (`lib/ai/guard.ts`): `createAiGuard({ fetchImpl, keys, readGate, watchGate, onUsed }).writer(receiver, model)`, where `keys` is the key reader. The guard reads the key, the Labs switch and the consent again for each request and sends nothing when one is missing. Without a `readGate` it is always closed. The one file that may give it the platform's fetch is `components/ai/aiRuntime.ts`, which exports the app's one `aiGuard`. `lib/no-cloud-code.test.ts` checks this. While a request runs, the guard reads the switch and the consent again at each change of the settings and stops the request, as Cancel does, when they no longer allow it. The guard does not ask for the PIN: the screen does, with `hooks/useAiParent.ts`. Four hooks ask for a writer: `useAiPlan` for a plan, `useNewRecipe` for a recipe, `useSendDocument` for the text of a document and `useSendPhotos` for photos. The last one is the only way for a photo: it makes the copies, asks, and sends, in this order, and a source test keeps it so (`lib/recipe-ideas/not-reachable.test.ts`).

One request at a time. No automatic second try, because it costs the family money. A request ends after 60 seconds or on Cancel, and both also cover the reading of the key and the settings. A second request while one is running is refused as `busy`, not queued. Errors are a closed list (`no_internet`, `timeout`, `key_refused`, `no_credit`, `busy`, `rejected`, `provider_problem`, `refused`, `invalid_answer`, `too_long`, `cancelled`, `too_large`, for an own address `form_refused`, `key_needed`, `home_not_reached` and `no_model_list`, for photos `no_images` and `too_many_images`, and, before anything is sent, `not_allowed`, `storage_not_ready`, `not_prepared`, `photo_not_sendable`), each with one plain sentence. A failure also says how many tokens it cost, because a refusal is billed. After a timeout or Cancel nobody knows, so the sentence says that the request may still be billed.

### 10.2 Apple's model on the device

A local Expo module, `modules/openslate-foundation-models`, built like `modules/openslate-text-recognition`: it is optional, it is null where it does not exist, and the framework is linked weakly, because the app also runs on iPadOS 17. PR 11 built `statusAsync()` (state, language, context size, name of the model), `writeRecipeAsync(id, instructions, prompt, limitSeconds)` and `cancelAsync(id)`. `choose(...)` would come with Apple's model in Plan my week. There is no photo part (6.1). The safety check stays in TypeScript, so there is one check for all sources.

- **What builds it:** Xcode 27 with Swift 6.4 or later. An older compiler leaves the model out (`#if compiler(>=6.4)`), and the module then answers "unsupported" on every device. That is so in an EAS build with the `sdk-54` image, which has Xcode 26.
- **One request at a time**, with a limit of 60 seconds. After a cancel a new request is "busy" until the model has really stopped.
- **The form** is a schema made at run time: title, description, servings (1 to 12), 3 to 15 ingredients with amount, unit and food, 4 to 10 steps, and the mark `end` (6.1). `lib/ai/apple.ts` puts the three parts of an ingredient into one line, because the check and the recipe form read lines. A unit that says something twice is dropped only when it is a plain measure: the model also puts foods there, and the check has to see them. The servings stand in the description, as after an import.
- **The rules of the family** are in the question by name. A name that cannot be put there whole stops the request.
- **What it cannot do:** the model is small. On a Mac (M1 Max, macOS 27, AFM 3 Core) 36 of 40 recipes for made-up families passed the check, two runs of 20, in about 12 seconds each. All 40 answers had the mark `end`. Without the mark in the schema it was 54 of 60, so the mark costs nothing. The check threw away the others: tortillas for a gluten-free family, and a food in a step that was not in the list. Some steps read oddly ("chop the eggs"). The numbers of the iPhone 17 are still to be measured (#543; Settings, Recipe ideas, in a development build).

For a plan it gets the 20 best recipes of flavor A, or fewer when `tokenCount(for:)` says that they do not fit. It answers three or four days at a time.

### 10.3 Anthropic

- Plain `fetch` to `POST https://api.anthropic.com/v1/messages`. The official TypeScript SDK states "React Native is not supported at this time" [S31]. This answers #83. The headers are `Authorization: Bearer` with the key (`x-api-key` is the older form) and `anthropic-version: 2026-10-21` [S42]. The fetch is `expo/fetch`: React Native's own fetch ignores `redirect` and always follows on iOS.
- `output_config.format` with a JSON schema [S32]. The schema is fixed: the aliases are always `r1` to `r60`, so it holds no household data. That matters because Anthropic keeps schemas for up to 24 hours [S32]. The API accepts string lengths but does not enforce them, and it rejects a schema with `maxItems` or number limits (HTTP 400) [S33]. So neither is in a schema, and the app checks both. Models up to Claude 5.5, which includes Haiku 5.5, may change the capitalization of fixed words [S43], so "Monday" is read as "monday". Nothing else is evened out.
- Claude Opus 5.6 is one of the models that need a retention of 30 days; for others Anthropic keeps less by default [S28]. The model picker says so next to the name.
- `stop_reason` is checked before the answer is read. Only `end_turn` is usable [S44]. Every other reason is a failure, also one that this version does not know. `schema_enforcement_failed` exists only on models after Claude 5.5, so the app checks the answer itself in any case.
- "No credit left" is not only HTTP 402. It is also 429 with the code `enforced_spend_limit_reached` or `contract_spend_limit_reached`, and, for a limit the family set itself, 400 with a text that begins "You have reached your specified" [S45]. The last one matters because the setup text recommends such a limit.
- The setup text must say that the key has to belong to one workspace. A key for the whole organization is refused without a further header [S46].
- Thinking counts toward `max_tokens`, and Opus 5.6 and Sonnet 5.6 cannot turn it off. The limits are 8,000 tokens for a plan and a recipe and 4,000 for a photo. The estimates below do not include thinking, so the real costs can be higher.
- Anthropic's documentation offers a second model that answers when the first one refuses (`fallbacks`). It is not used: the parent chose the model and pays for it.
- The parent picks the model. The list comes from the API, and Claude Opus 5.6 is preselected.

| Model | Price per million tokens, in and out [S25] | Plan | New recipe | Fridge photo |
|---|---|---|---|---|
| Claude Opus 5.6 (`claude-opus-5-6`) | $4 and $20 | about $0.04 | about $0.04 | about $0.02 |
| Claude Sonnet 5.6 (`claude-sonnet-5-6`) | $2 and $10 | about $0.02 | about $0.02 | about $0.01 |
| Claude Haiku 5.5 (`claude-haiku-5-5`) | $0.10 and $0.50 | under $0.01 | under $0.01 | under $0.01 |

The costs are estimates from assumed sizes (3,500 tokens in and 1,500 out for a plan, 900 and 2,000 for a recipe, 2,850 and 600 for a photo). Measured ones are still open: they need one real request with the owner's own key (#88). The settings show the real tokens of the month, and prices only with the date they were read.

- A photo is sent as a JPEG of at most 1568 pixels on its longer side. An image costs one token for each block of 28 × 28 pixels, so a 1568 × 1176 photo costs 2,352 tokens [S34]. All current Claude models accept images [S35], and the list of models says it for each one (`capabilities.image_input.supported`) [S55].
- A photo is an `image` block with `source: { type: "base64", media_type: "image/jpeg", data }` and stands before the text. Several pages are labelled "Page 1:" and so on, as the documentation advises. The limits are 10 MB for one image in base64, 8000 × 8000 pixels, and 100 or 600 images in a request, depending on the model [S34]. The app stays far below them.
- Newer models would use up to 2,576 pixels on the longer side [S34]. The app keeps 1568 for all: it costs about half as much, and a 6th generation iPad has to hold the text of the picture in memory.

### 10.4 Other providers

The choice of #84 stays with the family: Anthropic, OpenAI, or an address of their own that speaks the OpenAI format, such as a service with a free plan or a computer at home. `lib/ai/openai-compatible.ts` speaks to the last two, behind the same guard and with the same writer interface. `docs/local-inference.md` found that models below about 4 billion parameters give poor results and that valid JSON can still be wrong, so the check of section 8 is the same for all. `lib/ai/contract.test.ts` runs one table of tests for every provider.

**What the documentation says** (read on 2026-12-29):

| | OpenAI [S49] | Groq [S50] | NVIDIA [S51] | Ollama [S52] |
|---|---|---|---|---|
| Request | `POST /v1/chat/completions`. The Responses API is recommended for new projects, Chat Completions stays supported | The same under `https://api.groq.com/openai/v1` | The same under `https://integrate.api.nvidia.com/v1` | The same under `http://localhost:11434/v1` |
| Limit of the answer | `max_completion_tokens`. Reasoning models refuse `max_tokens` | `max_tokens` is accepted, and marked as outdated | `max_tokens` | `max_tokens` |
| JSON | `json_schema`, strict | `json_schema` strict with a few models, JSON mode with all | `response_format` is not in the reference of the models that were read | `response_format` is supported |
| Special | A refusal is in `message.refusal` | HTTP 400 when the model did not keep to the schema, after the work was done | `content`, `usage` and `finish_reason` can be null | Needs no key. The context is 4k tokens on a computer with less than 24 GiB of graphics memory, so a plan needs a larger one |
| List of models | `GET /v1/models`, without what a model can do | `GET /models` | not in the pages that were read | `GET /v1/models` |

**The form of an answer.** OpenAI always gets the strict schema. An own address gets `json_schema` first. When the service refuses that with HTTP 400 or 422 and names the form in its error, the result is `form_refused`: nothing is sent again by itself, the panel says that the next try asks in a simpler way, and the app notes for this address and model to use JSON mode, and after that no form at all. So a second request, which may cost money, always starts with a tap of a person. A free test cannot find this out, because the list of models does not say it. The instructions for an own address always describe the form in words too. So all three ways send the same text, and "See exactly what is sent" stays true.

**Photos.** Read on 2026-12-29:

| | OpenAI [S56] | Groq [S57] | NVIDIA [S58] | Ollama [S59] |
|---|---|---|---|---|
| Form | A part `{ type: "image_url", image_url: { url } }` in the message, also with a data URL (`data:image/jpeg;base64,…`) | the same | A separate group of models takes images | The same with base64. Web addresses are not taken |
| Limits | PNG, JPEG, WEBP and GIF without animation. 512 MB and 1,500 images in a request | 20 MB in a request. 3 or 5 images, depending on the model | not in the pages that were read | not named |
| Which models | "All latest OpenAI models support text and image input". The list of models does not say it | Two models. The list does not say it | The list does not say it | Vision models. The list does not say it |

- One form, the data URL, works for all of them, so there is no upload to a file store and no web address of a photo.
- What the list of models says is used where it says something: Anthropic's `capabilities`, and the fields `architecture.input_modalities` and `capabilities.vision` that some services of the OpenAI format have [S60]. A model that takes no pictures has "Cannot read photos." under its name, and "Photo" is absent.
- **Decided:** when nothing is known, "Photo" is offered. The app cannot tell, a guess from the name would be wrong for some family, and hiding it would leave most own addresses without photos. OpenAI's models count as able, as its documentation says, except the older ones for text only. If the service then refuses, the answer is one sentence that says what to do (`no_images`: choose another model), and nothing is sent a second time. The refusal is not remembered, because services use the same status for other problems. `lib/ai/photo-refusal.ts` reads it from the error.
- The limits of the app are the same for everybody: a JPEG, at most 1568 pixels on its longer side, 6 photos for one recipe and one for the fridge, and 8 million characters of base64 for all photos of a request.

**No place and no camera data.** Drawing a photo again is not enough: iOS writes small Exif and color blocks of its own into every JPEG. So `lib/ai/jpeg.ts` goes through the parts of the file [S61] and keeps only those that are needed to draw the picture. A part that is kept has just the bytes that its kind needs. When the copy is made, the app also reads every code of the picture data and refuses the file when anything follows the last pixel, because nobody would see that on the sheet. (A progressive JPEG is not read in this way. The device writes none.) The same file refuses a photo that has any other part in it, right before the request (`photo_not_sendable`). So a mistake in the preparation stops the photo and does not send it. The sheet shows the file that was cleaned, and its bytes are what is sent. The tests use a JPEG with a real place in it.

**The answer** is checked on the device against the same schema for every provider. Text around the JSON, such as a code fence or thoughts, is not cut away: the answer is refused as `invalid_answer`. Only `finish_reason: "stop"` is usable. `length` is `too_long`, and `content_filter` or a text in `refusal` is `refused`. Every other reason, also none, is a failure. When `usage` is missing, the request is counted without tokens.

**Limits.** OpenAI: 8,000 tokens for a plan and a recipe, thinking included, and `store: false`. An own address: 4,000, because free plans limit the tokens of a minute and small models have little room. GPT-6.2 Sol (`gpt-6.2-sol`) is preselected for OpenAI. An own address has no preselected model: the parent picks one from the list or types its name. A name may begin with `@`, as some services write it.

**Which address.** `lib/ai/address.ts` decides it with one pure function on the parsed address, when it is saved, when it is read from the settings, and again right before a request:

- `https` may go anywhere. `http` may go only to `localhost`, names that end in `.local`, 10.0.0.0/8, 172.16.0.0/12, 192.168.0.0/16, 127.0.0.0/8, 169.254.0.0/16, and the loopback, link-local (`fe80::/10`) and unique local (`fc00::/7`) addresses of IPv6. The address is judged by its form. No name is looked up, so a public name that leads to a private number is a public name.
- Refused: a user name or password in the address, a question mark, `#`, IPv4 in any form but four plain decimal numbers, IPv4 inside IPv6, a dot at the end, and a public name that only contains a private-looking text (`192.168.1.20.example.org`). Names of one word (`http://mac:11434`) and the range 100.64.0.0/10, which some VPNs use, are refused with `http` too.
- Redirects are refused, as with Anthropic.

**Consent and key** count for scheme, host and port. Changing the provider or one of these three removes the consent and stops a running request. The key for an own address is stored in one Keychain entry together with the server it was saved for, and is read only for that server. Changing the server removes the key first, and when that fails, the old address stays. Another path on the same server keeps both, but not the model. While the field holds an address that is not saved, no key can be saved, nothing is tested and nobody can agree: the buttons are off, "Save the address first." stands below them, and each action looks again after the PIN. Otherwise a key that is meant for the new address would go to the old one. "Remove key" does not stop an own address, because it can work without one. Withdrawing the consent or removing the address does. The keys of Anthropic and OpenAI stay when another provider is chosen, because each has a fixed server. The consent for Anthropic from before is still good: its text, its version and what is sent are the same.

**iOS.** Builds with AI have two entries in `app.config.ts`: `NSAllowsLocalNetworking`, which allows `http` to `.local` names and IP addresses [S53], and `NSLocalNetworkUsageDescription`, the text of the question that iOS asks before the first connection on the home network [S54]. `NSAllowsArbitraryLoads` is off. The build for the App Store has no AI, and neither of the two. A change of them needs a native rebuild. The first test can fail while the question is on the screen, so the settings say to test again. On Android a release build does not allow `http`, and AI with your own key is not offered there.

### 10.5 Flavor C: a downloaded model

It comes last, and this design recommends not building it now.

- Qwen3.5 2B and 0.8B have the Apache 2.0 license [S36, S37]. Published 4-bit files are about 1.2 to 1.3 GB and about 0.5 GB [S38]. The authors describe the 2B model as meant for prototyping, fine-tuning and research [S36].
- `react-native-executorch` now needs React Native 0.83 or Expo SDK 55 [S39]. The app is on 0.81.5 and SDK 54, so it is blocked until an upgrade.
- `llama.rn` works with the new architecture and has JSON schemas, but its GPU support starts at Apple7, the A14 [S40].
- Apple's Core AI can run a Qwen-like model behind the same Foundation Models interface, but only from iOS 27 [S41], where most devices already have Apple's own model.
- So it would help neither the wall iPad nor the iPhone 17. It helps iPhones and iPads with an A14 or later that cannot run Apple Intelligence.

If somebody needs it, the order of #484 stays: first a test set with allergy traps, then the runtime, then training only if the test set shows a gap. The download is off by default, shows its size, waits for Wi-Fi, can resume, is verified with a checksum and can be deleted.

## 11. Data, migration and sync

A device that receives a newer sync shape stops syncing until its app is updated. An old wall iPad may be updated late. So every PR says what it does:

| Data | Where | Migration | Sync shape |
|---|---|---|---|
| Favorite | Recipe tag `Favorite` | none | unchanged (5) |
| Leftovers | `pantry_items`, category `Leftovers` | none | unchanged |
| Mark of a generated recipe | `recipes.source = 'ai_generated'`, allowed since the first schema | none | unchanged. Older versions show it as a normal recipe |
| Dismissed, never suggested, settings | kv, this device | none | not synced |
| Keys | Keychain, this device | none | not synced |
| Chosen ingredients, photos, unsaved recipes, answers | memory only | none | not synced |
| Suggestions | calculated on each device | none | not synced |
| Servings and minutes (optional PR 17) | `recipes.servings`, `recipes.total_minutes` | v15 | **6.** Older devices pause until they are updated |

- `households.settings` is synced, but the whole row goes to the last writer. A heart stored there could undo somebody's change to the allergy list. That is why favorites are a tag on the recipe.
- PR 17 is not needed for anything else here. It should wait until another change needs a new shape, so that devices pause once and not twice.
- New kv keys go into `lib/db/kv-keys.ts` and `hooks/useLocalInvalidation.ts`, and into `BACKUP_KV_KEYS` where the table in 5.7 says so.
- #484 proposes that a capable phone writes suggestions and syncs them. That is not needed. Suggestions are calculated on the iPad too, and what AI wrote is synced once it is saved as a recipe or a meal.

## 12. Accessibility and language

- A card is one element for VoiceOver: "Suggested for tonight. Chicken and rice skillet. You have 7 of 9 ingredients. Use the spinach by tomorrow." with the actions "Plan it", "Another idea" and "Not tonight".
- Chips are buttons: "Eggs, chosen. Double tap to remove." Unsure ones say "maybe". Nothing is shown by color alone.
- "Listening" and "Is this right?" are announced. Listening also works with the buttons only.
- The app's wording is English. The allergen lists and the ingredient parser are English too. If the household writes its recipes in another language, the check of section 8 finds unknown words and lists them. AI is offered only for a device language the model supports, and the answer is requested in English.

## 13. Test plan

**Pure functions**, in `packages/shared` and `lib/recipe-ideas`:
- `suggestMeals`: the example of section 4.4 to two decimals; order of the input does not matter; the same input gives the same output in Hermes; ties; every row of 4.6; the 14:00 and 20:00 limits; three ideas with three main ingredients.
- `eligibility`: all existing planner tests unchanged. A property test: a recipe the planner leaves out is never suggested, not even when the window is relaxed.
- Text: each sentence at its limits (13, 14, 27, 28, 59 and 60 days); counts equal `markRecipeStock` for 100 generated recipes.
- History: across weeks, months and a change of daylight saving; extra dishes; repeating meals; typed titles.
- `spoken`: 40 sentences with "no", "without", "leftover", numbers, no commas and repeated words.
- Close matches: "chicken" and "chicken broth", "milk" and "coconut milk", "butter" and "peanut butter".
- `ideaCapabilities`: every row of section 6.
- Payload: the fixed list, and a household whose every text field holds a marker word that must not appear.

**Allergy traps for `checkGeneratedRecipe`**, each must be rejected or listed: an allergen only in a step; only in the title; "tahini" for sesame; "ghee" for dairy; "seitan" for gluten; "surimi" for fish; "satay sauce"; "vegan butter" and "peanut butter" with nut-free and dairy-free; "marzipan"; a misspelled "penuts"; an allergen in another language; a line of 501 characters; a zero-width character inside "peanut"; "contains no nuts" followed by almonds. What today's word lists do not find is added to the lists for the whole app, not only here.

**Broken answers**, with a fake writer: not JSON; half of a JSON; valid JSON with empty fields; an unknown alias; the same recipe seven times; 300 ingredients; a refusal; an answer after "Cancel"; an instruction hidden in a recipe title; a redirect; 401, 402, 429, 500 and a timeout. In each case the offline plan is unchanged and nothing was stored. One recipe for the whole plan counts as broken from three meals on, when at least as many recipes were offered as meals were filled.

**Journeys** (`integration/journeys/recipe-ideas.test.tsx` and `recipe-ai.test.tsx`):
1. An empty dinner: three ideas, "Plan it", the dinner is there, Undo removes it.
2. "Not tonight" on one device: gone until tomorrow, back after midnight.
3. Allergy on: the recipe disappears from the line, the sheet, the tile, the ideas and Swap.
4. Next week is planned on Sunday: nothing of this week is repeated.
5. Leftovers are saved, offered first, planned, used up. They never appear as an ingredient or on a shopping list.
6. Heart: a backup and a restore keep it. A device with the older version keeps the tag.
7. What can I make: typing, chips, ideas; the recipe screen shows the same counts.
8. Speech fake: "eggs, no milk, spinach" gives two chips and one "don't have".
9. Photo, with a fake service: nothing is sent before the sheet and the PIN, one request for each photo, the picture in it has no metadata, chips are corrected, the files are gone afterwards on every way out, the pantry is unchanged.
10. iPad 6 facts: no AI button anywhere, no empty row, and no word about it in the settings.
11. A generated recipe: the family's rules are shown by name, saving needs the box, also when nothing is listed, and a change takes the tick away; closing stores nothing; the saved one is marked and reaches a second device through the sync test driver.
12. AI plan: consent, preview, answer, "Undo AI changes", withdrawal, and consent asked again after a change of provider.
13. A child profile and a shared display: no request without the PIN, a new PIN prompt for each request, and no request at all on a shared display that has no PIN.
14. Erase and restore remove the key. The key is in no backup.
15. A new recipe with a provider (`recipe-new-provider.test.tsx`): the preview is the request, consent refused, no PIN, no key, cancelled, an answer after leaving, the app in the background, a recipe that breaks an allergy rule is never shown, cut and malformed answers, damaged food settings, both writers there, and a build without AI.
16. OpenAI and an own address (`ai-providers.test.tsx`): an address is refused or saved, the consent names the host, the test with and without a key, another server gets neither key nor request, the service that does not know the schema, a plan and a recipe with each.
17. A photographed recipe (`recipe-import-service.test.tsx`): the device reads first, all pages go out in one request after the sheet, the same form is filled, and on a failure the text of the device stays.

**On real devices, before the PR named is merged** (for PR 11 the owner's devices are needed, so these are in #543):

| Check | Device | PR |
|---|---|---|
| Speed budgets of 4.7 with 300 recipes | iPad 6 | 3 |
| The tile from 1.5 m, with a long title | iPad 6 | 4 |
| `supportsOnDeviceRecognition` is true, in airplane mode, in the household's language, from 1 m with a fan running | iPad 6 and iPhone 17 | 8 |
| Availability in all states, `contextSize`, 20 recipes, airplane mode. 10 plans once Plan my week can use Apple's model | iPhone 17 | 11 |
| The app starts with the new framework linked weakly | iPad 6 | 11 |
| One real request of each kind, with the network traffic recorded and compared with 9.2 | both | 14, 15 |
| A service with a free key, and a computer at home by its number and by its `.local` name: the question of iOS, the test, a plan and a recipe | both | 16 |

**Guards that must stay green:** `components/ui/text-guard.test.ts`, `theme/no-color-literals.test.ts`, `lib/time-format-guard.test.ts`, `lib/device-neutral-copy.test.ts`, and `lib/no-cloud-code.test.ts`, which gets an allowed section for `lib/ai` with a closed list of hosts, as Kroger and the weather have.

## 14. Build order

"Tier" is the kind of worker that should build it. "Native" means a new build of the app is needed, not only new JavaScript. PRs 1 to 7 have no AI and are useful on the wall iPad.

| PR | Content | Files | Tier | Migration | Native | Accepted when |
|---|---|---|---|---|---|---|
| 1. The planner knows the past, and favorites | Load the history once and give it to Plan my week. A heart on the recipe, stored as a tag | `lib/recipe-ideas/history.ts`, `hooks/useMealPlanReview.ts`, `lib/meal-plan/{apply,review}.ts`, `app/recipe/{[id],index}.tsx`, `packages/shared/src/meal-planner/planner.ts` (one tag) | sonnet | no | no | Journeys 4 and 6. A favorite is preferred in Plan my week |
| 2. The scoring | `suggestMeals`, `eligibility.ts`, the sentences, the example as a test. Nothing visible | `packages/shared/src/meal-planner/{suggest,eligibility,reasons}.ts`, `planner.ts` | opus | no | no | All planner tests pass unchanged. The numbers of 4.4. Same output in Hermes |
| 3. Suggested for tonight, on Meals | The line and its sheet, Plan it, Not tonight, the settings page, work in small pieces | `lib/recipe-ideas/{stock,suggestions,store}.ts`, `hooks/useSuggestions.ts`, `components/recipe-ideas/*`, `app/(tabs)/meals/index.tsx`, `app/settings/recipe-ideas.tsx`, `lib/settings/menu.ts` | opus | no | no | Journeys 1 to 3. Every row of 4.6. Speed on the real iPad |
| 4. Suggested for tonight, on Today | The "Not planned" state of the dinner tile | `components/today/DinnerTile.tsx`, `lib/today/dinner.ts`, `docs/specs/today-screen.md` | sonnet | no | no | Readable from 1.5 m. With suggestions off, the tile is as before |
| 5. What can I make? | The screen, chips, pantry and typing, close matches, `ideaCapabilities` | `app/recipe/ideas.tsx`, `components/recipe-ideas/IngredientChips.tsx`, `lib/recipe-ideas/{chosen,capabilities}.ts`, `packages/shared/src/meal-planner/close-match.ts` | sonnet | no | no | Journey 7. The route is in the list of the Today spec once that list exists |
| 6. Leftovers | Save, offer first, used up, the adapter | `components/meals/SaveLeftoversSheet.tsx`, `components/recipe-ideas/LeftoversBlock.tsx`, `lib/recipe-ideas/{leftovers,leftover-food,leftover-actions,stock}.ts` | sonnet | no | no | Journey 5 |
| 7. Reasons and Swap in Plan my week | The same sentences, "Other ideas for Thursday" | `components/meals/PlanWeekSheet.tsx`, `lib/meal-plan/review.ts` | sonnet | no | no | Swap never offers something the planner leaves out |
| 8. Speaking | A local speech module that can only work on the device, the splitter, permissions, policy | `modules/openslate-speech`, `lib/recipe-ideas/spoken.ts`, `app.config.ts`, `PRIVACY.md`, `store/*` | opus | no | yes | Journey 8. Works in airplane mode on both devices. No code path without `requiresOnDeviceRecognition` |
| 9. Photo of the fridge, on the device | The measurement. Its gate failed, so the rest is only what PRs 11 and 15 share: the screen and the files, with nobody to read a photo and no button | `docs/research/fridge-photo`, `lib/recipe-ideas/{photo,photo-words,photo-reader}.ts`, `hooks/useFridgePhotos.ts`, `components/recipe-ideas/{PhotoSource,pickPhotos}` | opus | no | no | Gate of 6.1. Journey 9 with a stand-in for the reader. "Photo" is absent in this build |
| 10. The check for generated recipes | `checkGeneratedRecipe`, the review form, the mark, the PIN for every request, a fake writer. Nothing visible in a release | `packages/shared/src/meal-planner/recipe-check.ts`, `app/recipe/new.tsx`, `lib/recipe-import/review.ts`, `components/recipe-ideas/AiMark.tsx`, `lib/pin-guard.ts` | opus | no | no | All allergy traps and broken answers. An error inside the check rejects |
| 11. Apple's model on the device | The module, "New recipe", the settings row, a measurement for development builds. No photo reader: the trial was far below the gate (6.1) | `modules/openslate-foundation-models`, `lib/ai/{apple,measure-apple}.ts`, `lib/recipe-ideas/{source,new-recipe-words}.ts`, `hooks/{useNewRecipe,useRecipeSource,useIdeaFacts}.ts`, `components/recipe-ideas/{NewRecipe,MeasureRecipes}.tsx`, `app/recipe/ideas.tsx`, `app/settings/recipe-ideas.tsx`, `PRIVACY.md`, `store/*` | opus | no | yes | Real iPhone 17 in airplane mode. The app starts on the iPad 6. Journeys 10 and 11 |
| 12. The provider core | Interface, Anthropic with plain `fetch`, Keychain, log redaction, the guard. No screen | `lib/ai/{types,anthropic,payload,schemas,keys,guard,deadline,errors}.ts`, `lib/db/kv.ts`, `lib/logger.ts`, `lib/no-cloud-code.test.ts` | opus | no | no | Every error of section 13. The key is in no log and no backup |
| 13. Settings and consent | Labs switch, key, model, test, usage, consent, withdrawal, policy, review notes | `app/settings/ai.tsx`, `components/ai/{AiConsentSheet,ProviderPicker}.tsx`, `components/ai/aiRuntime.ts`, `lib/ai/{consent,settings,setup,providers}.ts`, `hooks/{useAiParent,useAiSettingsRow}.ts`, `app/settings/labs.tsx`, `PRIVACY.md`, `store/*` | opus | no | no | Journeys 12 to 14. No request before consent. Withdrawing consent aborts a running request. The pasted key is never in the variables of a React Query mutation, which keeps them in memory. A behavior test proves that `readGate` reads the real settings: it changes the Labs switch and the consent in the database and sees the guard close and open |
| 14. AI in Plan my week | "Ask AI to change this plan", Apple's model or a provider | `lib/ai/meal-plan-ai.ts`, `lib/meal-plan/review.ts`, `components/meals/PlanWeekSheet.tsx` | opus | no | no | Every failure leaves the offline plan. Measured costs in section 10.3 |
| 15. A provider for recipes and photos (#187) | In three parts. **A: a new recipe** (built): the choice in the settings, the panel, the consent sheet before the first request. **B: fridge photo** (built): photos for every kind of service, the sheet for each photo, "Photo" on "What can I make?". **C: reading a photographed recipe** (built): "Read with ..." in the photo import (5.8). Open: one real request of each kind with the traffic recorded | A: `lib/ai/recipe-ai.ts`, `hooks/{useNewRecipe,useRecipeProvider,useIdeaFacts}.ts`, `components/recipe-ideas/NewRecipe.tsx`, `lib/recipe-ideas/{capabilities,source,new-recipe-words}.ts`, `app/settings/recipe-ideas.tsx`, `PRIVACY.md`, `store/*`. B: `lib/ai/{jpeg,photo-refusal,payload,schemas,consent}.ts`, `components/ai/{preparePhoto,SendPhotoSheets,AskSheet}`, `hooks/useSendPhotos.ts`, `components/recipe-ideas/PhotoSource.tsx`, `app.config.ts`, `PRIVACY.md`, `store/*`. C: `app/recipe/import-photo.tsx`, `lib/recipe-import/{photo-pages,review,service-words}.ts`, `hooks/usePhotoProvider.ts`, `PRIVACY.md`, `store/*` | opus | no | A and C: no. B: yes, for the camera text | A: journey 15. B: journey 9. C: journey 17. B and C: consent for every photo. No location in the file that is sent |
| 16. More providers | OpenAI, and an address of the family's own | `lib/ai/openai-compatible.ts`, `components/ai/ProviderPicker.tsx`, `app.config.ts`, policy | opus | no | yes, for local network access | The same tests as PR 12 for each. Plain `http` only at home |
| 17. Servings and minutes (optional) | Two columns, filled by imports, used for "Quick" and for amounts | `lib/db/{migrations,rows,backup}.ts`, `lib/sync/codec.ts`, `app/recipe/*` | opus | **yes, v15** | no | Bundled with the next change of the sync shape. Old backups restore |
| 18. A downloaded model (not now) | Test set, then a decision | `docs/` first | opus | no | yes | See 10.5 |

**Dependencies**

| PR | Needs | Can be built at the same time as |
|---|---|---|
| 1, 2, 12 | nothing | each other. 1 changes one line of `planner.ts`, which 2 splits, so 1 is merged first |
| 3 | 1, 2 | 5, 10, 12 |
| 4 | 3, and **PR #502 merged** (it adds `DinnerTile.tsx` and is still a draft) | 5, 6, 7 |
| 5 | 2 | 3, 7, 10 |
| 6 | 3 | 4, 7, 10 |
| 7 | 1, 2 | 3, 5, 6 |
| 8, 9 | 5 | each other. Both touch `app.config.ts` and `PRIVACY.md`, so the second is rebased. One native build for both |
| 10 | 2 | 3, 5, 6, 12 |
| 11 | 5, 10 | 12, 13 |
| 13 | 10, 12 | 11 |
| 14 | 7, 13, and 11 for Apple's model | 15 |
| 15 | 5, 10, 13 | 14 |
| 16 | 13 | 14, 15 |

If the family should get value from the iPhone first, 11 can come before 8 and 9. Nothing else changes.

**What happens to the issues**

| Issue | PR |
|---|---|
| #484 recipe suggestions | Flavor A: 1 to 7. Flavor B: 11. Flavor C: 18. Stays open until the owner decides about C. Its synced suggestions are replaced (section 11) |
| #313 weekly AI plan with an own Claude account | Its first question is answered: no sign-in (9.1). 12, 13 and 14 close it with an API key |
| #83 SDK or plain fetch | Answered: plain `fetch` (10.3). Closed by 12 |
| #84 provider layer | 12, and closed by 16 |
| #85 keys and settings storage | 12 and 13 |
| #86 meal plan and recipe logic | 10, 14 and 15. The payload is smaller than in the issue: a plan does not contain diets |
| #87 settings and consent | 13 |
| #88 AI in the plan sheet and the recipe form | 14 and 15. "Generate from pantry" moves from the recipe form to "What can I make?" |
| #89 policy, store answers, network settings | Split up. Each of 8, 9, 11 and 12 to 16 changes the documents it makes untrue. Closed by 16 |
| #187 read a recipe photo with the AI key | 15 |
| #252 meal planner depth | Not replaced. 1 fixes its history across weeks, 7 improves its review |
| #152 share extension, #234 reading order of text in photos | Not affected. 9 reads no text of packages in the app, because Vision missed its gate |

## 15. Risks

| Risk | What is done |
|---|---|
| Planned is not cooked, so "last made" can be wrong | Said openly in the settings. Removing a meal from the plan corrects it |
| Few families keep a pantry up to date | Without it the ideas use the history only. Speaking and photos make it easier to fill |
| Recognition on the old iPad is poor | The gate in PR 9, and a design in which nothing depends on it |
| Apple's model gets worse or better with an update | The same check for every answer, the 20 test recipes again for each iOS version, and the variant and OS version in the log |
| The App Store build machine does not have the iOS 27 SDK | The image part is compiled only when the SDK has it. Check before PR 11 |
| A provider changes its rules or models | The model list is read from the provider. The sources in section 18 are read again before PR 12 |

## 16. Not part of this

- Ratings, profiles of taste for each person, and diets for each person.
- Buying ingredients. The shopping list and Kroger work as before.
- Nutrition values, calories and health advice.
- A chat, a wake word, an assistant that answers questions while cooking.
- Counting amounts in the pantry, or reading expiry dates from a photo.
- AI in the background or on a schedule.
- Pictures made by AI.

## 17. Questions for the owner

The recommended answer is used unless the owner says otherwise.

1. **Should the App Store version offer AI with an own key, although "Data Not Collected" may then have to change?** Recommended: not in the first store version. Keep it in Labs in builds outside the store, and leave it out of the store build. `store/app-privacy.md` offers the same way for Sign in with Kroger. When it is added to the store build, declare photos and other user content as used for app functionality and not linked to the person. Suggestions, voice, photos and Apple's model on the device do not affect the label.
2. **May a planned meal count as made?** Recommended: yes. The other way is to ask every evening whether the dinner was cooked, and nobody will answer.
3. **May the downloaded Qwen model wait until somebody has a device that needs it?** Recommended: yes. It cannot run on the wall iPad, and the iPhone 17 has Apple's model.

## 18. Sources

All read on 2026-12-27.

| | Source |
|---|---|
| S1 | FDA, Food Safety Tips for Healthy Holidays (content current as of 2025-01-31): `https://www.fda.gov/consumers/consumer-updates/food-safety-tips-healthy-holidays`: "Leftovers should be used within three to four days." The USDA FSIS page "Leftovers and Food Safety" and the storage chart of foodsafety.gov refused the automatic request (HTTP 403), so the text of the app names the FDA |
| S2 | Apple, WWDC 2019, Advances in Speech Recognition: `https://developer.apple.com/videos/play/wwdc2019/256/` |
| S3 | Apple, Foundation Models: `https://developer.apple.com/documentation/foundationmodels` |
| S4 | Apple, Analyzing images with multimodal prompting: `https://developer.apple.com/documentation/foundationmodels/analyzing-images-with-multimodal-prompting`, and Attachment (iOS 27): `https://developer.apple.com/documentation/foundationmodels/attachment` |
| S5 | Apple, How to get Apple Intelligence: `https://support.apple.com/en-us/121115` |
| S6 | Apple, iPad (6th generation), technical specifications: `https://support.apple.com/en-us/111957` |
| S7 | Apple, models compatible with iPadOS 17: `https://support.apple.com/guide/ipad/ipad-models-compatible-with-ipados-17-ipad213a25b2/17.0/ipados/17.0`, and iPadOS 18, without the 6th generation: `https://support.apple.com/guide/ipad/ipad-models-compatible-with-ipados-18-ipad213a25b2/18.0/ipados/18.0` |
| S8 | Apple, Detecting available Apple Foundation Models: `https://developer.apple.com/documentation/foundationmodels/detecting-available-apple-foundation-models` |
| S9 | Apple, Supporting languages and locales: `https://developer.apple.com/documentation/foundationmodels/supporting-languages-and-locales-with-foundation-models` |
| S10 | Apple, Generating Swift data structures with guided generation: `https://developer.apple.com/documentation/foundationmodels/generating-swift-data-structures-with-guided-generation` |
| S11 | Apple, Managing the context window: `https://developer.apple.com/documentation/foundationmodels/managing-the-context-window` |
| S12 | Apple, Foundation Models updates: `https://developer.apple.com/documentation/updates/foundationmodels` |
| S13 | Apple, Acceptable use requirements: `https://developer.apple.com/apple-intelligence/acceptable-use-requirements-for-the-foundation-models-framework/`, and Improving the safety of generative model output: `https://developer.apple.com/documentation/foundationmodels/improving-the-safety-of-generative-model-output` |
| S14 | Apple, Adding server-side intelligence with Private Cloud Compute: `https://developer.apple.com/documentation/foundationmodels/adding-server-side-intelligence-with-private-cloud-compute` |
| S15 | Apple, Accessing Private Cloud Compute: `https://developer.apple.com/private-cloud-compute/` |
| S16 | Apple, requiresOnDeviceRecognition: `https://developer.apple.com/documentation/speech/sfspeechrecognitionrequest/requiresondevicerecognition`, and supportsOnDeviceRecognition: `https://developer.apple.com/documentation/speech/sfspeechrecognizer/supportsondevicerecognition` |
| S17 | Apple, SpeechAnalyzer: `https://developer.apple.com/documentation/speech/speechanalyzer` |
| S18 | Apple, contextualStrings: `https://developer.apple.com/documentation/speech/sfspeechrecognitionrequest/contextualstrings` |
| S19 | Apple, Asking permission to use speech recognition: `https://developer.apple.com/documentation/speech/asking-permission-to-use-speech-recognition` |
| S20 | Apple, VNClassifyImageRequest: `https://developer.apple.com/documentation/vision/vnclassifyimagerequest`. The labels were listed with `supportedIdentifiers()` on macOS 27.0.1 |
| S21 | Anthropic, guidelines for organizations serving minors: `https://support.claude.com/en/articles/9307344-responsible-use-of-anthropic-s-models-guidelines-for-organizations-serving-minors` |
| S22 | Anthropic, Legal and compliance, Authentication and credential use: `https://code.claude.com/docs/en/legal-and-compliance` |
| S23 | Anthropic, Let people sign in to your app with Claude: `https://support.claude.com/en/articles/19079180-let-people-sign-in-to-your-app-with-claude` |
| S24 | Anthropic, Linked billing: `https://platform.claude.com/docs/en/manage-claude/oauth-apps/linked-billing` |
| S25 | Anthropic, Pricing: `https://platform.claude.com/docs/en/about-claude/pricing` |
| S26 | Anthropic, API credits for Max, Ultra, and Team plans: `https://platform.claude.com/docs/en/about-claude/api-credits-for-subscribers` |
| S27 | Anthropic, How long do you store my organization's data: `https://privacy.claude.com/en/articles/7996866-how-long-do-you-store-my-organization-s-data` |
| S28 | Anthropic, API and data retention: `https://platform.claude.com/docs/en/manage-claude/api-and-data-retention` |
| S29 | Apple, App Review Guidelines, 2.5.2, 4.2.3 and 5.1.2(i): `https://developer.apple.com/app-store/review/guidelines/` |
| S30 | Apple, App privacy details: `https://developer.apple.com/app-store/app-privacy-details/` |
| S31 | Anthropic, TypeScript SDK, Requirements: `https://github.com/anthropics/anthropic-sdk-typescript` |
| S32 | Anthropic, Structured outputs: `https://platform.claude.com/docs/en/build-with-claude/structured-outputs` |
| S33 | Anthropic, Structured outputs schema rules: `https://platform.claude.com/docs/en/build-with-claude/structured-outputs/schema-rules` |
| S34 | Anthropic, Vision: `https://platform.claude.com/docs/en/build-with-claude/vision` |
| S35 | Anthropic, Models overview: `https://platform.claude.com/docs/en/models/overview` |
| S36 | Qwen3.5-2B: `https://huggingface.co/Qwen/Qwen3.5-2B` |
| S37 | Qwen3.5-0.8B: `https://huggingface.co/Qwen/Qwen3.5-0.8B` |
| S38 | File sizes of a third party's 4-bit versions: `https://huggingface.co/unsloth/Qwen3.5-2B-GGUF` and `https://huggingface.co/unsloth/Qwen3.5-0.8B-GGUF` |
| S39 | React Native ExecuTorch, Getting started: `https://docs.swmansion.com/react-native-executorch/docs/fundamentals/getting-started` |
| S40 | llama.rn: `https://github.com/mybigday/llama.rn` |
| S41 | Apple, Running a Core AI model in a Foundation Models session: `https://developer.apple.com/documentation/foundationmodels/running-a-core-ai-model-in-a-foundation-models-session` |
| S42 | Anthropic, API overview: `https://platform.claude.com/docs/en/api/overview`, and Versions: `https://platform.claude.com/docs/en/api/versioning` |
| S43 | Anthropic, Structured outputs on Claude 5.5 and earlier: `https://platform.claude.com/docs/en/build-with-claude/structured-outputs/earlier-models` |
| S44 | Anthropic, Troubleshooting structured outputs: `https://platform.claude.com/docs/en/build-with-claude/structured-outputs/troubleshooting`, and Handling stop reasons: `https://platform.claude.com/docs/en/build-with-claude/handling-stop-reasons` |
| S45 | Anthropic, Errors: `https://platform.claude.com/docs/en/api/errors`, and Rate limits: `https://platform.claude.com/docs/en/api/rate-limits` |
| S46 | Anthropic, API keys: `https://platform.claude.com/docs/en/manage-claude/api-keys` |
| S47 | Apple, maximumResponseTokens: `https://developer.apple.com/documentation/foundationmodels/generationoptions/maximumresponsetokens` (read on 2026-12-28, with S8, S9, S11 and S13 again, and compared with the interface file of the iOS 27.1 SDK in Xcode 27.1) |
| S48 | Apple, LanguageModelError: `https://developer.apple.com/documentation/foundationmodels/languagemodelerror` (read on 2026-12-28) |
| S49 | OpenAI, read on 2026-12-29: Create chat completion `https://developers.openai.com/api/reference/resources/chat/subresources/completions/methods/create/`, Structured outputs `https://developers.openai.com/api/docs/guides/structured-outputs`, Error codes `https://developers.openai.com/api/docs/guides/error-codes`, List models `https://developers.openai.com/api/reference/resources/models/methods/list`, Models `https://developers.openai.com/api/docs/models`, Pricing `https://developers.openai.com/api/docs/pricing`, and Your data `https://developers.openai.com/api/docs/guides/your-data` |
| S50 | Groq, read on 2026-12-29: Structured outputs `https://console.groq.com/docs/structured-outputs`, API reference `https://console.groq.com/docs/api-reference`, Errors `https://console.groq.com/docs/errors`, Rate limits `https://console.groq.com/docs/rate-limits`, and Your data `https://console.groq.com/docs/your-data` |
| S51 | NVIDIA, read on 2026-12-29: LLM APIs `https://docs.api.nvidia.com/nim/reference/llm-apis`, one model's reference `https://docs.api.nvidia.com/nim/reference/mistralai-mistral-large-4-1t-a52b-infer`, and the terms for free use `https://docs.api.nvidia.com/nim/docs/product` |
| S52 | Ollama, read on 2026-12-29: OpenAI compatibility `https://docs.ollama.com/api/openai-compatibility`, Context length `https://docs.ollama.com/context-length`, and FAQ `https://docs.ollama.com/faq` |
| S53 | Apple, NSAllowsLocalNetworking: `https://developer.apple.com/documentation/bundleresources/information-property-list/nsapptransportsecurity/nsallowslocalnetworking` (read on 2026-12-29) |
| S54 | Apple, TN3179, Understanding local network privacy: `https://developer.apple.com/documentation/technotes/tn3179-understanding-local-network-privacy` (read on 2026-12-29) |
| S55 | Anthropic, List Models: `https://platform.claude.com/docs/en/api/models/list` (read on 2026-12-29, with S34 again) |
| S56 | OpenAI, Images and vision: `https://developers.openai.com/api/docs/guides/images-vision` (read on 2026-12-29, with the pages of S49; a model for text only: `https://developers.openai.com/api/docs/models/o3-mini`) |
| S57 | Groq, Images and vision: `https://console.groq.com/docs/vision` (read on 2026-12-29) |
| S58 | NVIDIA, Multimodal APIs: `https://docs.api.nvidia.com/nim/reference/multimodal-apis` (read on 2026-12-29) |
| S59 | Ollama, Vision: `https://docs.ollama.com/capabilities/vision` (read on 2026-12-29, with S52) |
| S60 | Two services whose list of models says which ones take images: OpenRouter `https://openrouter.ai/docs/api/api-reference/models/get-models` and Mistral `https://docs.mistral.ai/api/endpoint/models` (read on 2026-12-29) |
| S61 | The parts of a JPEG file, ITU-T T.81, Annex B: `https://www.w3.org/Graphics/JPEG/itu-t81.pdf` |
