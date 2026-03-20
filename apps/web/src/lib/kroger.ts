/**
 * Kroger API client library.
 *
 * Handles OAuth (client credentials, authorization code, refresh),
 * product search, cart management, and location lookup.
 */

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------

const KROGER_API = 'https://api.kroger.com/v1'

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export interface KrogerProduct {
  productId: string
  upc: string
  description: string
  brand: string
  images: { perspective: string; sizes: { size: string; url: string }[] }[]
  items: { price?: { regular: number; promo?: number }; size?: string }[]
}

export interface KrogerLocation {
  locationId: string
  name: string
  address: { addressLine1: string; city: string; state: string; zipCode: string }
  chain: string
}

// ---------------------------------------------------------------------------
// Client credentials token (cached in memory)
// ---------------------------------------------------------------------------

let clientToken: { token: string; expiresAt: number } | null = null

function getKrogerCredentials(): { clientId: string; clientSecret: string } {
  const clientId = process.env.KROGER_CLIENT_ID
  const clientSecret = process.env.KROGER_CLIENT_SECRET
  if (!clientId || !clientSecret) {
    throw new Error('KROGER_CLIENT_ID and KROGER_CLIENT_SECRET must be configured')
  }
  return { clientId, clientSecret }
}

export async function getClientCredentialsToken(): Promise<string> {
  // Return cached token if still valid (with 60s buffer)
  if (clientToken && Date.now() < clientToken.expiresAt - 60_000) {
    return clientToken.token
  }

  const { clientId, clientSecret } = getKrogerCredentials()
  const basicAuth = Buffer.from(`${clientId}:${clientSecret}`).toString('base64')

  const res = await fetch(`${KROGER_API}/connect/oauth2/token`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/x-www-form-urlencoded',
      Authorization: `Basic ${basicAuth}`,
    },
    body: new URLSearchParams({
      grant_type: 'client_credentials',
      scope: 'product.compact',
    }),
  })

  if (!res.ok) {
    const errBody = await res.text()
    throw new Error(`Failed to get Kroger client credentials token: ${errBody}`)
  }

  const data: { access_token: string; expires_in: number } = await res.json()

  clientToken = {
    token: data.access_token,
    expiresAt: Date.now() + data.expires_in * 1000,
  }

  return clientToken.token
}

// ---------------------------------------------------------------------------
// Authorization code exchange
// ---------------------------------------------------------------------------

export async function exchangeAuthCode(
  code: string,
  redirectUri: string
): Promise<{ access_token: string; refresh_token: string; expires_in: number }> {
  const { clientId, clientSecret } = getKrogerCredentials()
  const basicAuth = Buffer.from(`${clientId}:${clientSecret}`).toString('base64')

  const res = await fetch(`${KROGER_API}/connect/oauth2/token`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/x-www-form-urlencoded',
      Authorization: `Basic ${basicAuth}`,
    },
    body: new URLSearchParams({
      grant_type: 'authorization_code',
      code,
      redirect_uri: redirectUri,
    }),
  })

  if (!res.ok) {
    const errBody = await res.text()
    throw new Error(`Failed to exchange Kroger auth code: ${errBody}`)
  }

  return res.json()
}

// ---------------------------------------------------------------------------
// Token refresh
// ---------------------------------------------------------------------------

export async function refreshKrogerToken(
  refreshToken: string
): Promise<{ access_token: string; refresh_token?: string; expires_in: number }> {
  const { clientId, clientSecret } = getKrogerCredentials()
  const basicAuth = Buffer.from(`${clientId}:${clientSecret}`).toString('base64')

  const res = await fetch(`${KROGER_API}/connect/oauth2/token`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/x-www-form-urlencoded',
      Authorization: `Basic ${basicAuth}`,
    },
    body: new URLSearchParams({
      grant_type: 'refresh_token',
      refresh_token: refreshToken,
    }),
  })

  if (!res.ok) {
    const errBody = await res.text()
    throw new Error(`Failed to refresh Kroger token: ${errBody}`)
  }

  return res.json()
}

// ---------------------------------------------------------------------------
// Product search
// ---------------------------------------------------------------------------

export async function searchProducts(
  query: string,
  locationId: string,
  accessToken?: string
): Promise<KrogerProduct[]> {
  try {
    const token = accessToken ?? (await getClientCredentialsToken())

    const params = new URLSearchParams({
      'filter.term': query,
      'filter.locationId': locationId,
      'filter.limit': '5',
    })

    const res = await fetch(`${KROGER_API}/products?${params.toString()}`, {
      headers: { Authorization: `Bearer ${token}` },
    })

    if (!res.ok) {
      if (res.status === 401) {
        throw new Error('Kroger authentication failed')
      }
      return []
    }

    const data: { data: KrogerProduct[] } = await res.json()
    return data.data ?? []
  } catch (err) {
    if (err instanceof Error && err.message.includes('authentication')) {
      throw err
    }
    console.error('Kroger product search failed:', err)
    return []
  }
}

// ---------------------------------------------------------------------------
// Add to cart
// ---------------------------------------------------------------------------

export async function addToCart(
  accessToken: string,
  items: { upc: string; quantity: number }[]
): Promise<void> {
  const res = await fetch(`${KROGER_API}/cart/add`, {
    method: 'PUT',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${accessToken}`,
    },
    body: JSON.stringify({ items }),
  })

  if (!res.ok) {
    const errBody = await res.text()
    throw new Error(`Failed to add items to Kroger cart: ${errBody}`)
  }
}

// ---------------------------------------------------------------------------
// Location search
// ---------------------------------------------------------------------------

export async function searchLocations(zipCode: string): Promise<KrogerLocation[]> {
  try {
    const token = await getClientCredentialsToken()

    const params = new URLSearchParams({
      'filter.zipCode.near': zipCode,
      'filter.limit': '5',
    })

    const res = await fetch(`${KROGER_API}/locations?${params.toString()}`, {
      headers: { Authorization: `Bearer ${token}` },
    })

    if (!res.ok) {
      if (res.status === 401) {
        throw new Error('Kroger authentication failed')
      }
      return []
    }

    const data: { data: KrogerLocation[] } = await res.json()
    return data.data ?? []
  } catch (err) {
    if (err instanceof Error && err.message.includes('authentication')) {
      throw err
    }
    console.error('Kroger location search failed:', err)
    return []
  }
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/** Get the best product image URL (front perspective, medium or large size). */
export function getProductImageUrl(product: KrogerProduct): string {
  const frontImage = product.images.find((img) => img.perspective === 'front')
  const imageGroup = frontImage ?? product.images[0]
  if (!imageGroup) return ''

  const large = imageGroup.sizes.find((s) => s.size === 'large')
  const medium = imageGroup.sizes.find((s) => s.size === 'medium')
  return large?.url ?? medium?.url ?? imageGroup.sizes[0]?.url ?? ''
}

/** Get the product price in cents (promo price preferred over regular). */
export function getProductPriceCents(product: KrogerProduct): number {
  const item = product.items[0]
  if (!item?.price) return 0
  const dollars = item.price.promo ?? item.price.regular
  return Math.round(dollars * 100)
}
