/**
 * Grocery delivery service integration (stubbed).
 *
 * All catalog/cart API calls return mock data. Replace with real API
 * calls once service partnerships are active.
 *
 * SERVER ONLY. This module talks to the Anthropic API using a secret key and
 * must never be pulled into a client bundle. Client components should import
 * branding config, formatters, and types from `@/lib/grocery-config` instead.
 */

import 'server-only'

import {
  getAiProvider,
  type AiContentBlock,
  type AiProvider,
} from '@/lib/ai-provider'
import { NORMALIZED_GROCERY_ITEMS_SCHEMA } from '@/lib/ai-schemas'
import { createAdminClient } from '@/lib/supabase/admin'
import { recordAiTokenUsage, withAiUsage } from '@/lib/billing/ai-usage'
import { recordUsage } from '@/lib/usage'
import type { Json } from '@/types/database'
import {
  searchProducts as krogerSearchProducts,
  getProductImageUrl as krogerGetProductImageUrl,
  getProductPriceCents as krogerGetProductPriceCents,
} from '@/lib/kroger'
import {
  getServiceConfig,
  type GroceryService,
  type GroceryProduct,
  type GroceryCartItem,
  type GroceryCart,
  type GroceryOAuthTokens,
  type NormalizedItem,
} from '@/lib/grocery-config'

// Re-export the shared config surface so existing server-side importers of
// `@/lib/grocery` keep working unchanged.
export * from '@/lib/grocery-config'

// ---------------------------------------------------------------------------
// AI-powered grocery normalization
// ---------------------------------------------------------------------------

/**
 * `claude-sonnet-4-20250514` was two generations stale. `claude-sonnet-5` is
 * the same $3/MTok input, $15/MTok output and strictly better quality.
 */
const GROCERY_AI_MODEL = 'claude-sonnet-5'

/** Output cap for normalisation. Billing is on tokens ACTUALLY produced. */
const GROCERY_MAX_TOKENS = 8192

/**
 * Shared daily AI budget per household. Intentionally the SAME counter that
 * meal-plan generation uses (`households.settings.ai_generation_count`), so a
 * household has one unified daily AI budget instead of several independent
 * ones that each multiply the worst-case spend.
 */
const MAX_DAILY_AI_CALLS = 20

/**
 * Resolve the configured provider — Anthropic by default, or an
 * OpenAI-compatible local runtime when `AI_PROVIDER` says so. See
 * lib/ai-provider.ts.
 *
 * The SDK import stays DYNAMIC inside the provider factory, which is the
 * property this function used to hold locally and must not lose: an accidental
 * client-side import of this module still cannot statically pull the ~616 KB
 * Anthropic SDK into a browser bundle. A deployment running entirely on a local
 * model never loads it at all.
 */
function aiProvider(): Promise<AiProvider> {
  return getAiProvider({
    anthropicModel: GROCERY_AI_MODEL,
    // The SDK default is 2, meaning one user click could bill three times
    // while consuming a single quota slot. Retries are the caller's choice.
    // The OpenAI-compatible adapter honours the same number.
    maxRetries: 0,
  })
}

function utcToday(): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'UTC',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date())
}

/**
 * Atomically claim one slot of the household's daily AI budget.
 *
 * Uses the same optimistic-locking pattern as meal-plan generation: read the
 * counter, then write it back with a WHERE clause asserting it has not moved.
 * A losing writer retries rather than silently over-spending.
 */
