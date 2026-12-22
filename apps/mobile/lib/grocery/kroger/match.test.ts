import { describe, expect, it } from 'vitest'
import { PRODUCTS_RESPONSE } from './testing/fixtures'
import { MAX_SEARCH_WORDS, formatDollars, parseProduct, parseProducts, pickImageUrl, rankProducts, searchTermFor, shownPrice, type KrogerProduct } from './match'

const products = parseProducts(PRODUCTS_RESPONSE)
const p = (over: Partial<KrogerProduct>): KrogerProduct => ({
  productId: 'id', upc: 'upc', description: 'x', brand: null, size: null, price: null, stockLevel: null, imageUrl: null, maxQuantity: null, ...over,
})

describe('parsing', () => {
  it('copies the documented fields exactly as returned', () => {
    expect(products[0]).toEqual({
      productId: '0001111041700',
      upc: '0001111041700',
      description: 'Kroger 2% Reduced Fat Milk',
      brand: 'Kroger',
      size: '1 gal',
      price: { regular: 1.99, promo: 1.59 },
      stockLevel: 'HIGH',
      imageUrl: 'https://www.kroger.com/product/images/medium/front/0001111041700',
      maxQuantity: 10,
    })
  })
  it('does not shorten a long description', () => {
    const long = 'A'.repeat(500)
    expect(parseProduct({ productId: '1', upc: '1', description: long })?.description).toBe(long)
  })
  it('drops an entry with no upc, no id or no description', () => {
    expect(parseProduct({ productId: '1', description: 'x' })).toBeNull()
    expect(parseProduct({ upc: '1', description: 'x' })).toBeNull()
    expect(parseProduct({ productId: '1', upc: '1' })).toBeNull()
    expect(parseProducts({ data: 'nope' })).toEqual([])
  })
  it('keeps a product with no price, no size and no picture', () => {
    expect(products[2]).toMatchObject({ price: null, imageUrl: null, size: '1 gal' })
  })
  it('refuses a picture that is not on kroger.com over https', () => {
    const img = (url: string) => [{ perspective: 'front', default: true, sizes: [{ size: 'medium', url }] }]
    expect(pickImageUrl(img('http://www.kroger.com/a.jpg'))).toBeNull()
    expect(pickImageUrl(img('https://kroger.com.evil.test/a.jpg'))).toBeNull()
    expect(pickImageUrl(img('https://evil.test/kroger.com/a.jpg'))).toBeNull()
    expect(pickImageUrl(img('https://www.kroger.com:8443/a.jpg'))).toBeNull()
    expect(pickImageUrl(img('https://user@www.kroger.com/a.jpg'))).toBeNull()
    expect(pickImageUrl(img('https://www.kroger.com/a.jpg'))).toBe('https://www.kroger.com/a.jpg')
  })
  it('prefers the default front image and a medium size', () => {
    const images = [
      { perspective: 'back', sizes: [{ size: 'medium', url: 'https://www.kroger.com/back.jpg' }] },
      { perspective: 'front', default: true, sizes: [{ size: 'small', url: 'https://www.kroger.com/small.jpg' }, { size: 'medium', url: 'https://www.kroger.com/med.jpg' }] },
    ]
    expect(pickImageUrl(images)).toBe('https://www.kroger.com/med.jpg')
  })
})

describe('search term', () => {
  it('keeps at most 8 words and drops odd characters', () => {
    expect(searchTermFor('one two three four five six seven eight nine ten')?.split(' ')).toHaveLength(MAX_SEARCH_WORDS)
    expect(searchTermFor('  milk  2%!! ')).toBe('milk 2%')
  })
  it('is null for an item that is too short', () => {
    expect(searchTermFor('ab')).toBeNull()
    expect(searchTermFor('  ')).toBeNull()
  })
})

