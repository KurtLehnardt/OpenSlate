/**
 * Grocery service configuration, shared types, and pure display helpers.
 *
 * This module is deliberately free of server-only dependencies (no Anthropic
 * SDK, no Kroger client, no secrets) so that `'use client'` components can
 * import the branding config and formatters WITHOUT dragging the Anthropic SDK
 * into the browser bundle.
 *
 * Server-only grocery logic (AI normalisation, OAuth, catalog search, carts)
 * lives in `@/lib/grocery`, which is marked `server-only`.
 */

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
// Service registry
// ---------------------------------------------------------------------------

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

export function formatPrice(cents: number): string {
  return `$${(cents / 100).toFixed(2)}`
}