async function claimAISlot(
  admin: ReturnType<typeof createAdminClient>,
  householdId: string
): Promise<{ error?: string; remaining?: number }> {
  const MAX_RETRIES = 3
  const today = utcToday()

  for (let attempt = 0; attempt < MAX_RETRIES; attempt++) {
    const { data: household, error: fetchError } = await admin
      .from('households')
      .select('settings')
      .eq('id', householdId)
      .single()

    if (fetchError || !household) {
      return { error: 'Failed to fetch household settings' }
    }

    const settings = (household.settings ?? {}) as Record<string, unknown>
    const storedDate = settings.ai_generation_date as string | undefined
    const currentCount =
      storedDate === today ? ((settings.ai_generation_count as number) ?? 0) : 0

    if (currentCount >= MAX_DAILY_AI_CALLS) {
      return { error: `Daily AI limit reached (${MAX_DAILY_AI_CALLS}/day)` }
    }

    const newCount = currentCount + 1
    const updatedSettings = {
      ...settings,
      ai_generation_count: newCount,
      ai_generation_date: today,
    }

    let query = admin
      .from('households')
      .update({ settings: updatedSettings as unknown as Json })
      .eq('id', householdId)

    if (storedDate === today) {
      query = query
        .eq('settings->>ai_generation_date', today)
        .eq('settings->>ai_generation_count', String(currentCount))
    } else if (storedDate) {
      query = query.eq('settings->>ai_generation_date', storedDate)
    }

    const { data: updated, error: updateError } = await query.select('id')
    if (updateError) return { error: 'Failed to update AI rate limit counter' }
    if (updated && updated.length > 0) return { remaining: MAX_DAILY_AI_CALLS - newCount }
    // Lost the race — re-read and retry.
  }

  return { error: 'AI rate limit check failed due to contention, please try again' }
}

/**
 * Hand a slot back when the call failed before producing billable output.
 * Best-effort: a lost refund costs the household one slot, never correctness.
 */
async function refundAISlot(
  admin: ReturnType<typeof createAdminClient>,
  householdId: string
): Promise<void> {
  try {
    const today = utcToday()
    const { data: household } = await admin
      .from('households')
      .select('settings')
      .eq('id', householdId)
      .single()
    if (!household) return

    const settings = (household.settings ?? {}) as Record<string, unknown>
    if (settings.ai_generation_date !== today) return
    const currentCount = (settings.ai_generation_count as number) ?? 0
    if (currentCount <= 0) return

    await admin
      .from('households')
      .update({
        settings: {
          ...settings,
          ai_generation_count: currentCount - 1,
        } as unknown as Json,
      })
      .eq('id', householdId)
      .eq('settings->>ai_generation_date', today)
      .eq('settings->>ai_generation_count', String(currentCount))
  } catch {
    // Never let a refund failure mask the original error.
  }
}

/**
 * Report real token spend so cost is metered per call rather than guessed.
 *
 * This used to be a local `console.info` with its own copy of the Sonnet
 * price, which left this call site — the eighth and last Anthropic call in the
 * app — logged but never billed: the exact uncapped-cost path the daily slot
 * gate was added to close. `recordAiTokenUsage` emits the same structured
 * `[ai-usage]` line AND pushes the call into the active `withAiUsage` scope,
 * pricing it from lib/billing/model-pricing.ts rather than a hardcoded rate.
 *
 * The model comes from the provider, not from `GROCERY_AI_MODEL`, so tokens
 * produced by a locally-hosted model are recorded as `local/<model>` and priced
 * at zero instead of being billed at the Sonnet rate. The quota slot claimed by
 * `claimAISlot` above is unaffected — local inference is free, not unlimited.
 */
function reportGroceryUsage(
  ai: AiProvider,
  usage: { input_tokens?: number | null; output_tokens?: number | null } | undefined
) {
  recordAiTokenUsage('normalizeGroceryItems', ai.meteredModel, usage)
}

/** Concatenate every text block; tolerates leading thinking blocks. */
function joinTextBlocks(content: AiContentBlock[]): string {
  return content
    .filter((b) => b.type === 'text')
    .map((b) => b.text ?? '')
    .join('')
}

function stripFences(raw: string): string {
  let cleaned = raw.trim()
  if (cleaned.startsWith('```')) {
    cleaned = cleaned.replace(/^```(?:json)?\s*\n?/, '').replace(/\n?```\s*$/, '')
  }
  return cleaned
}

