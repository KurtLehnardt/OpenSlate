import 'server-only'

// Provider abstraction. `AI_PROVIDER` selects the Anthropic Messages API
// (the default, and byte-for-byte what this file sent before) or any
// OpenAI-compatible `/v1/chat/completions` — Ollama, llama.cpp's server, LM
// Studio, vLLM. See lib/ai-provider.ts and docs/local-inference.md.
import {
  getAiProvider,
  type AiContentBlock,
  type AiProvider,
} from '@/lib/ai-provider'
import {
  EXTRACTED_ITEMS_SCHEMA,
  EXTRACTED_RECIPE_SCHEMA,
  GENERATED_MEAL_PLAN_SCHEMA,
  GENERATED_RECIPE_SCHEMA,
} from '@/lib/ai-schemas'

// Token metering sink. The counts travel out through an AsyncLocalStorage side
// channel (see lib/billing/ai-usage.ts) so the metering layer can charge real
// tokens instead of guessing from call counts, with no signature changes here.
// Reached via reportUsage() below, which every createMessage() call site
// already calls immediately after the response and BEFORE the stop_reason
// checks — a response truncated at max_tokens was billed in full and must
// still be metered.
import { recordAiTokenUsage, type RawUsage } from '@/lib/billing/ai-usage'
import type {
  GeneratedRecipe,
  GeneratedMealPlan,
  MealPreferences,
  ExtractedItems,
  ExtractedRecipe,
} from '@/types/database'

/**
 * Resolve the configured provider.
 *
 * Replaces the module-level Anthropic client this file used to build directly.
 * Nothing observable about the Anthropic path changed: the same lazily
 * constructed singleton (now memoised inside the factory), the same
 * `ANTHROPIC_API_KEY not configured` error when the key is missing, the same
 * `maxRetries`, and an outgoing request with the same keys and values.
 */
function provider(): Promise<AiProvider> {
  return getAiProvider({
    anthropicModel: MODEL,
    // This was 0, on the rationale that SDK retries cause "3x billing per
    // click". That rationale was wrong. The SDK retries ONLY 408, 409, 429,
    // 5xx and connection errors -- a request that fails with any of those
    // returned no completion, so none of them is billable. Setting 0 bought
    // exactly nothing and removed all error recovery, turning a transient
    // 429 (rate limit) or 529 (overloaded) into a hard user-visible failure
    // for meal planning, recipe generation and magic import.
    //
    // 1 rather than the SDK default of 2: one retry recovers essentially all
    // transient blips, while capping a single user click at two attempts.
    // That bounds the worst-case wall clock, which matters because these are
    // non-streaming calls with max_tokens up to 14336 -- the SDK stretches
    // its own timeout for large non-streaming requests, and a retried
    // timeout would stack on top of it.
    //
    // The OpenAI-compatible adapter honours the same number, so a call site
    // that chose its retry budget for a reason keeps it on both providers.
    maxRetries: 1,
  })
}

/**
 * `claude-sonnet-4-20250514` was two generations stale. `claude-sonnet-5` is
 * identically priced ($3/MTok in, $15/MTok out) and strictly better.
 */
export const MODEL = 'claude-sonnet-5'

/**
 * `max_tokens` ceilings, by call shape.
 *
 * Exported because these are the numbers the cost model is built on: worst-case
 * spend per call is `max_tokens * $15/MTok`, and every tier limit in
 * lib/billing/tiers.ts is sized against it. A test or a budget that keeps its
 * own copy of a ceiling silently stops describing production the moment one is
 * tuned — which is exactly what happened when the meal-plan ceiling came down
 * from 16384 to 14336.
 */
export const MAX_OUTPUT_TOKENS = {
  recipe: 4096,
  mealPlan: 14336,
  extraction: 4096,
  recipeImage: 2000,
} as const

/**
 * Sonnet 5 runs ADAPTIVE THINKING when `thinking` is omitted. Every function
 * here does mechanical structured extraction and then reads the response
 * expecting text — adaptive thinking would bill thinking tokens at output
 * rates AND emit a `thinking` block first. Disabling it keeps these calls
 * cheap and the response shape predictable.
 *
 * `thinking: { type: 'disabled' }` now ships from the Anthropic adapter in
 * lib/ai-provider.ts, which sends it on EVERY call unconditionally. That is a
 * strengthening, not a relaxation: the invariant used to depend on seven call
 * sites each remembering to pass the constant, and an eighth site in
 * lib/grocery.ts had to grow its own copy for the same reason. It can no
 * longer be forgotten at a call site.
 *
 * The same hazard exists on the local path in a different costume — many
 * open-weight models emit `<think>...</think>` inline in the content string,
 * ahead of the JSON. `stripInlineReasoning` in the adapter handles it there.
 */

