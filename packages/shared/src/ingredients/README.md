# ingredients

Pure TypeScript ingredient parsing, name keys and unit conversion. It has no React Native, DOM or Node imports, so the web app and the Expo app both use it from `@skylite/shared`.

## Parsing: `parseIngredientLine(line)` and `parseRecipeIngredient(stored)`

The parser returns `{ quantity, unit, item, note?, raw, optional?, quantityMax? }` and never throws.

- **Amounts:** integers, decimals (`1.5`, `.5`), fractions (`1/2`), mixed numbers (`1 1/2`, `1-1/2`), unicode fractions (`½`, `1½`) and number words (`one` to `twelve`, `a`, `an`, `half`, `a couple of`). `dozen` multiplies by 12.
  - A comma followed by exactly three digits is a thousands separator (`1,250 g` is 1250 g). A comma followed by one or two digits is a decimal comma (`1,5 kg` is 1.5 kg). So `1,250 kg` is read as 1250 kg, never 1.25 kg.
  - Quantities of 1e9 or more are rejected.
- **Number words** count as an amount only at the start of a line. They are never an amount in a protected name (`half and half`, `five spice powder`, `seven grain bread`...) or when followed by `and`, `or` or `of`.
- **Ranges** (`2-3`, `2 to 3`, `2 or 3`): `quantity` is the lower bound, `quantityMax` is the upper bound, and the range text stays in `note`. The lower bound is what the recipe minimally needs, so pantry coverage uses it.
- **Packs:** `2 (14 oz) cans`, `2 14-oz cans`, `1 can (14 oz)`, `2 x 400g tins` and `14 oz can` are multiplied out (28 oz, 800 g...). The pack text goes to `note`.
- **Compound amounts** add up within one unit family: `1 cup plus 2 tbsp`, `1 lb 4 oz`, `1 cup + 1 tbsp + 1 tsp`. A line that is only an amount (`1 lb and 4 oz`) keeps the amount with an empty `item`.
- **Dual units:** `200g/7oz`, `1kg/2lb 4oz`, `1 tbsp / 15ml` and `1 cup (240ml)` keep the first amount. The alternative, including any compound part, goes to `note`.
- **Vague amounts:** `a little`, `a splash of`, `a knob of`, `a few (sprigs of)`, `some`... give `quantity: null`, and the phrase goes to `note`. `a pinch of`, `a dash of` and `a handful of` are real units, so their quantity is 1.
- **Multipliers:** `2x eggs` and `Eggs x2` are both 2 eggs.
- **List numbers:** `1. 2 cups rice` and `3) 1 onion` drop the list number.
- **What goes to `note`:** the text after the first comma (outside parentheses), the contents of parentheses, prep and size words (chopped, minced, large, melted, packed...), and phrases such as `to taste`, `for serving` and `or margarine`.
- **What stays in `item`:** words that change the product, such as ground, crushed, diced, shredded, grated, dried, cooked, boneless, and fresh before a herb, ginger, a cheese, yeast, pasta or breadcrumbs.
  - `chopped` stays before `tomato`, because chopped tomatoes are the canned product (the UK name for diced tomatoes).
  - For canned goods (a can or tin pack in the line, or in its comma tail), form words such as chopped, sliced, halved and pitted stay too: `1 can sliced peaches`.
- **OCR repair** (`l cup` read as `1 cup`, `1O oz` read as `10 oz`) runs only when you pass `{ ocrRepair: true }`, because `l` is also the litre unit.
- **Stored recipes:** `parseRecipeIngredient` accepts the mobile shape (the whole line in `item`) and the structured web shape (`{ item, quantity, unit }`).

## Section headings: `isSectionHeader(line)`

A recipe list sometimes holds headings (`For the sauce:`, `**Dough**`, `To serve`). They name a group, not an ingredient. `isSectionHeader` is deliberately narrow, because a real ingredient taken for a heading would silently go missing from the shopping list. A line with no digit and at least one letter is a heading only when:

- it has heading markup: `**x**`, `__x__`, `~~x~~`, `# x`, `-- x --`, `=== x ===` (a single bullet, `- Sauce` or `* Sauce`, is not markup); or
- it starts with the word `for` and the rest is plain words (`For the sauce:`, `For frying`), with or without a colon; or
- it is a phrase that is never food: `to serve`, `to garnish`, `for serving`, `optional`, `ingredients`, `dry ingredients`, `assembly`...

So bare `Sauce`, `Dressing`, `Frosting`, `Dough`, `Glaze`, `Icing`, `Crust`, `Batter`, `Marinade`, and `Sauce:`, `Salt:`, `Eggs:`, `Butter:`, `Water:`, `Cheese:` are ingredients. `parseIngredientLine` drops a trailing colon from the item (`Salt:` is item `Salt`). `parseIngredientLine` does not know the context, so it still parses a heading as a line; the meal planner is what sets headings aside (`RecipeCoverage.headings`): they never count for coverage or shopping, but the ingredient exclusion still reads their text.