/**
 * Recover the complete objects from a JSON array that was cut off mid-stream,
 * so a fully-billed truncated response is not thrown away.
 */
function salvageTruncatedArray(raw: string): unknown[] | null {
  const start = raw.indexOf('[')
  if (start === -1) return null

  let depth = 0
  let inString = false
  let escaped = false
  let lastComplete = -1

  for (let i = start; i < raw.length; i++) {
    const ch = raw[i]
    if (escaped) { escaped = false; continue }
    if (ch === '\\') { escaped = true; continue }
    if (ch === '"') { inString = !inString; continue }
    if (inString) continue

    if (ch === '{' || ch === '[') depth++
    else if (ch === '}' || ch === ']') {
      depth--
      // depth 1 means we just closed a top-level array element
      if (depth === 1 && ch === '}') lastComplete = i
    }
  }

  if (lastComplete === -1) return null
  try {
    const parsed = JSON.parse(`${raw.slice(start, lastComplete + 1)}]`)
    return Array.isArray(parsed) ? parsed : null
  } catch {
    return null
  }
}

function isValidNormalizedItem(item: unknown): item is NormalizedItem {
  const i = item as NormalizedItem
  return (
    !!i &&
    Array.isArray(i.originalItems) &&
    typeof i.productName === 'string' &&
    typeof i.estimatedPrice === 'number' &&
    typeof i.quantity === 'number' &&
    typeof i.unit === 'string' &&
    typeof i.isPantryStaple === 'boolean'
  )
}

/**
 * Convert raw recipe ingredient strings into purchasable grocery products.
 *
 * Gated on the household's shared daily AI budget — previously this was an
 * entirely uncapped path to the Anthropic API reachable from two server
 * actions.
 */
export async function normalizeGroceryItems(
  items: string[],
  householdId: string
): Promise<NormalizedItem[]> {
  if (items.length === 0) return []

  // Skip AI for very large lists — too slow and expensive
  if (items.length > 40) {
    throw new Error(`Too many items for AI normalization (${items.length}). Using fallback.`)
  }

  const admin = createAdminClient()
  const claim = await claimAISlot(admin, householdId)
  if (claim.error) throw new Error(claim.error)

  let billed = false
  try {
    // `recordAiTokenUsage` only reaches the database from inside a capture
    // scope; without one this call's tokens fall into the unattributed
    // 'orphan' bucket. `householdId` is right here as a parameter, so open the
    // scope around the call and settle the spend against that household.
    const { result } = await withAiUsage(
      async () => {
        const ai = await aiProvider()

        const response = await ai.createMessage({
          max_tokens: GROCERY_MAX_TOKENS,
          // Sonnet 5 runs adaptive thinking when `thinking` is omitted. These are
          // mechanical extraction calls: thinking tokens would be billed at output
          // rates and eat into max_tokens for no quality gain. The Anthropic
          // adapter now sends `thinking: { type: 'disabled' }` on every call, so
          // this no longer depends on the constant being repeated here.
          //
          // The schema mirrors `isValidNormalizedItem` below. That predicate
          // silently FILTERS non-conforming entries and only throws when none
          // survive, so an unconstrained model dropping half a shopping list is
          // a quiet failure; constrained decoding removes the possibility.
          jsonSchema: NORMALIZED_GROCERY_ITEMS_SCHEMA,
          system: `You are a grocery shopping assistant. Convert recipe ingredients into real products you'd buy at a store. Combine duplicates. Use standard package sizes (1 lb chicken breast, 16 oz olive oil bottle, 18-count eggs, etc). Return JSON array of {originalItems: string[], productName: string, estimatedPrice: number, quantity: number, unit: string, isPantryStaple: boolean}. Mark common kitchen staples as isPantryStaple=true (salt, pepper, oil, butter, flour, sugar, baking powder, spices, vinegar, etc). Return raw JSON only, no markdown fences.`,
          messages: [
            {
              role: 'user',
              content: `Convert these recipe ingredients into purchasable grocery products:\n\n${items.map((item, i) => `${i + 1}. ${item}`).join('\n')}`,
            },
          ],
        })

        billed = true
        reportGroceryUsage(ai, response.usage)

        const cleaned = stripFences(joinTextBlocks(response.content))

        let parsed: unknown
        if (response.stop_reason === 'max_tokens') {
          // The response was fully billed; salvage the complete entries rather
          // than discarding it and charging the household for nothing.
          const salvaged = salvageTruncatedArray(cleaned)
          if (!salvaged || salvaged.length === 0) {
            throw new Error('AI response truncated — too many items')
          }
          console.warn(
            `[grocery] normalizeGroceryItems truncated; salvaged ${salvaged.length} item(s)`
          )
          parsed = salvaged
        } else {
          parsed = JSON.parse(cleaned)
        }

        if (!Array.isArray(parsed)) {
          throw new Error('AI response is not an array')
        }

        const valid = parsed.filter(isValidNormalizedItem)
        if (valid.length === 0) {
          throw new Error('AI response has invalid item structure')
        }

        return valid
      },
      async (usage) => {
        // Never throws; a metering failure must not fail an already-billed call.
        await recordUsage(householdId, 'grocery_normalize', usage, {
          items: items.length,
        })
      }
    )

    return result
  } catch (err) {
    // Only refund when nothing billable was produced.
    if (!billed) await refundAISlot(admin, householdId)
    throw err
  }
}

