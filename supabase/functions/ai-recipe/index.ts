import { verifyAuth } from '../_shared/auth.ts'
import { checkRateLimit } from '../_shared/rate-limit.ts'
import { corsHeaders, jsonResponse, errorResponse } from '../_shared/cors.ts'

/**
 * Recipe generation for the mobile app (apps/mobile/app/recipe/generate.tsx).
 *
 * Deno, not Node, so it cannot import apps/web/src/lib/ai-provider.ts. The
 * provider selection below is a deliberate, much smaller re-implementation of
 * the same `AI_PROVIDER` contract: one call, one schema, no billing layer.
 *
 * ---------------------------------------------------------------------------
 * READ THIS BEFORE POINTING THIS FUNCTION AT A LOCAL MODEL
 * ---------------------------------------------------------------------------
 * Supabase runs this function on ITS infrastructure, not on the machine where
 * Ollama is running. `AI_BASE_URL=http://localhost:11434/v1` resolves to the
 * edge runtime's own loopback, and a private address like 192.168.1.x is not
 * routable from it either. Neither fails at deploy time — both fail at call
 * time, as a connection error on every recipe the user generates.
 *
 * Local inference on this path therefore requires ONE of:
 *   - a public tunnel to the machine running the model (cloudflared, ngrok,
 *     tailscale funnel), with `AI_API_KEY` set and enforced, because that URL
 *     is an unauthenticated inference endpoint open to the internet; or
 *   - self-hosting the Supabase stack on the same network as the model.
 *
 * See docs/local-inference.md.
 */

/** Ingredient key is `amount`, matching the prompt and the mobile parser. */
const RECIPE_SCHEMA = {
  type: 'object',
  properties: {
    title: { type: 'string', minLength: 1 },
    description: { type: 'string' },
    ingredients: {
      type: 'array',
      minItems: 1,
      items: {
        type: 'object',
        properties: {
          item: { type: 'string', minLength: 1 },
          amount: { type: 'string' },
          unit: { type: 'string' },
        },
        required: ['item', 'amount', 'unit'],
        additionalProperties: false,
      },
    },
    instructions: { type: 'array', minItems: 1, items: { type: 'string' } },
    prepTime: { type: 'integer', minimum: 0 },
    cookTime: { type: 'integer', minimum: 0 },
    servings: { type: 'integer', minimum: 1 },
    tags: { type: 'array', items: { type: 'string' } },
  },
  required: ['title', 'description', 'ingredients', 'instructions', 'tags'],
  additionalProperties: false,
}

/**
 * Strip inline chain-of-thought. Open-weight models routinely emit
 * `<think>...</think>` in the content string, ahead of the JSON — the local
 * equivalent of the Anthropic thinking-block hazard handled below.
 */
function stripInlineReasoning(text: string): string {
  let out = text.replace(/<think(?:ing)?>[\s\S]*?<\/think(?:ing)?>/gi, '')
  const unterminated = out.search(/<think(?:ing)?>/i)
  if (unterminated !== -1) out = out.slice(0, unterminated)
  return out.trim()
}

async function callAnthropic(prompt: string): Promise<string> {
  const apiKey = Deno.env.get('ANTHROPIC_API_KEY')
  if (!apiKey) throw new Error('AI service not configured')

  const response = await fetch('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-api-key': apiKey,
      'anthropic-version': '2023-06-01',
    },
    body: JSON.stringify({
      // Still Sonnet 4 BY DEFAULT — the pin is intentional and unchanged, so
      // this function's behaviour is identical to before for every existing
      // deployment. What changed is that bumping it is now SAFE, because the
      // two prerequisites the previous comment here listed have both been
      // done:
      //
      //   1. extraction takes the first TEXT block, not `content[0]`; and
      //   2. `thinking: { type: 'disabled' }` is sent, matching THINKING_OFF
      //      in apps/web/src/lib/ai-provider.ts.
      //
      // Without those, Sonnet 5's adaptive thinking put a `thinking` block at
      // content[0], `recipeText` fell back to '', the regex missed and every
      // call returned 500. Override with AI_MODEL when you want to move it.
      model: Deno.env.get('AI_MODEL') ?? 'claude-sonnet-4-20250514',
      max_tokens: 2000,
      thinking: { type: 'disabled' },
      messages: [{ role: 'user', content: prompt }],
    }),
  })

  if (!response.ok) {
    throw new Error(`AI provider returned ${response.status}: ${(await response.text()).slice(0, 300)}`)
  }

  const result = await response.json()
  // The first TEXT block, not the first block. See above.
  const blocks: Array<{ type?: string; text?: string }> = result.content ?? []
  return blocks.find((b) => b.type === 'text')?.text ?? ''
}