/**
 * Report actual token spend. Cost must be metered on tokens consumed, not on
 * call count: `max_tokens` is only a ceiling, and the 14k ceiling on meal
 * planning is far above typical billed output.
 *
 * This is a thin alias for `recordAiTokenUsage`, which both emits the
 * structured `[ai-usage]` log line this used to write itself AND pushes the
 * call into the active `withAiUsage` scope so it lands in `usage_events`.
 * Pricing lives in lib/billing/model-pricing.ts — one table, not a copy per
 * module, so the rates cannot drift apart.
 *
 * The model id now comes from the provider rather than the `MODEL` constant,
 * because under `AI_PROVIDER=openai-compatible` the tokens were not produced by
 * `MODEL` and pricing them as though they were would bill a household for
 * compute it hosted itself. The provider reports `local/<model>`, which
 * `costUsd` prices at zero.
 *
 * Nothing else about attribution moves: `recordAiTokenUsage` still pushes the
 * call into whatever `withAiUsage` scope the caller opened, which is what lands
 * it in `usage_events` against the right household, and `reserveUsage` still
 * claims a call slot BEFORE the call regardless of price — so per-call quotas
 * bind identically on both providers. Only the dollar budget is exempt.
 */
function reportUsage(fn: string, ai: AiProvider, usage: RawUsage | undefined): void {
  recordAiTokenUsage(fn, ai.meteredModel, usage)
}

/**
 * Concatenate every text block in a response.
 *
 * Reading `content[0]` and asserting `.type === 'text'` is fragile: any
 * non-text leading block turns a perfectly good, fully-billed response into a
 * thrown error.
 */
function extractText(content: AiContentBlock[]): string {
  const text = content
    .filter((b) => b.type === 'text')
    .map((b) => b.text ?? '')
    .join('')
  if (!text) throw new Error('Unexpected response type from AI')
  return text
}

/**
 * Close the still-open JSON containers of a response truncated by
 * `max_tokens`, so it can be parsed. The tokens have already been billed and
 * the quota slot already consumed; discarding the payload charges the
 * household for nothing.
 *
 * Returns null when nothing salvageable is present.
 */