// ---------------------------------------------------------------------------
// OAuth helpers (stubbed)
// ---------------------------------------------------------------------------

export function getGroceryAuthUrl(service: GroceryService, redirectUri: string, state: string): string {
  const config = getServiceConfig(service)
  if (!config) return ''
  const params = new URLSearchParams({
    client_id: `${service.toUpperCase()}_CLIENT_ID_PLACEHOLDER`,
    redirect_uri: redirectUri,
    response_type: 'code',
    scope: 'cart:write catalog:read',
    state,
  })
  return `${config.checkoutBaseUrl}/oauth/authorize?${params.toString()}`
}

export async function exchangeGroceryCode(
  _code: string,
  _redirectUri: string
): Promise<GroceryOAuthTokens> {
  return {
    access_token: `mock_access_token_${Date.now()}`,
    refresh_token: `mock_refresh_token_${Date.now()}`,
    expires_in: 3600,
  }
}

export async function refreshGroceryToken(
  _refreshToken: string
): Promise<GroceryOAuthTokens> {
  return {
    access_token: `mock_access_token_${Date.now()}`,
    refresh_token: `mock_refresh_token_${Date.now()}`,
    expires_in: 3600,
  }
}

// ---------------------------------------------------------------------------
// Catalog search (stubbed)
// ---------------------------------------------------------------------------

const MOCK_PRODUCTS: Record<string, GroceryProduct> = {
  milk: {
    id: 'prod_milk_001',
    name: 'Organic Whole Milk, 1 gal',
    image_url: '/placeholder-product.png',
    price_cents: 599,
    unit: 'each',
    in_stock: true,
  },
  eggs: {
    id: 'prod_eggs_001',
    name: 'Large Brown Eggs, 12 ct',
    image_url: '/placeholder-product.png',
    price_cents: 449,
    unit: 'each',
    in_stock: true,
  },
  bread: {
    id: 'prod_bread_001',
    name: 'Whole Wheat Bread',
    image_url: '/placeholder-product.png',
    price_cents: 349,
    unit: 'each',
    in_stock: true,
  },
  chicken: {
    id: 'prod_chicken_001',
    name: 'Boneless Chicken Breast, 1 lb',
    image_url: '/placeholder-product.png',
    price_cents: 799,
    unit: 'per lb',
    in_stock: true,
  },
  rice: {
    id: 'prod_rice_001',
    name: 'Long Grain White Rice, 2 lb',
    image_url: '/placeholder-product.png',
    price_cents: 299,
    unit: 'each',
    in_stock: true,
  },
}