async function callOpenAiCompatible(prompt: string): Promise<string> {
  const baseUrl = Deno.env.get('AI_BASE_URL')?.replace(/\/+$/, '')
  const model = Deno.env.get('AI_MODEL')
  if (!baseUrl || !model) {
    throw new Error('AI_BASE_URL and AI_MODEL are required when AI_PROVIDER=openai-compatible')
  }
  const apiKey = Deno.env.get('AI_API_KEY')
  const jsonMode = Deno.env.get('AI_JSON_MODE') ?? 'json_schema'

  const responseFormat =
    jsonMode === 'off'
      ? undefined
      : jsonMode === 'json_object'
      ? { type: 'json_object' }
      : { type: 'json_schema', json_schema: { name: 'generated_recipe', schema: RECIPE_SCHEMA } }

  const response = await fetch(`${baseUrl}/chat/completions`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...(apiKey ? { Authorization: `Bearer ${apiKey}` } : {}),
    },
    body: JSON.stringify({
      model,
      max_tokens: 2000,
      stream: false,
      messages: [{ role: 'user', content: prompt }],
      ...(responseFormat ? { response_format: responseFormat } : {}),
    }),
  })

  if (!response.ok) {
    throw new Error(`AI provider returned ${response.status}: ${(await response.text()).slice(0, 300)}`)
  }

  const result = await response.json()
  if (result.error) {
    throw new Error(`AI provider error: ${result.error.message ?? result.error}`)
  }
  const content = result.choices?.[0]?.message?.content
  if (typeof content !== 'string') return ''
  return stripInlineReasoning(content)
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders })
  }

  try {
    const { householdId } = await verifyAuth(req)

    const { allowed } = checkRateLimit(`ai-recipe:${householdId}`, 10, 24 * 60 * 60 * 1000)
    if (!allowed) {
      return errorResponse('Rate limit exceeded: 10 recipes per day', 429)
    }

    const { dietaryRestrictions, cuisine, ingredients, servings } = await req.json()

    const prompt = `Generate a recipe with these constraints:
${dietaryRestrictions ? `Dietary restrictions: ${dietaryRestrictions}` : ''}
${cuisine ? `Cuisine: ${cuisine}` : ''}
${ingredients ? `Available ingredients: ${ingredients.join(', ')}` : ''}
Servings: ${servings || 4}

Return ONLY valid JSON with this structure:
{
  "title": "Recipe Name",
  "description": "Brief description",
  "ingredients": [{"item": "name", "amount": "1 cup", "unit": "cup"}],
  "instructions": ["Step 1...", "Step 2..."],
  "prepTime": 15,
  "cookTime": 30,
  "servings": 4,
  "tags": ["tag1", "tag2"]
}`

    // Defaults to anthropic, so a deployment that sets nothing is unchanged.
    const provider = (Deno.env.get('AI_PROVIDER') ?? 'anthropic').trim().toLowerCase()
    if (provider !== 'anthropic' && provider !== 'openai-compatible') {
      return errorResponse(`AI_PROVIDER must be "anthropic" or "openai-compatible"`, 500)
    }

    let recipeText: string
    try {
      recipeText =
        provider === 'openai-compatible'
          ? await callOpenAiCompatible(prompt)
          : await callAnthropic(prompt)
    } catch (err) {
      const message = (err as Error).message
      if (message === 'AI service not configured') return errorResponse(message, 503)
      return errorResponse(message, 502)
    }

    const jsonMatch = recipeText.match(/\{[\s\S]*\}/)
    if (!jsonMatch) {
      return errorResponse('Failed to generate recipe', 500)
    }

    const recipe = JSON.parse(jsonMatch[0])
    return jsonResponse({ recipe })
  } catch (error) {
    if (error.message === 'Missing Authorization header' || error.message === 'Invalid token') {
      return errorResponse(error.message, 401)
    }
    return errorResponse(error.message || 'Internal error', 500)
  }
})
