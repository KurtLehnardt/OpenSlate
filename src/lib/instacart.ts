/**
 * Instacart Connect API integration (stubbed).
 *
 * All API calls return mock data. Replace with real Instacart Connect API
 * calls once partnership access is granted.
 *
 * TODO: Replace stubs with real Instacart Connect API when available.
 * Docs: https://docs.instacart.com/connect/
 */

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export interface InstacartProduct {
  id: string
  name: string
  image_url: string
  price_cents: number
  unit: string
  in_stock: boolean
}

export interface InstacartCartItem {
  product: InstacartProduct
  quantity: number
  original_item_text: string
}

export interface InstacartCart {
  id: string
  items: InstacartCartItem[]
  checkout_url: string
  estimated_delivery: string | null
  total_cents: number
}

export interface InstacartOAuthTokens {
  access_token: string
  refresh_token: string
  expires_in: number
}

// ---------------------------------------------------------------------------
// OAuth helpers (stubbed)
// ---------------------------------------------------------------------------

/**
 * Generate the OAuth authorization URL for Instacart Connect.
 * TODO: Replace with real client ID and redirect URI from Instacart dashboard.
 */
export function getInstacartAuthUrl(redirectUri: string, state: string): string {
  // TODO: Replace with real Instacart Connect OAuth URL
  const params = new URLSearchParams({
    client_id: 'INSTACART_CLIENT_ID_PLACEHOLDER',
    redirect_uri: redirectUri,
    response_type: 'code',
    scope: 'cart:write catalog:read',
    state,
  })
  return `https://connect.instacart.com/oauth/authorize?${params.toString()}`
}

/**
 * Exchange an authorization code for tokens.
 * TODO: Replace with real API call to Instacart token endpoint.
 */
export async function exchangeInstacartCode(
  code: string,
  _redirectUri: string
): Promise<InstacartOAuthTokens> {
  // TODO: Replace with real Instacart Connect token exchange
  console.log('[Instacart stub] Exchanging code:', code)
  return {
    access_token: `mock_access_token_${Date.now()}`,
    refresh_token: `mock_refresh_token_${Date.now()}`,
    expires_in: 3600,
  }
}

/**
 * Refresh an expired access token.
 * TODO: Replace with real API call to Instacart refresh endpoint.
 */
export async function refreshInstacartToken(
  _refreshToken: string
): Promise<InstacartOAuthTokens> {
  // TODO: Replace with real Instacart Connect token refresh
  return {
    access_token: `mock_access_token_${Date.now()}`,
    refresh_token: `mock_refresh_token_${Date.now()}`,
    expires_in: 3600,
  }
}

// ---------------------------------------------------------------------------
// Catalog search (stubbed)
// ---------------------------------------------------------------------------

const MOCK_PRODUCTS: Record<string, InstacartProduct> = {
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

/**
 * Search the Instacart catalog for a product by query string.
 * TODO: Replace with real Instacart Connect catalog search API.
 */
export async function searchInstacartCatalog(
  _accessToken: string,
  query: string
): Promise<InstacartProduct[]> {
  // TODO: Replace with real Instacart Connect API call
  // POST https://connect.instacart.com/v2/catalog/search
  console.log('[Instacart stub] Catalog search:', query)

  const lowerQuery = query.toLowerCase()
  const matched = Object.entries(MOCK_PRODUCTS).find(([key]) =>
    lowerQuery.includes(key)
  )

  if (matched) {
    return [matched[1]]
  }

  // Return a generic mock product for any unmatched item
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

/**
 * Create an Instacart cart with the given items and return a checkout URL.
 * TODO: Replace with real Instacart Connect cart creation API.
 */
export async function createInstacartCart(
  _accessToken: string,
  items: { product_id: string; quantity: number; original_text: string }[]
): Promise<InstacartCart> {
  // TODO: Replace with real Instacart Connect API call
  // POST https://connect.instacart.com/v2/carts
  console.log('[Instacart stub] Creating cart with', items.length, 'items')

  const cartId = `cart_${Date.now()}`
  const cartItems: InstacartCartItem[] = items.map((item) => ({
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

  // Simulated delivery ETA: 2 hours from now
  const eta = new Date()
  eta.setHours(eta.getHours() + 2)

  return {
    id: cartId,
    items: cartItems,
    checkout_url: `https://www.instacart.com/store/checkout/${cartId}`,
    estimated_delivery: eta.toISOString(),
    total_cents: totalCents,
  }
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/**
 * Match list items to Instacart products. Returns matched cart items.
 * TODO: Improve matching logic with real catalog data.
 */
export async function matchListItemsToProducts(
  accessToken: string,
  items: { text: string }[]
): Promise<InstacartCartItem[]> {
  const results: InstacartCartItem[] = []

  for (const item of items) {
    const products = await searchInstacartCatalog(accessToken, item.text)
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

/**
 * Format cents as a dollar string.
 */
export function formatPrice(cents: number): string {
  return `$${(cents / 100).toFixed(2)}`
}
