/**
 * JSON Schemas for every structured response this app asks a model for.
 *
 * WHY THESE EXIST. Transport was never the hard part of running these prompts
 * against a local model — parsing was. Every call site in lib/ai.ts and
 * lib/grocery.ts does `JSON.parse` on the model's prose and then validates
 * fields by hand. Claude is reliable enough at "return raw JSON only" that the
 * prompt alone carries it. A 4B-parameter local model is not: it wraps output
 * in prose, emits markdown fences it was told not to emit, and trails commas.
 *
 * Every OpenAI-compatible local runtime solves this the same way — by
 * compiling a JSON Schema into a decoding constraint so that malformed JSON is
 * not merely discouraged but *unrepresentable*:
 *
 *   - Ollama         `response_format.json_schema.schema` -> native `format`
 *   - llama.cpp      `response_format` -> GBNF via json_schema_to_grammar
 *   - LM Studio      `response_format.json_schema` (llama.cpp / Outlines)
 *   - vLLM           `response_format` -> xgrammar / outlines / lm-format-enforcer
 *
 * So these schemas are derived from the shapes the code ALREADY validates, not
 * invented alongside them. Where a validator requires a field, the schema marks
 * it required; where a validator accepts anything, the schema stays open. That
 * coupling is the point: it is what stops the schema and the parser drifting
 * apart. `ai-provider.test.ts` asserts the correspondence.
 *
 * WHAT A SCHEMA DOES NOT BUY YOU. Constrained decoding guarantees the response
 * PARSES. It does not guarantee the response is CORRECT — a model that cannot
 * plan seven days of meals will emit seven well-formed days of nonsense, and
 * measurements of constrained decoding find the rate of "schema-valid but
 * wrong" output goes UP when the constraint is applied, because the sampler
 * keeps a model on the rails of a structure it does not understand. See
 * docs/local-inference.md. These schemas remove a failure mode; they do not
 * substitute for model capability.
 *
 * Pure data, no imports, no I/O: usable from the Node server, from a test, and
 * (if it is ever wanted) from the Deno edge function.
 */

/** A JSON Schema plus the name the OpenAI-compatible wire format asks for. */
export interface AiJsonSchema {
  readonly name: string
  readonly schema: Readonly<Record<string, unknown>>
}

/**
 * `{ item, quantity, unit }` — matches `RecipeIngredient` in types/database.ts.
 * All three are non-optional there, so all three are required here.
 */
const RECIPE_INGREDIENT = {
  type: 'object',
  properties: {
    item: { type: 'string' },
    quantity: { type: 'string' },
    unit: { type: 'string' },
  },
  required: ['item', 'quantity', 'unit'],
  additionalProperties: false,
} as const

/**
 * The five fields `generateRecipe` and `parseRecipeFromText` both assert on:
 *
 *   if (!recipe.title || !recipe.description || !Array.isArray(recipe.ingredients)
 *       || !Array.isArray(recipe.instructions) || !Array.isArray(recipe.tags))
 *
 * `minLength: 1` on the two strings mirrors the falsiness check — `title: ""`
 * passes a bare `type: 'string'` schema and then throws in the validator, which
 * would be a schema that certifies a response the code rejects.
 */
const GENERATED_RECIPE_OBJECT = {
  type: 'object',
  properties: {
    title: { type: 'string', minLength: 1 },
    description: { type: 'string', minLength: 1 },
    ingredients: { type: 'array', items: RECIPE_INGREDIENT },
    instructions: { type: 'array', items: { type: 'string' } },
    tags: { type: 'array', items: { type: 'string' } },
  },
  required: ['title', 'description', 'ingredients', 'instructions', 'tags'],
  additionalProperties: false,
} as const

export const GENERATED_RECIPE_SCHEMA: AiJsonSchema = {
  name: 'generated_recipe',
  schema: GENERATED_RECIPE_OBJECT,
}

/**
 * One meal slot. `recipe` is deliberately NOT required: the prompt tells the
 * model to omit it when `isExisting` is true, and `GeneratedMealSlot` types it
 * optional.
 *
 * This is also why these schemas do not set OpenAI's `strict: true` flag —
 * strict mode requires every property to appear in `required`, which would
 * force a `recipe` object onto every existing-recipe reference. The local
 * runtimes this targets all accept plain JSON Schema, and Ollama ignores
 * `strict` outright.
 */
const MEAL_SLOT = {
  type: 'object',
  properties: {
    mealType: { type: 'string', enum: ['breakfast', 'lunch', 'dinner', 'snack'] },
    title: { type: 'string', minLength: 1 },
    isExisting: { type: 'boolean' },
    recipe: GENERATED_RECIPE_OBJECT,
  },
  required: ['mealType', 'title', 'isExisting'],
  additionalProperties: false,
} as const

