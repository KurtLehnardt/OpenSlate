/**
 * Turns Kroger product answers into rows the send screen can show, and ranks them for a list item
 * or for the words the shopper typed. Kroger's terms forbid changing product data, so nothing about a product is edited
 * here: values are copied as returned and the ranking only chooses and orders products.
 */
import { parseIngredientLine } from '@skylite/shared'
import { KINDS, NUMBERED_NAMES } from '../../list-organize'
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
/** The longest term sent: room for 8 long words, and a bound on the request's address. */
export const MAX_SEARCH_CHARS = 100
/** Products asked for in one request. */
export const SEARCH_PAGE_SIZE = 10
/** The most filter.start ("the number of products to skip") may be, by the Products API reference. */
export const MAX_SEARCH_START = 250

/** One page of a product search. */
export interface ProductPage {
  products: KrogerProduct[]
  /** Where the next page starts; null when there is none. */
  nextStart: number | null
}

/**
 * Where the page after the one that started at `start` begins. Kroger reports the total in
 * `meta.pagination`; without it, a full page means there may be more. Null past filter.start's limit.
 */
export function nextPageStart(body: unknown, start: number): number | null {
  const data = obj(body)?.data
  const returned = Array.isArray(data) ? data.length : 0
  const total = num(obj(obj(obj(body)?.meta)?.pagination)?.total)
  const next = start + SEARCH_PAGE_SIZE
  if (returned === 0 || next > MAX_SEARCH_START) return null
  return (total === null ? returned >= SEARCH_PAGE_SIZE : next < total) ? next : null
}

const SIZE_UNITS = new Set(['l', 'ml', 'liter', 'litre', 'gallon', 'quart', 'pack', 'package'])
// "4 C batteries": a single capital letter after the amount is a product size, not a cup.
const CAPITAL_UNIT = /^[\d\s./\u00bc-\u00be\u2150-\u215e-]+\s[A-Z]\s+\S/u

const NUMBER = String.raw`(?:\d+\s+\d+\/\d+|\d+\/\d+|\d+(?:\.\d+)?\s?[\u00bc-\u00be\u2150-\u215e]|\d+(?:\.\d+)?|[\u00bc-\u00be\u2150-\u215e])`
/**
 * A count in front: "7 ", "1 1/2 ", "2-3 ", "2x ". A space must follow the number, so "7up", "7-Up",
 * "5-hour" and "2% milk" are not counts, and neither is the first number of "2 x 4".
 */
