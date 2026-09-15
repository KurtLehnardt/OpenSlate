import Anthropic from '@anthropic-ai/sdk'

// Token metering hook. One line after every messages.create, and no signature
// changes anywhere — the counts travel out through an AsyncLocalStorage side
// channel (see lib/billing/ai-usage.ts) so the metering layer can charge real
// tokens instead of guessing from call counts. Placed BEFORE the stop_reason
// checks below, because a response truncated at max_tokens was billed in full
// and must still be metered.
import { recordAiTokenUsage } from '@/lib/billing/ai-usage'
import type {
  GeneratedRecipe,
  GeneratedMealPlan,
  MealPreferences,
  ExtractedItems,
  ExtractedRecipe,
} from '@/types/database'

let client: Anthropic | null = null

function getClient(): Anthropic {
  if (!client) {
    const apiKey = process.env.ANTHROPIC_API_KEY
    if (!apiKey) throw new Error('ANTHROPIC_API_KEY not configured')
    client = new Anthropic({ apiKey })
  }
  return client
}

const MODEL = 'claude-sonnet-4-20250514'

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
  const ai = getClient()

  let userMessage = prompt
  if (options?.cuisine) {
    userMessage += `\nCuisine preference: ${options.cuisine}`
  }
  if (options?.dietaryRestrictions?.length) {
    userMessage += `\nDietary restrictions: ${options.dietaryRestrictions.join(', ')}`
  }

  const response = await ai.messages.create({
    model: MODEL,
    max_tokens: 4096,
    system: `You are a recipe assistant. Return ONLY a JSON object with no additional text. The JSON must have these fields:
- "title": string (recipe name)
- "description": string (1-2 sentence description)
- "ingredients": array of objects with "item" (string), "quantity" (string), "unit" (string)
- "instructions": array of strings (step-by-step)
- "tags": array of strings (e.g. "vegetarian", "quick", "italian")

Do not wrap the JSON in markdown code fences. Return raw JSON only.`,
    messages: [{ role: 'user', content: userMessage }],
  })

  recordAiTokenUsage('generateRecipe', MODEL, response.usage)

  const text = response.content[0]
  if (text.type !== 'text') {
    throw new Error('Unexpected response type from AI')
  }

  const recipe = parseJsonResponse<GeneratedRecipe>(text.text)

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
  const ai = getClient()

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

  const response = await ai.messages.create({
    model: MODEL,
    max_tokens: 16384,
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

  recordAiTokenUsage('generateMealPlan', MODEL, response.usage)

  if (response.stop_reason === 'max_tokens') {
    throw new Error('Meal plan generation was too long. Please try again — the AI will generate a more concise plan.')
  }

  const text = response.content[0]
  if (text.type !== 'text') {
    throw new Error('Unexpected response type from AI')
  }

  const plan = parseJsonResponse<GeneratedMealPlan>(text.text)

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
  const ai = getClient()

  const response = await ai.messages.create({
    model: MODEL,
    max_tokens: 4096,
    system: `You are a recipe parser. The user will paste raw text from a recipe blog or website. Extract and return ONLY a JSON object with: title, description (1 sentence), ingredients (array of {item, quantity, unit}), instructions (array of step strings), tags (array of relevant tags like 'vegetarian', 'quick', 'dessert', etc.). Parse ingredient quantities, units, and item names accurately. If the text includes a recipe title, use it. If not, infer one. Return raw JSON only, no markdown fences.`,
    messages: [{ role: 'user', content: `Parse the following recipe text:\n\n<recipe>\n${text}\n</recipe>` }],
  })

  recordAiTokenUsage('parseRecipeFromText', MODEL, response.usage)

  if (response.stop_reason === 'max_tokens') {
    throw new Error('Recipe text was too long for AI to parse completely. Try pasting a shorter excerpt.')
  }

  const responseText = response.content[0]
  if (responseText.type !== 'text') {
    throw new Error('Unexpected response type from AI')
  }

  const recipe = parseJsonResponse<GeneratedRecipe>(responseText.text)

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
  const ai = getClient()

  const response = await ai.messages.create({
    model: MODEL,
    max_tokens: 4096,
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

  recordAiTokenUsage('extractFromImage', MODEL, response.usage)

  const text = response.content[0]
  if (text.type !== 'text') {
    throw new Error('Unexpected response type from AI')
  }

  const parsed = parseJsonResponse<unknown>(text.text)
  return validateExtractedItems(parsed)
}

/**
 * Extract events, tasks, and list items from a PDF using the document content block approach.
 */
export async function extractFromPdf(base64: string): Promise<ExtractedItems> {
  const ai = getClient()

  const response = await ai.messages.create({
    model: MODEL,
    max_tokens: 4096,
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

  recordAiTokenUsage('extractFromPdf', MODEL, response.usage)

  const text = response.content[0]
  if (text.type !== 'text') {
    throw new Error('Unexpected response type from AI')
  }

  const parsed = parseJsonResponse<unknown>(text.text)
  return validateExtractedItems(parsed)
}

/**
 * Extract events, tasks, and list items from email/text content.
 */
export async function extractFromText(
  text: string,
  subject?: string
): Promise<ExtractedItems> {
  const ai = getClient()

  const systemPrompt = subject
    ? `${EXTRACTION_SYSTEM_PROMPT}\n\nThe email subject is: "${subject}". Use it for additional context.`
    : EXTRACTION_SYSTEM_PROMPT

  const response = await ai.messages.create({
    model: MODEL,
    max_tokens: 4096,
    system: systemPrompt,
    messages: [
      {
        role: 'user',
        content: `Extract all events, tasks, and list items from this text:\n\n${text}`,
      },
    ],
  })

  recordAiTokenUsage('extractFromText', MODEL, response.usage)

  const responseText = response.content[0]
  if (responseText.type !== 'text') {
    throw new Error('Unexpected response type from AI')
  }

  const parsed = parseJsonResponse<unknown>(responseText.text)
  return validateExtractedItems(parsed)
}

/**
 * Extract a recipe from a photo of a recipe card, book page, or handwritten recipe.
 */
export async function extractRecipeFromImage(
  base64: string,
  mimeType: string
): Promise<ExtractedRecipe> {
  const ai = getClient()

  const response = await ai.messages.create({
    model: MODEL,
    max_tokens: 2000,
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

  recordAiTokenUsage('extractRecipeFromImage', MODEL, response.usage)

  const text = response.content[0]
  if (text.type !== 'text') {
    throw new Error('Unexpected response type from AI')
  }

  return parseJsonResponse<ExtractedRecipe>(text.text)
}