/**
 * `generateMealPlan` throws unless `plan.days.length === 7`, and the prompt
 * demands exactly 4 meals per day. Pinning `minItems`/`maxItems` turns both of
 * those from a post-hoc rejection — after the tokens were billed and the
 * household's quota slot was spent — into something the sampler cannot violate.
 *
 * This is the single highest-value schema in the file. Meal planning is the
 * most expensive call the app makes (~$0.12-$0.14 typical, ~$0.25 at the
 * `max_tokens` ceiling) and the only one whose failure mode is a hard throw
 * rather than a degraded result.
 */
export const GENERATED_MEAL_PLAN_SCHEMA: AiJsonSchema = {
  name: 'generated_meal_plan',
  schema: {
    type: 'object',
    properties: {
      days: {
        type: 'array',
        minItems: 7,
        maxItems: 7,
        items: {
          type: 'object',
          properties: {
            date: { type: 'string', minLength: 1 },
            meals: { type: 'array', minItems: 4, maxItems: 4, items: MEAL_SLOT },
          },
          required: ['date', 'meals'],
          additionalProperties: false,
        },
      },
    },
    required: ['days'],
    additionalProperties: false,
  },
}

/**
 * Magic import. `validateExtractedItems` checks three things per item: `type`
 * is one of the three literals, `confidence` is a number in [0, 1], and `data`
 * is an object. It checks NOTHING about the contents of `data`.
 *
 * So `data` stays an open object here. It is a three-way union — event, task,
 * or list item — and pinning it to a `oneOf` would constrain the sampler
 * beyond what the code actually requires, which is how a schema starts
 * rejecting responses the application would have been happy with. The
 * `additionalProperties: false` on the WRAPPER is safe because the wrapper's
 * three keys are fully known.
 */
export const EXTRACTED_ITEMS_SCHEMA: AiJsonSchema = {
  name: 'extracted_items',
  schema: {
    type: 'object',
    properties: {
      items: {
        type: 'array',
        items: {
          type: 'object',
          properties: {
            type: { type: 'string', enum: ['event', 'task', 'list_item'] },
            confidence: { type: 'number', minimum: 0, maximum: 1 },
            data: { type: 'object' },
          },
          required: ['type', 'confidence', 'data'],
          additionalProperties: false,
        },
      },
    },
    required: ['items'],
    additionalProperties: false,
  },
}

/**
 * Recipe-card photo extraction. Two legal shapes, because the prompt offers the
 * model an explicit out: `{"error": "No recipe found in image"}`.
 *
 * `extractRecipeFromImage` returns whatever parses without validating fields,
 * so an `anyOf` is the honest encoding. Collapsing it to the recipe shape alone
 * would make "there is no recipe in this photo" unrepresentable and force the
 * model to hallucinate one.
 */
export const EXTRACTED_RECIPE_SCHEMA: AiJsonSchema = {
  name: 'extracted_recipe',
  schema: {
    anyOf: [
      {
        type: 'object',
        properties: {
          title: { type: 'string', minLength: 1 },
          description: { type: 'string' },
          ingredients: { type: 'array', items: RECIPE_INGREDIENT },
          instructions: { type: 'array', items: { type: 'string' } },
          tags: { type: 'array', items: { type: 'string' } },
          prepTime: { type: 'integer', minimum: 0 },
          cookTime: { type: 'integer', minimum: 0 },
          servings: { type: 'integer', minimum: 1 },
        },
        required: ['title', 'description', 'ingredients', 'instructions', 'tags'],
        additionalProperties: false,
      },
      {
        type: 'object',
        properties: { error: { type: 'string', minLength: 1 } },
        required: ['error'],
        additionalProperties: false,
      },
    ],
  },
}

/**
 * Grocery normalisation. Mirrors `isValidNormalizedItem` in lib/grocery.ts
 * field for field — that predicate silently FILTERS OUT non-conforming entries
 * and then throws only if nothing survives, so an unconstrained local model
 * quietly losing half a shopping list is a very plausible failure. All six
 * fields are required because the predicate tests all six.
 *
 * The root is an ARRAY, not an object, because `normalizeGroceryItems` calls
 * `Array.isArray(parsed)` on the parse result. Ollama, llama.cpp and vLLM all
 * accept a root-level array schema. OpenAI's own strict mode does not — one
 * more reason `strict` is not set. If a runtime rejects it, `AI_JSON_MODE`
 * downgrades to `json_object` or `off`.
 */
export const NORMALIZED_GROCERY_ITEMS_SCHEMA: AiJsonSchema = {
  name: 'normalized_grocery_items',
  schema: {
    type: 'array',
    items: {
      type: 'object',
      properties: {
        originalItems: { type: 'array', items: { type: 'string' } },
        productName: { type: 'string', minLength: 1 },
        estimatedPrice: { type: 'number', minimum: 0 },
        quantity: { type: 'number', minimum: 0 },
        unit: { type: 'string' },
        isPantryStaple: { type: 'boolean' },
      },
      required: [
        'originalItems',
        'productName',
        'estimatedPrice',
        'quantity',
        'unit',
        'isPantryStaple',
      ],
      additionalProperties: false,
    },
  },
}
