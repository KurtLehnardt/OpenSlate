import { describe, it, expect, vi } from 'vitest'

// Mock the kroger module to avoid real API calls
vi.mock('@/lib/kroger', () => ({
  searchProducts: vi.fn(),
  getProductImageUrl: vi.fn(() => '/mock-image.png'),
  getProductPriceCents: vi.fn(() => 399),
}))

// Mock the Anthropic SDK
vi.mock('@anthropic-ai/sdk', () => ({
  default: vi.fn(),
}))

import {
  searchGroceryCatalog,
  matchListItemsToProducts,
  formatPrice,
  getServiceConfig,
  createGroceryCart,
} from '@/lib/grocery'

describe('searchGroceryCatalog', () => {
  it('returns matching mock product for known items', async () => {
    const results = await searchGroceryCatalog('token', 'I need some milk')
    expect(results).toHaveLength(1)
    expect(results[0].name).toContain('Milk')
  })

  it('returns matching product for eggs', async () => {
    const results = await searchGroceryCatalog('token', 'eggs')
    expect(results).toHaveLength(1)
    expect(results[0].name).toContain('Eggs')
  })

  it('returns generic product for unknown items', async () => {
    const results = await searchGroceryCatalog('token', 'dragon fruit')
    expect(results).toHaveLength(1)
    expect(results[0].name).toBe('dragon fruit')
    expect(results[0].price_cents).toBe(499)
  })
})

describe('matchListItemsToProducts (stubbed/default path)', () => {
  it('matches items to products using stub catalog', async () => {
    const items = [{ text: 'milk' }, { text: 'eggs' }, { text: 'bread' }]
    const result = await matchListItemsToProducts('token', items)
    expect(result).toHaveLength(3)
    expect(result[0].original_item_text).toBe('milk')
    expect(result[1].original_item_text).toBe('eggs')
    expect(result[2].original_item_text).toBe('bread')
  })

  it('returns empty array for empty items', async () => {
    const result = await matchListItemsToProducts('token', [])
    expect(result).toHaveLength(0)
  })

  it('each result has quantity 1', async () => {
    const items = [{ text: 'chicken' }]
    const result = await matchListItemsToProducts('token', items)
    expect(result[0].quantity).toBe(1)
  })

  it('handles unknown items with generic product', async () => {
    const items = [{ text: 'unicorn tears' }]
    const result = await matchListItemsToProducts('token', items)
    expect(result).toHaveLength(1)
    expect(result[0].product.name).toBe('unicorn tears')
  })
})

describe('formatPrice', () => {
  it('formats cents to dollar string', () => {
    expect(formatPrice(599)).toBe('$5.99')
  })

  it('formats zero cents', () => {
    expect(formatPrice(0)).toBe('$0.00')
  })

  it('formats single-digit cents with leading zero', () => {
    expect(formatPrice(5)).toBe('$0.05')
  })

  it('formats large amounts', () => {
    expect(formatPrice(12345)).toBe('$123.45')
  })

  it('formats exact dollar amounts', () => {
    expect(formatPrice(1000)).toBe('$10.00')
  })
})

describe('getServiceConfig', () => {
  it('returns config for walmart', () => {
    const config = getServiceConfig('walmart')
    expect(config).not.toBeNull()
    expect(config!.name).toBe('Walmart')
  })

  it('returns config for kroger', () => {
    const config = getServiceConfig('kroger')
    expect(config).not.toBeNull()
    expect(config!.name).toBe('Kroger')
  })

  it('returns null for none', () => {
    expect(getServiceConfig('none')).toBeNull()
  })
})

describe('createGroceryCart', () => {
  it('creates cart with correct total', async () => {
    const items = [
      { product_id: 'p1', quantity: 2, original_text: 'Milk' },
      { product_id: 'p2', quantity: 1, original_text: 'Bread' },
    ]
    const cart = await createGroceryCart('token', items)
    // Each item is 499 cents
    expect(cart.total_cents).toBe(2 * 499 + 1 * 499)
    expect(cart.items).toHaveLength(2)
    expect(cart.checkout_url).toContain('walmart.com')
  })

  it('creates cart with custom service', async () => {
    const items = [{ product_id: 'p1', quantity: 1, original_text: 'Rice' }]
    const cart = await createGroceryCart('token', items, 'kroger')
    expect(cart.checkout_url).toContain('kroger.com')
  })
})
