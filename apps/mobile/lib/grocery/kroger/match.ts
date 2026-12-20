/**
 * Turns Kroger product answers into rows the send screen can show, and ranks the best three for
 * a list item. Kroger's terms forbid changing product data, so nothing about a product is edited
 * here: values are copied as returned and the ranking only chooses and orders products.
 */
import { safeImageUrl } from './image-url'

export interface KrogerPrice {
  regular: number | null
  promo: number | null
}

export interface KrogerProduct {
  productId: string
  upc: string
  /** Exactly as returned. Never shortened. */
  description: string
  brand: string | null
  size: string | null
  price: KrogerPrice | null
  stockLevel: string | null
  imageUrl: string | null
  /** The most that can be ordered at once, when Kroger says. */
  maxQuantity: number | null
}

function str(v: unknown): string | null {
  return typeof v === 'string' && v.trim() !== '' ? v : null
}

function num(v: unknown): number | null {
  return typeof v === 'number' && Number.isFinite(v) ? v : null
}

function obj(v: unknown): Record<string, unknown> | null {
  return v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : null
}

/** The picture to show: the front view when there is one, a medium size when there is one. */
export function pickImageUrl(images: unknown): string | null {
  if (!Array.isArray(images)) return null
  const list = images.map(obj).filter((i): i is Record<string, unknown> => i !== null)
  const ordered = [...list.filter((i) => i.default === true), ...list.filter((i) => i.perspective === 'front' && i.default !== true), ...list]
  for (const image of ordered) {
    const sizes = Array.isArray(image.sizes) ? image.sizes.map(obj).filter((s): s is Record<string, unknown> => s !== null) : []
    const medium = sizes.find((s) => s.size === 'medium')
    for (const s of medium ? [medium, ...sizes] : sizes) {
      const url = safeImageUrl(s.url)
      if (url) return url
    }
  }
  return null
}

/** One entry of the Products API `data` array; null when it lacks what a cart add needs (an id and a UPC). */
export function parseProduct(raw: unknown): KrogerProduct | null {
  const p = obj(raw)
  if (!p) return null
  const productId = str(p.productId)
  const upc = str(p.upc)
  const description = str(p.description)
  if (!productId || !upc || !description) return null
  const item = Array.isArray(p.items) ? obj(p.items[0]) : null
  const priceObj = item ? obj(item.price) : null
  const restrictions = obj(p.retstrictions) ?? obj(p.restrictions)
  const maxQuantity = num(restrictions?.maximumOrderQuantity)
  return {
    productId,
    upc,
    description,
    brand: str(p.brand),
    size: item ? str(item.size) : null,
    price: priceObj ? { regular: num(priceObj.regular), promo: num(priceObj.promo) } : null,
    stockLevel: item ? str(obj(item.inventory)?.stockLevel) : null,
    imageUrl: pickImageUrl(p.images),
    maxQuantity: maxQuantity !== null && maxQuantity >= 1 ? Math.floor(maxQuantity) : null,
  }
}

export function parseProducts(body: unknown): KrogerProduct[] {
  const data = obj(body)?.data
  if (!Array.isArray(data)) return []
  const out: KrogerProduct[] = []
  for (const entry of data) {
    const p = parseProduct(entry)
    if (p) out.push(p)
  }
  return out
}

export const MAX_SEARCH_WORDS = 8
export const MIN_SEARCH_CHARS = 3

/** The words sent to Kroger for a list item, or null when the item is too short to search. Kroger allows at most 8 words. */
export function searchTermFor(itemText: string): string | null {
  const words = itemText
    .replace(/[^\p{L}\p{N}%&'.-]+/gu, ' ')
    .trim()
    .split(/\s+/)
    .filter((w) => w !== '')
    .slice(0, MAX_SEARCH_WORDS)
  const term = words.join(' ')
  return term.length >= MIN_SEARCH_CHARS ? term : null
}

function words(text: string): string[] {
  return text.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter((w) => w !== '')
}

function wordMatches(itemWord: string, haystack: Set<string>): boolean {
  if (haystack.has(itemWord)) return true
  // "tomatoes" finds "tomato", "eggs" finds "egg".
  if (itemWord.length > 3 && itemWord.endsWith('es') && haystack.has(itemWord.slice(0, -2))) return true
  if (itemWord.length > 2 && itemWord.endsWith('s') && haystack.has(itemWord.slice(0, -1))) return true
  return false
}

export const TOP_MATCHES = 3

/**
 * The best three for an item: most of the item's words in the description or brand first, then
 * products Kroger does not mark temporarily out of stock, then products with a price, then
 * Kroger's own order. Products with the same upc appear once.
 */
export function rankProducts(itemText: string, products: readonly KrogerProduct[]): KrogerProduct[] {
  const itemWords = words(itemText)
  const seen = new Set<string>()
  const scored = products
    .filter((p) => {
      if (seen.has(p.upc)) return false
      seen.add(p.upc)
      return true
    })
    .map((p, index) => {
      const hay = new Set(words(`${p.description} ${p.brand ?? ''}`))
      return {
        p,
        index,
        hits: itemWords.filter((w) => wordMatches(w, hay)).length,
        available: p.stockLevel === 'TEMPORARILY_OUT_OF_STOCK' ? 0 : 1,
        priced: p.price && (p.price.regular !== null || p.price.promo !== null) ? 1 : 0,
      }
    })
  scored.sort((a, b) => b.hits - a.hits || b.available - a.available || b.priced - a.priced || a.index - b.index)
  return scored.slice(0, TOP_MATCHES).map((s) => s.p)
}

/** The price Kroger lists for the shopper: the promo price when there is one, else the regular price. Null when none. */
export function shownPrice(price: KrogerPrice | null): { amount: number; regular: number | null } | null {
  if (!price) return null
  if (price.promo !== null && price.promo > 0) return { amount: price.promo, regular: price.regular }
  if (price.regular !== null) return { amount: price.regular, regular: null }
  return null
}

export function formatDollars(amount: number): string {
  return `$${amount.toFixed(2)}`
}