## Name keys

| Function | Version | Use |
|---|---|---|
| `ingredientStorageKey(name)` | `INGREDIENT_KEY_VERSION.storage` | Identity of a pantry item. `pantry_items.name_key` uses it (through `pantryNameKey`). |
| `normalizeIngredientName(name)` | `INGREDIENT_KEY_VERSION.match` | Match key of a name. |
| `ingredientMatchKey(line)` (alias `ingredientKey`) | `INGREDIENT_KEY_VERSION.match` | Match key of a recipe line: the line is parsed first. |

- **Storage key** is conservative. It folds case, diacritics, punctuation and plurals (a possessive `'s` stays part of its word, so `Reese's Pieces` keys as `reese's piece`), and maps only true synonyms (scallion and green onion, courgette and zucchini, garbanzo and chickpea...). It keeps every word that can change the product. `kosher salt`, `sea salt`, `ground ginger`, `fresh ginger`, `diced tomatoes` and `tomatoes` all have different storage keys.
- **Match key** is aggressive, and is only for matching and grocery merging. It also maps near-equivalents (kosher salt to salt, light brown sugar to brown sugar, double cream to heavy cream), drops prep and size words, and drops a trailing `half`, `piece`, `floret` or `leaf` (so `bay leaves` gives `bay` and `pecan halves` gives `pecan`). It never drops ground, crushed, diced, shredded, grated or dried, nor fresh before a herb, ginger, a cheese, yeast or pasta.

### Pantry coverage rule (P4 #77, P6 #79): `pantryCoversIngredient(pantryName, recipe)`

A pantry item covers a recipe ingredient when either of these holds:

- their storage keys are equal; or
- their match keys are equal AND the recipe item is not more specific than the pantry item. "Not more specific" means every word of the recipe item's storage key also appears in the pantry item's storage key.

For example, `Large eggs` covers `2 eggs` and `Kosher salt` covers `salt`. `Salt` does not cover `kosher salt`, and `Tomatoes` never covers `diced tomatoes` or `chopped tomatoes`.

There are two exceptions, both in the safe direction (the reverse is never assumed):

- A bare pantry spice that is used ground by default (`GROUND_DEFAULT_SPICES`: cumin, cinnamon, paprika, nutmeg, cloves, allspice, turmeric, cardamom, black pepper) covers its ground form. `Cumin` covers `ground cumin` and `Black pepper` covers `freshly ground black pepper`. This never applies to ginger or mustard.
- A bare pantry herb (`FRESH_HERBS`) covers its fresh form: `Parsley` covers `chopped fresh parsley`.

### Stability rule

Storage keys are persisted. Any change that can change a key (the algorithm, a word list or a synonym table) must bump `INGREDIENT_KEY_VERSION` and ship a migration that re-keys `pantry_items`, re-keying by name and then resolving any new UNIQUE collisions. Match keys are not stored, but they are versioned the same way so that a future cache can be invalidated. The golden-key tests in `__tests__/ingredients.test.ts` cover every synonym, not-plural and irregular entry, so they fail when a storage key changes.

## Units: `convertQuantity`, `mergeQuantities`, `addMeasure`, `formatQuantity`

- Volume units (tsp, tbsp, fl oz, cup, pint, quart, gallon, ml, l) convert through ml. Weight units (oz, lb, g, kg) convert through g. Count units (can, clove, pinch...) never convert. `oz` is always weight and `fl oz` is always volume.
- **Merging:** amounts in the same family add up, and the result is in the larger of the two units (1 cup + 2 tbsp = 1.125 cup, shown as "1 1/8 cups"). An unspecified amount is absorbed by the other one. Amounts that cannot be added stay as separate lines. A quantity that is not a finite number above 0 counts as unspecified.
- **Display:** g and ml are whole numbers from 10 up and have one decimal below that. kg and l have up to two decimals. Everything else shows the nearest 1/8, 1/4, 1/3, 3/8, 1/2, 5/8, 2/3, 3/4 or 7/8 below 10, and the nearest 1/2 from 10 up. A positive amount never shows as 0. Quantities of 1e12 or more are not printed, so the output never uses exponent notation.

## Limits

- Only the first 1000 characters of a line (`MAX_LINE_LENGTH`) are parsed, and only the first 1000 characters of a name (`MAX_NAME_LENGTH`) go into a key. `raw` always keeps the whole line.
- Parsing runs in linear time. Every regex is sticky or anchored at the start, none has a quantified class anchored only at the end or a nested quantifier, and trimming is done with character loops. The tests run adversarial inputs at 10 KB and 100 KB, with a limit of 50 ms each.
- The parser recognises English words only. Lines with no name, made only of prep words or symbols, are kept as written.
