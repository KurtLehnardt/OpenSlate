/**
 * Grocery delivery service integration (stubbed).
 *
 * All API calls return mock data. Replace with real API
 * calls once service partnerships are active.
 */

import Anthropic from '@anthropic-ai/sdk'
import {
  searchProducts as krogerSearchProducts,
  getProductImageUrl as krogerGetProductImageUrl,
  getProductPriceCents as krogerGetProductPriceCents,
} from '@/lib/kroger'

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export type GroceryService = 'walmart' | 'instacart' | 'amazon_fresh' | 'kroger' | 'none'

export interface GroceryServiceConfig {
  id: GroceryService
  name: string
  color: string
  bgClass: string
  hoverBgClass: string
  checkoutBaseUrl: string
}

export const GROCERY_SERVICES: Record<Exclude<GroceryService, 'none'>, GroceryServiceConfig> = {
  walmart: {
    id: 'walmart',
    name: 'Walmart',
    color: '#0071CE',
    bgClass: 'bg-[#0071CE]',
    hoverBgClass: 'hover:bg-[#005EA6]',
    checkoutBaseUrl: 'https://www.walmart.com/cart',
  },
  instacart: {
    id: 'instacart',
    name: 'Instacart',
    color: '#43B02A',
    bgClass: 'bg-[#43B02A]',
    hoverBgClass: 'hover:bg-[#3a9a24]',
    checkoutBaseUrl: 'https://www.instacart.com/store/checkout',
  },
  amazon_fresh: {
    id: 'amazon_fresh',
    name: 'Amazon Fresh',
    color: '#FF9900',
    bgClass: 'bg-[#FF9900]',
    hoverBgClass: 'hover:bg-[#E68A00]',
    checkoutBaseUrl: 'https://www.amazon.com/alm/storefront',
  },
  kroger: {
    id: 'kroger',
    name: 'Kroger',
    color: '#1952A2',
    bgClass: 'bg-[#1952A2]',
    hoverBgClass: 'hover:bg-[#143D7A]',
    checkoutBaseUrl: 'https://www.kroger.com/cart',
  },
}

export function getServiceConfig(service: GroceryService): GroceryServiceConfig | null {
  if (service === 'none') return null
  return GROCERY_SERVICES[service] ?? null
}

export interface GroceryProduct {
  id: string
  name: string
  image_url: string
  price_cents: number
  unit: string
  in_stock: boolean
}

export interface GroceryCartItem {
  product: GroceryProduct
  quantity: number
  original_item_text: string
}

export interface GroceryCart {
  id: string
  items: GroceryCartItem[]
  checkout_url: string
  estimated_delivery: string | null
  total_cents: number
}

export interface GroceryOAuthTokens {
  access_token: string
  refresh_token: string
  expires_in: number
}

export interface NormalizedItem {
  originalItems: string[]  // which raw ingredients this covers
  productName: string      // "Olive Oil, Extra Virgin, 16 oz"
  estimatedPrice: number
  quantity: number
  unit: string
  isPantryStaple: boolean
}

// ---------------------------------------------------------------------------
// AI-powered grocery normalization
// ---------------------------------------------------------------------------

let aiClient: Anthropic | null = null

function getAIClient(): Anthropic {
  if (!aiClient) {
    const apiKey = process.env.ANTHROPIC_API_KEY
    if (!apiKey) throw new Error('ANTHROPIC_API_KEY not configured')
    aiClient = new Anthropic({ apiKey })
  }
  return aiClient
}

const GROCERY_AI_MODEL = 'claude-sonnet-4-20250514'

export async function normalizeGroceryItems(items: string[]): Promise<NormalizedItem[]> {
  if (items.length === 0) return []

  // Skip AI for very large lists — too slow and expensive
  if (items.length > 40) {
    throw new Error(`Too many items for AI normalization (${items.length}). Using fallback.`)
  }

  const ai = getAIClient()

  const response = await ai.messages.create({
    model: GROCERY_AI_MODEL,
    max_tokens: 8192,
    system: `You are a grocery shopping assistant. Convert recipe ingredients into real products you'd buy at a store. Combine duplicates. Use standard package sizes (1 lb chicken breast, 16 oz olive oil bottle, 18-count eggs, etc). Return JSON array of {originalItems: string[], productName: string, estimatedPrice: number, quantity: number, unit: string, isPantryStaple: boolean}. Mark common kitchen staples as isPantryStaple=true (salt, pepper, oil, butter, flour, sugar, baking powder, spices, vinegar, etc). Return raw JSON only, no markdown fences.`,
    messages: [
      {
        role: 'user',
        content: `Convert these recipe ingredients into purchasable grocery products:\n\n${items.map((item, i) => `${i + 1}. ${item}`).join('\n')}`,
      },
    ],
  })

  if (response.stop_reason === 'max_tokens') {
    throw new Error('AI response truncated — too many items')
  }

  const text = response.content[0]
  if (text.type !== 'text') {
    throw new Error('Unexpected response type from AI')
  }

  let cleaned = text.text.trim()
  if (cleaned.startsWith('```')) {
    cleaned = cleaned.replace(/^```(?:json)?\s*\n?/, '').replace(/\n?```\s*$/, '')
  }

  const parsed = JSON.parse(cleaned) as NormalizedItem[]

  if (!Array.isArray(parsed)) {
    throw new Error('AI response is not an array')
  }

  // Validate each item
  for (const item of parsed) {
    if (
      !Array.isArray(item.originalItems) ||
      typeof item.productName !== 'string' ||
      typeof item.estimatedPrice !== 'number' ||
      typeof item.quantity !== 'number' ||
      typeof item.unit !== 'string' ||
      typeof item.isPantryStaple !== 'boolean'
    ) {
      throw new Error('AI response has invalid item structure')
    }
  }

  return parsed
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

export function formatPrice(cents: number): string {
  return `$${(cents / 100).toFixed(2)}`
}