describe('core name search term', () => {
  it.each([
    ['1 cup milk', 'milk'],
    ['2 lbs ground beef', 'ground beef'],
    ['3 cloves garlic, minced', 'garlic'],
    ['1/2 tsp salt', 'salt'],
    ['1 (15 oz) can black beans', 'black beans'],
    ['\u00bd cup sugar', 'sugar'],
    ['2\u00bd cups flour', 'flour'],
    ['1-2 tbsp of olive oil', 'olive oil'],
    ['a pinch of salt', 'salt'],
    ['eggs', 'eggs'],
    ['Milk', 'Milk'],
    ['whole milk', 'whole milk'],
    ['123', '123'],
  ])('%s -> %s', (text, term) => {
    expect(searchTermFor(text)).toBe(term)
  })
})

describe('ranking', () => {
  it('ranks a candy that holds the words below plain milk for "1 cup milk"', () => {
    const reeses = p({ upc: 'r', description: "Reese's Milk Chocolate Peanut Butter Cups", brand: "Reese's" })
    const milk = p({ upc: 'm', description: 'Vitamin D Whole Milk' })
    const ranked = rankProducts('1 cup milk', [reeses, milk])
    expect(ranked.map((x) => x.upc)).toEqual(['m', 'r'])
  })
  it('does not penalize a category word the item asks for', () => {
    const choc = p({ upc: 'c', description: 'Chocolate Milk' })
    const plain = p({ upc: 'm', description: 'Milk' })
    expect(rankProducts('chocolate milk', [plain, choc])[0].upc).toBe('c')
  })
  it('prefers a product holding every core word as a whole word', () => {
    const half = p({ upc: 'h', description: 'Ground Turkey' })
    const full = p({ upc: 'f', description: 'Ground Beef 80/20' })
    expect(rankProducts('2 lbs ground beef', [half, full])[0].upc).toBe('f')
  })

  it('puts the product with the most matching words first, using plurals', () => {
    const ranked = rankProducts('whole milks', [p({ upc: '1', description: 'Chocolate Syrup' }), p({ upc: '2', description: 'Organic Whole Milk' }), p({ upc: '3', description: 'Skim Milk' })])
    expect(ranked.map((r) => r.upc)).toEqual(['2', '3', '1'])
  })
  it('prefers a product that is available over one that is temporarily out of stock', () => {
    const ranked = rankProducts('milk', [p({ upc: 'a', description: 'Milk', stockLevel: 'TEMPORARILY_OUT_OF_STOCK' }), p({ upc: 'b', description: 'Milk', stockLevel: 'LOW' })])
    expect(ranked.map((r) => r.upc)).toEqual(['b', 'a'])
  })
  it('then prefers a product with a price, then keeps Kroger order', () => {
    const ranked = rankProducts('milk', [p({ upc: 'a', description: 'Milk' }), p({ upc: 'b', description: 'Milk', price: { regular: 2, promo: null } }), p({ upc: 'c', description: 'Milk' })])
    expect(ranked.map((r) => r.upc)).toEqual(['b', 'a', 'c'])
  })
  it('keeps the top three only and each upc once', () => {
    const many = ['1', '2', '3', '4', '5'].map((u) => p({ upc: u, description: 'Milk' }))
    expect(rankProducts('milk', [...many, p({ upc: '1', description: 'Milk' })])).toHaveLength(3)
  })
  it('does not change any value of a product', () => {
    const before = JSON.stringify(products)
    rankProducts('milk', products)
    expect(JSON.stringify(products)).toBe(before)
    expect(rankProducts('milk', products)[0]).toBe(products[0])
  })
  it('ranks the documented sample: whole milk finds the milk products before the syrup', () => {
    const ranked = rankProducts('whole milk', products)
    expect(ranked.map((r) => r.upc)[0]).toBe('0001111060903')
    expect(ranked.map((r) => r.upc)).not.toContain('0001111099999')
  })
})

describe('price', () => {
  it('shows the promo price with the regular price beside it', () => {
    expect(shownPrice({ regular: 1.99, promo: 1.59 })).toEqual({ amount: 1.59, regular: 1.99 })
    expect(shownPrice({ regular: 2.49, promo: null })).toEqual({ amount: 2.49, regular: null })
    expect(shownPrice(null)).toBeNull()
    expect(formatDollars(1.5)).toBe('$1.50')
  })
})