const COUNT = new RegExp(String.raw`^(${NUMBER}(?:\s*(?:-|\u2013|to)\s*${NUMBER})?)(?:\s*[x\u00d7])?\s+(?![x\u00d7]\s)(?=[\p{L}(]|\d+(?:\.\d+)?%)`, 'u')
/** A multiplier behind, as the ingredient parser knows it: "eggs x2". */
const TIMES_AFTER = /\s+[x\u00d7] ?[1-9]\d{0,2}$/i
/** Names that begin with a number, besides the ones the list's Organize already knows. */
const MORE_NUMBERED_NAMES = /^(?:57 sauce|1 a day|8 o['\u2019]?clock)\b/i
/** What a recipe line ends with that says nothing about what to buy: "salt, to taste". */
const USAGE_NOTE = /(?:(?:,\s*|\s+)\(?(?:to taste|as needed|for serving|to serve|for garnish|to garnish|for frying|for greasing|optional)\)?)+$/i

/**
 * What follows a plain count, as written: "7 potatoes" gives "potatoes". Null when `text` does not
 * start with one: no number, a unit after it ("2 lbs", "2 liter", "4 C"), a name that begins with a
 * number ("7 Up"), a word that says what the number is ("9 volt", "12 grain"), or a number nobody
 * counts to ("00 flour", "409 cleaner").
 */
function afterCount(text: string): string | null {
  if (NUMBERED_NAMES.test(text) || MORE_NUMBERED_NAMES.test(text)) return null
  const count = COUNT.exec(text)
  if (!count || /^(?:0\d|\d{3})/.test(count[1]) || parseIngredientLine(text).unit !== null) return null
  const rest = text.slice(count[0].length)
  return KINDS.has(rest.split(/\s+/)[0].toLowerCase()) ? null : rest
}

/**
 * The item's core name: "1 cup milk" is "milk", "7 potatoes" is "potatoes", "salt, to taste" is
 * "salt". An amount with a unit, or a plain count, comes off through the shared ingredient parser,
 * which also drops the notes and size words ("3 large eggs, beaten" is "eggs"). A list item with
 * neither ("milk, 2%", "yogurt (greek)", "7 Up") is the shopper's product choice and goes out as
 * written. Falls back to the original text when nothing useful is left.
 */
export function coreName(itemText: string): string {
  const original = itemText.trim()
  const text = original.replace(USAGE_NOTE, '').replace(TIMES_AFTER, '')
  const plain = text.length < MIN_SEARCH_CHARS ? original : text
  const parsed = parseIngredientLine(text)
  if (parsed.unit === null) {
    if (afterCount(text) === null) return plain
  } else if (parsed.quantity === null || SIZE_UNITS.has(parsed.unit) || CAPITAL_UNIT.test(text)) {
    // Size and package units describe the product ("2 liter Coke", "24 pack water"), so keep them.
    return plain
  }
  const core = parsed.item.trim()
  // Nothing left, a bare number, or too short to search: send what was typed.
  if (core.length < MIN_SEARCH_CHARS || /^[\d\s.,/\u00bc-\u00be\u2150-\u215e-]+$/u.test(core)) return original
  return core
}

/** The words as Kroger takes them: at most 8 and 100 characters, at least 3 characters in all, or null. */
function termFrom(text: string): string | null {
  const words = text
    .replace(/[^\p{L}\p{N}%&'.-]+/gu, ' ')
    .trim()
    .split(/\s+/)
    .filter((w) => w !== '')
    .slice(0, MAX_SEARCH_WORDS)
  // Whole words while they fit; counted in code points, so no letter is cut in half.
  while (words.length > 1 && [...words.join(' ')].length > MAX_SEARCH_CHARS) words.pop()
  const term = [...words.join(' ')].slice(0, MAX_SEARCH_CHARS).join('')
  return term.length >= MIN_SEARCH_CHARS ? term : null
}

/** The words sent to Kroger for a list item, or null when the item is too short to search. */
export function searchTermFor(itemText: string): string | null {
  return termFrom(coreName(itemText))
}

/**
 * The words sent for what the shopper typed. A plain count comes off by the list item's rule, because
 * "7 potatoes" finds the wrong products wherever it was typed. Everything else stays, an amount with a
 * unit too ("2 cups oat milk"). Null when too short.
 */
export function typedTerm(typed: string): string | null {
  const text = typed.trim().replace(TIMES_AFTER, '')
  return termFrom(afterCount(text) ?? text) ?? termFrom(typed)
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

/** Words that mark a different kind of product (candy, chocolate) when the item itself does not ask for them. */
const OFF_CATEGORY_WORDS = ['candy', 'candies', 'chocolate']

/** How many matches a row lists at first, and how many more each "See more" adds. */
export const TOP_MATCHES = 3

/** The products in the order to show them for a list item. See rankByWords. */
export function rankProducts(itemText: string, products: readonly KrogerProduct[]): KrogerProduct[] {
  return rankByWords(coreName(itemText), products)
}

/**
 * All the products, best first: most of the wanted words in the description or brand (plurals count)
 * first, then fewer unrelated category words (candy, chocolate) that were not asked for, then
 * products Kroger does not mark temporarily out of stock, then products with a price, then Kroger's
 * own order. Products with the same upc appear once.
 */
export function rankByWords(wanted: string, products: readonly KrogerProduct[]): KrogerProduct[] {
  const itemWords = words(wanted)
  const squash = (t: string) => t.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '')
  const itemKey = squash(wanted)
  const asked = (w: string) => itemWords.some((iw) => iw === w || wordMatches(iw, new Set([w])) || wordMatches(w, new Set([iw])))
  const seen = new Set<string>()
  const scored = products
    .filter((p) => {
      if (seen.has(p.upc)) return false
      seen.add(p.upc)
      return true
    })
    .map((p, index) => {
      const hay = new Set(words(`${p.description} ${p.brand ?? ''}`))
      const brandWords = new Set(words(p.brand ?? ''))
      const hits = itemWords.filter((w) => wordMatches(w, hay)).length
      return {
        p,
        index,
        hits,
        // A product named for the brand the shopper typed ("Hershey's", "Snickers") is the thing asked for.
        off: (() => { const named = [...brandWords].filter((b) => b.length > 2); const bk = squash(p.brand ?? ''); return (named.length > 0 && named.every(asked)) || (bk.length >= 3 && (itemKey === bk || itemKey === `${bk}s`)) })()
          ? 0
          : OFF_CATEGORY_WORDS.filter((w) => hay.has(w) && !asked(w)).length,
        available: p.stockLevel === 'TEMPORARILY_OUT_OF_STOCK' ? 0 : 1,
        priced: p.price && (p.price.regular !== null || p.price.promo !== null) ? 1 : 0,
      }
    })
  scored.sort((a, b) => b.hits - a.hits || a.off - b.off || b.available - a.available || b.priced - a.priced || a.index - b.index)
  return scored.map((s) => s.p)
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