function salvageTruncatedJson(raw: string): string | null {
  let cleaned = raw.trim()
  if (cleaned.startsWith('```')) {
    cleaned = cleaned.replace(/^```(?:json)?\s*\n?/, '')
  }
  const start = cleaned.search(/[[{]/)
  if (start === -1) return null

  // Walk the document tracking container depth, remembering the last index at
  // which a container closed — that is the last structurally safe cut point.
  let depth = 0
  let inString = false
  let escaped = false
  let cut = -1

  for (let i = start; i < cleaned.length; i++) {
    const ch = cleaned[i]
    if (escaped) { escaped = false; continue }
    if (ch === '\\') { escaped = true; continue }
    if (ch === '"') { inString = !inString; continue }
    if (inString) continue

    if (ch === '{' || ch === '[') depth++
    else if (ch === '}' || ch === ']') {
      depth--
      if (depth >= 1) cut = i
    }
  }

  if (cut === -1) return null

  // Re-walk to the cut point to learn which containers are still open there.
  const prefix = cleaned.slice(start, cut + 1)
  const closing: string[] = []
  let s2 = false
  let e2 = false
  for (const ch of prefix) {
    if (e2) { e2 = false; continue }
    if (ch === '\\') { e2 = true; continue }
    if (ch === '"') { s2 = !s2; continue }
    if (s2) continue
    if (ch === '{') closing.push('}')
    else if (ch === '[') closing.push(']')
    else if (ch === '}' || ch === ']') closing.pop()
  }

  const candidate = prefix + closing.reverse().join('')
  try {
    JSON.parse(candidate)
    return candidate
  } catch {
    return null
  }
}

/**
 * Strip markdown code fences and parse JSON from a response string.
 */
function parseJsonResponse<T>(raw: string): T {
  let cleaned = raw.trim()
  // Strip ```json ... ``` or ``` ... ```
  if (cleaned.startsWith('```')) {
    cleaned = cleaned.replace(/^```(?:json)?\s*\n?/, '').replace(/\n?```\s*$/, '')
  }
  try {
    return JSON.parse(cleaned) as T
  } catch (e) {
    throw new Error(`Failed to parse AI response as JSON: ${(e as Error).message}\nRaw response: ${raw.slice(0, 500)}`)
  }
}

/**
 * Generate a recipe from a free-text prompt.
 */
export async function generateRecipe(
  prompt: string,
  options?: { cuisine?: string; dietaryRestrictions?: string[] }
): Promise<GeneratedRecipe> {
  const ai = await provider()

  let userMessage = prompt
  if (options?.cuisine) {
    userMessage += `\nCuisine preference: ${options.cuisine}`
  }
  if (options?.dietaryRestrictions?.length) {
    userMessage += `\nDietary restrictions: ${options.dietaryRestrictions.join(', ')}`
  }

  const response = await ai.createMessage({
    max_tokens: MAX_OUTPUT_TOKENS.recipe,
    jsonSchema: GENERATED_RECIPE_SCHEMA,
    system: `You are a recipe assistant. Return ONLY a JSON object with no additional text. The JSON must have these fields:
- "title": string (recipe name)
- "description": string (1-2 sentence description)
- "ingredients": array of objects with "item" (string), "quantity" (string), "unit" (string)
- "instructions": array of strings (step-by-step)
- "tags": array of strings (e.g. "vegetarian", "quick", "italian")

Do not wrap the JSON in markdown code fences. Return raw JSON only.`,
    messages: [{ role: 'user', content: userMessage }],
  })

  reportUsage('generateRecipe', ai, response.usage)

  const recipe = parseJsonResponse<GeneratedRecipe>(extractText(response.content))

  // Validate required fields
  if (!recipe.title || !recipe.description || !Array.isArray(recipe.ingredients) || !Array.isArray(recipe.instructions) || !Array.isArray(recipe.tags)) {
    throw new Error('AI response missing required recipe fields')
  }

  return recipe
}

/**
 * Generate a 7-day meal plan based on preferences and existing recipes.
 */
export async function generateMealPlan(
  preferences: MealPreferences,
  existingRecipes: { title: string; tags: string[] }[],
  weekStart: string
): Promise<GeneratedMealPlan> {
  const ai = await provider()

  const existingList = existingRecipes.length > 0
    ? `\nExisting recipes in the household (reference these when appropriate):\n${existingRecipes.map(r => `- ${r.title} [${r.tags.join(', ')}]`).join('\n')}`
    : ''

  const userMessage = `Create a 7-day meal plan starting from ${weekStart}.

Preferences:
- Family size: ${preferences.family_size}
- Budget: ${preferences.budget}
- Dietary restrictions: ${preferences.dietary_restrictions.length > 0 ? preferences.dietary_restrictions.join(', ') : 'none'}
- Cuisine preferences: ${preferences.cuisine_preferences.length > 0 ? preferences.cuisine_preferences.join(', ') : 'any'}
${existingList}`

  const response = await ai.createMessage({
    // Ceiling, not a budget: a response that stops naturally bills only the
    // tokens it emitted, so lowering this does not lower typical spend — it
    // only truncates. A full 7-day x 4-meal plan with every meal new and at
    // the prompt's stated caps (8 ingredients, 5 steps) measures ~12.5k output
    // tokens pretty-printed, which is what the model emits given the
    // pretty-printed schema above. 14336 keeps headroom over that worst case;
    // anything near 6k truncates a routine week. Truncation is NOT survivable
    // here: salvageTruncatedJson recovers fewer than 7 days and the
    // days.length !== 7 check below then throws, so the household is billed
    // for a call that returns an error.
    max_tokens: MAX_OUTPUT_TOKENS.mealPlan,
    // The schema pins `days` to exactly 7 and each day's `meals` to exactly 4
    // — the same contract the prose below states and the validation below
    // enforces, except a constrained sampler cannot violate it. Without it a
    // local model can bill a full 14k-token plan and still fail the
    // `days.length !== 7` check, which is the one truncation this file calls
    // out as unsurvivable.
    jsonSchema: GENERATED_MEAL_PLAN_SCHEMA,
    system: `You are a meal planning assistant. Return ONLY a JSON object with no additional text. The JSON must have this structure:
{
  "days": [
    {
      "date": "YYYY-MM-DD",
      "meals": [
        {
          "mealType": "breakfast" | "lunch" | "dinner" | "snack",
          "title": "Meal name",
          "isExisting": true/false,
          "recipe": {
            "title": "...",
            "description": "One sentence description",
            "ingredients": [{"item": "...", "quantity": "...", "unit": "..."}],
            "instructions": ["step 1", "step 2", "step 3"],
            "tags": ["tag1"]
          }
        }
      ]
    }
  ]
}

IMPORTANT RULES:
- Each day must have exactly 4 meals: breakfast, lunch, dinner, snack.
- Set "isExisting" to true and omit "recipe" when referencing an existing household recipe.
- Set "isExisting" to false and include "recipe" for new suggestions.
- Keep recipes CONCISE: max 8 ingredients, max 5 instruction steps, 1-sentence description.
- For simple meals (e.g. cereal, toast, fruit), use just 2-3 ingredients and 1-2 steps.
- Do not wrap the JSON in markdown code fences. Return raw JSON only.`,
    messages: [{ role: 'user', content: userMessage }],
  })

  reportUsage('generateMealPlan', ai, response.usage)

  const rawPlanText = extractText(response.content)

  // A truncated response has already been billed in full and has already
  // consumed the caller's quota slot. Salvage it rather than discarding it.
  let plan: GeneratedMealPlan
  if (response.stop_reason === 'max_tokens') {
    const salvaged = salvageTruncatedJson(rawPlanText)
    if (!salvaged) {
      throw new Error('Meal plan generation was too long. Please try again — the AI will generate a more concise plan.')
    }
    plan = JSON.parse(salvaged) as GeneratedMealPlan
    console.warn(
      `[ai] generateMealPlan truncated at max_tokens; salvaged ${plan.days?.length ?? 0} day(s)`
    )
  } else {
    plan = parseJsonResponse<GeneratedMealPlan>(rawPlanText)
  }

  // Validate structure
  if (!Array.isArray(plan.days) || plan.days.length !== 7) {
    throw new Error(`AI response should contain exactly 7 days, got ${plan.days?.length ?? 0}`)
  }

  for (const day of plan.days) {
    if (!day.date || !Array.isArray(day.meals)) {
      throw new Error('AI response has invalid day structure')
    }
  }

  return plan
}

/**
 * Parse raw recipe text (from a blog, website, etc.) into a structured recipe.
 */
export async function parseRecipeFromText(text: string): Promise<GeneratedRecipe> {
  const ai = await provider()

  const response = await ai.createMessage({
    max_tokens: MAX_OUTPUT_TOKENS.recipe,
    jsonSchema: GENERATED_RECIPE_SCHEMA,
    system: `You are a recipe parser. The user will paste raw text from a recipe blog or website. Extract and return ONLY a JSON object with: title, description (1 sentence), ingredients (array of {item, quantity, unit}), instructions (array of step strings), tags (array of relevant tags like 'vegetarian', 'quick', 'dessert', etc.). Parse ingredient quantities, units, and item names accurately. If the text includes a recipe title, use it. If not, infer one. Return raw JSON only, no markdown fences.`,
    messages: [{ role: 'user', content: `Parse the following recipe text:\n\n<recipe>\n${text}\n</recipe>` }],
  })

  reportUsage('parseRecipeFromText', ai, response.usage)

  const rawRecipeText = extractText(response.content)

  let recipe: GeneratedRecipe
  if (response.stop_reason === 'max_tokens') {
    const salvaged = salvageTruncatedJson(rawRecipeText)
    if (!salvaged) {
      throw new Error('Recipe text was too long for AI to parse completely. Try pasting a shorter excerpt.')
    }
    recipe = JSON.parse(salvaged) as GeneratedRecipe
    console.warn('[ai] parseRecipeFromText truncated at max_tokens; salvaged partial recipe')
  } else {
    recipe = parseJsonResponse<GeneratedRecipe>(rawRecipeText)
  }

  // Validate required fields
  if (!recipe.title || !recipe.description || !Array.isArray(recipe.ingredients) || !Array.isArray(recipe.instructions) || !Array.isArray(recipe.tags)) {
    throw new Error('AI response missing required recipe fields')
  }

  return recipe
}

const EXTRACTION_SYSTEM_PROMPT =
  "Extract all events, tasks/chores, and list items from this image. Return ONLY a JSON object with an 'items' array. Each item has: type ('event'|'task'|'list_item'), confidence (0-1), and data object. Events: {title, date (YYYY-MM-DD), start_time (HH:MM), end_time (HH:MM), location, description, all_day}. Tasks: {title, description, category}. List items: {title, list_name}."

function validateExtractedItems(raw: unknown): ExtractedItems {
  const obj = raw as Record<string, unknown>
  if (!obj || !Array.isArray(obj.items)) {
    throw new Error('AI response missing required "items" array')
  }
  for (const item of obj.items) {
    const i = item as Record<string, unknown>
    if (!['event', 'task', 'list_item'].includes(i.type as string)) {
      throw new Error(`Invalid item type: ${i.type}`)
    }
    if (typeof i.confidence !== 'number' || i.confidence < 0 || i.confidence > 1) {
      throw new Error('Invalid confidence value')
    }
    if (!i.data || typeof i.data !== 'object') {
      throw new Error('Item missing data object')
    }
  }
  return obj as unknown as ExtractedItems
}

/**
 * Extract events, tasks, and list items from an image using Claude Vision.
 */
export async function extractFromImage(
  base64: string,
  mimeType: string
): Promise<ExtractedItems> {
  const ai = await provider()

  const response = await ai.createMessage({
    max_tokens: MAX_OUTPUT_TOKENS.extraction,
    jsonSchema: EXTRACTED_ITEMS_SCHEMA,
    system: EXTRACTION_SYSTEM_PROMPT,
    messages: [
      {
        role: 'user',
        content: [
          {
            type: 'image',
            source: {
              type: 'base64',
              media_type: mimeType as 'image/jpeg' | 'image/png' | 'image/gif' | 'image/webp',
              data: base64,
            },
          },
          {
            type: 'text',
            text: 'Extract all events, tasks, and list items from this image.',
          },
        ],
      },
    ],
  })

  reportUsage('extractFromImage', ai, response.usage)

  const parsed = parseJsonResponse<unknown>(extractText(response.content))
  return validateExtractedItems(parsed)
}

/**
 * Extract events, tasks, and list items from a PDF using the document content block approach.
 */
export async function extractFromPdf(base64: string): Promise<ExtractedItems> {
  const ai = await provider()

  const response = await ai.createMessage({
    max_tokens: MAX_OUTPUT_TOKENS.extraction,
    jsonSchema: EXTRACTED_ITEMS_SCHEMA,
    system: EXTRACTION_SYSTEM_PROMPT,
    messages: [
      {
        role: 'user',
        content: [
          {
            type: 'document',
            source: {
              type: 'base64',
              media_type: 'application/pdf',
              data: base64,
            },
          },
          {
            type: 'text',
            text: 'Extract all events, tasks, and list items from this document.',
          },
        ],
      },
    ],
  })

  reportUsage('extractFromPdf', ai, response.usage)

  const parsed = parseJsonResponse<unknown>(extractText(response.content))
  return validateExtractedItems(parsed)
}

/**
 * Extract events, tasks, and list items from email/text content.
 */
export async function extractFromText(
  text: string,
  subject?: string
): Promise<ExtractedItems> {
  const ai = await provider()

  const systemPrompt = subject
    ? `${EXTRACTION_SYSTEM_PROMPT}\n\nThe email subject is: "${subject}". Use it for additional context.`
    : EXTRACTION_SYSTEM_PROMPT

  const response = await ai.createMessage({
    max_tokens: MAX_OUTPUT_TOKENS.extraction,
    jsonSchema: EXTRACTED_ITEMS_SCHEMA,
    system: systemPrompt,
    messages: [
      {
        role: 'user',
        content: `Extract all events, tasks, and list items from this text:\n\n${text}`,
      },
    ],
  })

  reportUsage('extractFromText', ai, response.usage)

  const parsed = parseJsonResponse<unknown>(extractText(response.content))
  return validateExtractedItems(parsed)
}

/**
 * Extract a recipe from a photo of a recipe card, book page, or handwritten recipe.
 */
export async function extractRecipeFromImage(
  base64: string,
  mimeType: string
): Promise<ExtractedRecipe> {
  const ai = await provider()

  const response = await ai.createMessage({
    max_tokens: MAX_OUTPUT_TOKENS.recipeImage,
    jsonSchema: EXTRACTED_RECIPE_SCHEMA,
    messages: [
      {
        role: 'user',
        content: [
          {
            type: 'image',
            source: {
              type: 'base64',
              media_type: mimeType as 'image/jpeg' | 'image/png' | 'image/gif' | 'image/webp',
              data: base64,
            },
          },
          {
            type: 'text',
            text: `Extract the recipe from this image. Return ONLY valid JSON with no markdown fences:
{
  "title": "Recipe Name",
  "description": "Brief description",
  "ingredients": [{"item": "flour", "quantity": "2", "unit": "cups"}],
  "instructions": ["Step 1...", "Step 2..."],
  "tags": ["cuisine-type", "dietary-info"],
  "prepTime": 15,
  "cookTime": 30,
  "servings": 4
}
If the image doesn't contain a recipe, return {"error": "No recipe found in image"}.`,
          },
        ],
      },
    ],
  })

  reportUsage('extractRecipeFromImage', ai, response.usage)

  return parseJsonResponse<ExtractedRecipe>(extractText(response.content))
}