export async function searchGroceryCatalog(
  _accessToken: string,
  query: string
): Promise<GroceryProduct[]> {
  const lowerQuery = query.toLowerCase()
  const matched = Object.entries(MOCK_PRODUCTS).find(([key]) =>
    lowerQuery.includes(key)
  )

  if (matched) {
    return [matched[1]]
  }

  return [
    {
      id: `prod_generic_${Date.now()}`,
      name: query,
      image_url: '/placeholder-product.png',
      price_cents: 499,
      unit: 'each',
      in_stock: true,
    },
  ]
}

// ---------------------------------------------------------------------------
// Cart creation (stubbed)
// ---------------------------------------------------------------------------

export async function createGroceryCart(
  _accessToken: string,
  items: { product_id: string; quantity: number; original_text: string }[],
  service: GroceryService = 'walmart'
): Promise<GroceryCart> {
  const config = getServiceConfig(service)
  const cartId = `cart_${Date.now()}`
  const cartItems: GroceryCartItem[] = items.map((item) => ({
    product: {
      id: item.product_id,
      name: item.original_text,
      image_url: '/placeholder-product.png',
      price_cents: 499,
      unit: 'each',
      in_stock: true,
    },
    quantity: item.quantity,
    original_item_text: item.original_text,
  }))

  const totalCents = cartItems.reduce(
    (sum, ci) => sum + ci.product.price_cents * ci.quantity,
    0
  )

  const eta = new Date()
  eta.setHours(eta.getHours() + 2)

  return {
    id: cartId,
    items: cartItems,
    checkout_url: `${config?.checkoutBaseUrl ?? 'https://www.walmart.com/cart'}/${cartId}`,
    estimated_delivery: eta.toISOString(),
    total_cents: totalCents,
  }
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

export async function matchListItemsToProducts(
  accessToken: string,
  items: { text: string }[],
  service?: GroceryService,
  locationId?: string
): Promise<GroceryCartItem[]> {
  const results: GroceryCartItem[] = []

  // Use Kroger real API when service is kroger and locationId is available
  if (service === 'kroger' && locationId) {
    // Process in batches of 5 to avoid rate limits
    const BATCH_SIZE = 5
    for (let i = 0; i < items.length; i += BATCH_SIZE) {
      const batch = items.slice(i, i + BATCH_SIZE)
      const batchResults = await Promise.allSettled(
        batch.map(item => krogerSearchProducts(item.text, locationId!, accessToken))
      )

      // Check if any request failed with an auth error (expired token).
      // If so, the caller should catch the thrown error, refresh the token,
      // and retry the entire call.
      const authFailed = batchResults.some(
        r => r.status === 'rejected' && r.reason instanceof Error && r.reason.message.includes('authentication')
      )
      if (authFailed) {
        throw new Error('Kroger authentication failed')
      }

      for (let j = 0; j < batchResults.length; j++) {
        const result = batchResults[j]
        if (result.status === 'fulfilled' && result.value.length > 0) {
          const best = result.value[0]
          results.push({
            product: {
              id: best.upc,
              name: best.description,
              image_url: krogerGetProductImageUrl(best),
              price_cents: krogerGetProductPriceCents(best),
              unit: best.items[0]?.size ?? 'each',
              in_stock: true,
            },
            quantity: 1,
            original_item_text: batch[j].text,
          })
        }
      }
    }
    return results
  }

  // Default: use stubbed catalog search
  for (const item of items) {
    const products = await searchGroceryCatalog(accessToken, item.text)
    if (products.length > 0) {
      results.push({
        product: products[0],
        quantity: 1,
        original_item_text: item.text,
      })
    }
  }

  return results
}
