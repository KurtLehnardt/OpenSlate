import { verifyAuth } from '../_shared/auth.ts'
import { checkRateLimit } from '../_shared/rate-limit.ts'
import { corsHeaders, jsonResponse, errorResponse } from '../_shared/cors.ts'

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

    const anthropicKey = Deno.env.get('ANTHROPIC_API_KEY')
    if (!anthropicKey) {
      return errorResponse('AI service not configured', 503)
    }

    const response = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-api-key': anthropicKey,
        'anthropic-version': '2023-06-01',
      },
      body: JSON.stringify({
        // DELIBERATELY still on Sonnet 4 while apps/web/src/lib/ai.ts moved to
        // claude-sonnet-5. Do not bump this line on its own -- it will break
        // the mobile recipe generator (apps/mobile/app/recipe/generate.tsx).
        //
        // The extraction below is `content[0].text`, which assumes the first
        // content block is text. Sonnet 5 runs ADAPTIVE THINKING whenever the
        // `thinking` parameter is omitted, as it is here, and then emits a
        // `thinking` block FIRST. content[0] would have no `.text`, recipeText
        // would fall back to '', the regex would not match, and every call
        // would return "Failed to generate recipe" (500). Sonnet 4 does not
        // think by default, so content[0] is the text block and this works.
        //
        // To migrate safely, both of these, together:
        //   1. take the first TEXT block rather than the first block:
        //        aiResult.content?.find((b) => b.type === 'text')?.text ?? ''
        //   2. send `thinking: { type: 'disabled' }`, matching the
        //      THINKING_OFF constant in apps/web/src/lib/ai.ts -- this is
        //      mechanical JSON extraction, so thinking is billed output
        //      tokens for no benefit.
        model: 'claude-sonnet-4-20250514',
        max_tokens: 2000,
        messages: [{
          role: 'user',
          content: `Generate a recipe with these constraints:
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
        }],
      }),
    })

    const aiResult = await response.json()
    const recipeText = aiResult.content?.[0]?.text || ''

    // Parse JSON from response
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
