import { describe, expect, it } from 'vitest'
import { PRODUCTS_RESPONSE } from './testing/fixtures'
import { MAX_SEARCH_CHARS, MAX_SEARCH_START, MAX_SEARCH_WORDS, formatDollars, nextPageStart, rankByWords, typedTerm, parseProduct, parseProducts, pickImageUrl, rankProducts, searchTermFor, shownPrice, type KrogerProduct } from './match'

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
    expect(searchTermFor('  milk,  2%!! ')).toBe('milk 2%')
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
    ['1 can V8', '1 can V8'],
    ['2 liter Coke', '2 liter Coke'],
    ['24 pack water', '24 pack water'],
    ['1 gallon Ziploc bags', '1 gallon Ziploc bags'],
    ['4 C batteries', '4 C batteries'],
    ['2 tbsp butter', 'butter'],
    ['1 lb ground beef', 'ground beef'],
  ])('%s -> %s', (text, term) => {
    expect(searchTermFor(text)).toBe(term)
  })
})

describe('plain list items keep the shopper\'s variant', () => {
  it.each([
    ['milk, 2%', 'milk 2%'],
    ['bread, whole wheat', 'bread whole wheat'],
    ['tomatoes (canned)', 'tomatoes canned'],
    ['minced garlic', 'minced garlic'],
    ['medium salsa', 'medium salsa'],
    ['7 Up', '7 Up'],
    ['2 percent milk', '2 percent milk'],
    ['3 Musketeers', '3 Musketeers'],
    ['5 Hour Energy', '5 Hour Energy'],
    ['12 grain bread', '12 grain bread'],
    ['Coffee, Starbucks', 'Coffee Starbucks'],
  ])('%s -> %s', (text, term) => {
    expect(searchTermFor(text)).toBe(term)
  })
})

describe('a plain count in front comes off', () => {
  it.each([
    ['7 potatoes', 'potatoes'],
    ['2 sweet potatoes', 'sweet potatoes'],
    ['1 onion', 'onion'],
    ['12 eggs', 'eggs'],
    ['\u00bd cucumber', 'cucumber'],
    ['1\u00bd lemons', 'lemons'],
    ['1 1/2 lemons', 'lemons'],
    ['2-3 carrots', 'carrots'],
    ['2 to 3 carrots', 'carrots'],
    ['3 large eggs', 'eggs'],
    ['1 dozen eggs', 'eggs'],
    ['2x eggs', 'eggs'],
    ['eggs x2', 'eggs'],
    ['2 carrots, peeled', 'carrots'],
    ['1 onion (diced)', 'onion'],
    ['8 AA batteries', 'aa batteries'],
    ['2 2% milk', '2% milk'],
  ])('%s -> %s', (text, term) => {
    expect(searchTermFor(text)).toBe(term)
  })
})

describe('lines the app writes to the list from recipes and week plans', () => {
  it.each([
    ['48 tbsp unsalted butter', 'unsalted butter'],
    ['2 sweet potatoes', 'sweet potatoes'],
    ['1 1/2 lb baby potatoes', 'baby potatoes'],
    ['13 cups whole milk', 'whole milk'],
    ['1 1/8 cups flour', 'flour'],
    ['salt, to taste', 'salt'],
    ['salt (to taste)', 'salt'],
    ['black pepper to taste', 'black pepper'],
    ['parsley, for garnish (optional)', 'parsley'],
  ])('%s -> %s', (text, term) => {
    expect(searchTermFor(text)).toBe(term)
  })
})

describe('a number that belongs to the name stays', () => {
  it.each([
    '7 Up',
    '7up',
    '7-Up',
    '5 Gum',
    '3 Musketeers',
    '100 Grand',
    '5 hour energy',
    '5-hour energy',
    '2% milk',
    '4 C batteries',
    '2 liter Coke',
    '24 pack water',
    '9 volt battery',
    '409 cleaner',
    '1000 island dressing',
    '57 sauce',
    '00 flour',
    '12 grain bread',
    '2 percent milk',
    '1 a day vitamins',
    '2 x 4 lumber',
  ])('%s', (text) => {
    expect(searchTermFor(text)).toBe(text)
    expect(typedTerm(text)).toBe(text)
  })
})

describe('a plain count the shopper typed', () => {
  it.each([
    ['7 potatoes', 'potatoes'],
    ['7 Potatoes', 'Potatoes'],
    ['3 large eggs', 'large eggs'],
    ['eggs x2', 'eggs'],
    ['7 Up x2', '7 Up'],
    ['2 lbs ground beef', '2 lbs ground beef'],
    // Too short without the count, so it goes out whole.
    ['12 ox', '12 ox'],
  ])('%s -> %s', (typed, term) => {
    expect(typedTerm(typed)).toBe(term)
  })
})

describe('ranking', () => {
  it('does not count the number of "7 potatoes" as a wanted word', () => {
    const russet = p({ upc: 'f', description: 'Russet Potatoes' })
    const babyFood = p({ upc: 'b', description: 'Stage 7 Sweet Potatoes Baby Food' })
    expect(rankProducts('7 potatoes', [russet, babyFood]).map((x) => x.upc)).toEqual(['f', 'b'])
  })
  it('ranks a candy that holds the words below plain milk for "1 cup milk"', () => {
    const reeses = p({ upc: 'r', description: "Reese's Milk Chocolate Peanut Butter Cups", brand: "Reese's" })
    const milk = p({ upc: 'm', description: 'Vitamin D Whole Milk' })
    const ranked = rankProducts('1 cup milk', [reeses, milk])
    expect(ranked.map((x) => x.upc)).toEqual(['m', 'r'])
  })
  it('does not penalize a category word the item asks for, even as a plural', () => {
    const a = p({ upc: 'a', description: 'Chocolate Milk' })
    const b = p({ upc: 'b', description: 'Plain Milk' })
    expect(rankProducts('chocolate milk', [b, a])[0].upc).toBe('a')
    // Plural item word, singular product word: both products hold both words, so only the plural-aware asked-for check separates them.
    const single = p({ upc: 's', description: 'Chocolate Bar' })
    const plural = p({ upc: 'p', description: 'Chocolates Bar' })
    expect(rankProducts('chocolates bars', [single, plural]).map((x) => x.upc)).toEqual(['s', 'p'])
  })
  it('does not demote single-serve cups or snack packs', () => {
    const tub = p({ upc: 't', description: 'Plain Yogurt Tub', brand: 'Acme' })
    const cup = p({ upc: 'c', description: 'Yogurt Cup', brand: 'Acme' })
    expect(rankProducts('yogurt', [cup, tub])[0].upc).toBe('c')
  })
  it('does not demote a candy or chocolate brand typed by name', () => {
    const bar = p({ upc: 'b', description: 'Milk Chocolate Candy Bar', brand: "Hershey's" })
    const syrup = p({ upc: 'o', description: "Hershey's Syrup", brand: 'Acme' })
    expect(rankProducts("Hershey's", [bar, syrup])[0].upc).toBe('b')
    const snickers = p({ upc: 's', description: 'Snickers Chocolate Candy Bar', brand: 'Snickers' })
    const ice = p({ upc: 'i', description: 'Snickers Ice Cream Candy Bars', brand: 'Mars' })
    expect(rankProducts('Snickers', [snickers, ice])[0].upc).toBe('s')
  })
  it('treats a plural brand typed by name as the brand (Oreos finds Oreo cookies)', () => {
    const cereal = p({ upc: 'c', description: "OREO O's Cereal", brand: 'OREO' })
    const cookies = p({ upc: 'k', description: 'OREO Sandwich Cookies Chocolate', brand: 'OREO' })
    expect(rankProducts('Oreos', [cookies, cereal]).map((x) => x.upc)).toEqual(['k', 'c'])
  })
  it('matches a squashed brand typed with or without punctuation (M&Ms, M&M\'s)', () => {
    const candy = p({ upc: 'm', description: 'Peanut Candy Chocolate', brand: "M&M'S" })
    const other = p({ upc: 'o', description: "Peanut Butter Cookies Chocolate", brand: 'Acme' })
    expect(rankProducts('M&Ms', [other, candy])[0].upc).toBe('m')
    expect(rankProducts("M&M's", [other, candy])[0].upc).toBe('m')
  })
  it('does not treat a brand sharing a word as the brand (Milk Bar vs milk)', () => {
    const bar = p({ upc: 'b', description: 'Birthday Cake Truffles Chocolate', brand: 'Milk Bar' })
    const milk = p({ upc: 'k', description: 'Whole Milk', brand: 'Acme' })
    expect(rankProducts('1 cup milk', [bar, milk])[0].upc).toBe('k')
  })
  it('puts hit count before the category penalty among partial matches', () => {
    const shells = p({ upc: 's', description: 'Velveeta Shells & Cheese', brand: 'Velveeta' })
    const mac = p({ upc: 'm', description: 'Easy Mac Macaroni & Cheese Chocolate Cups', brand: 'Kraft' })
    expect(rankProducts('mac and cheese', [shells, mac])[0].upc).toBe('m')
  })
  it('prefers a product holding more core words', () => {
    const half = p({ upc: 'h', description: 'Ground Turkey' })
    const full = p({ upc: 'f', description: 'Ground Beef 80/20' })
    expect(rankProducts('2 lbs ground beef', [half, full])[0].upc).toBe('f')
  })
  it('ranks milk with 2% first for "milk, 2%"', () => {
    const whole = p({ upc: 'w', description: 'Whole Milk' })
    const two = p({ upc: 't', description: 'Reduced Fat 2% Milk' })
    expect(rankProducts('milk, 2%', [whole, two])[0].upc).toBe('t')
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
  it('keeps every product, each upc once', () => {
    const many = ['1', '2', '3', '4', '5'].map((u) => p({ upc: u, description: 'Milk' }))
    expect(rankProducts('milk', [...many, p({ upc: '1', description: 'Milk' })]).map((r) => r.upc)).toEqual(['1', '2', '3', '4', '5'])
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
    expect(ranked.map((r) => r.upc).at(-1)).toBe('0001111099999')
  })
})

describe('the words the shopper typed', () => {
  it('go out as typed, amounts and all, cleaned the same way and held to the same limits', () => {
    expect(typedTerm('2 cups oat milk')).toBe('2 cups oat milk')
    expect(searchTermFor('2 cups oat milk')).toBe('oat milk')
    expect(typedTerm('  milk, 2%  (organic)! ')).toBe('milk 2% organic')
    expect(typedTerm('a b c d e f g h i j')!.split(' ')).toHaveLength(MAX_SEARCH_WORDS)
    for (const short of ['', 'ab', '  a!  ', '!!!!']) expect(typedTerm(short)).toBeNull()
  })
  it('rank by every word typed, including a number and unit', () => {
    const big = p({ upc: 'big', description: 'Cola 2 Liter' })
    const small = p({ upc: 'small', description: 'Cola 12 Pack' })
    expect(rankByWords('2 liter cola', [small, big]).map((x) => x.upc)).toEqual(['big', 'small'])
  })
})

describe('where the next page starts', () => {
  const body = (returned: number, total?: number) => ({ data: Array.from({ length: returned }, () => ({})), ...(total === undefined ? {} : { meta: { pagination: { total } } }) })
  it('goes by the total Kroger reports', () => {
    expect(nextPageStart(body(10, 11), 0)).toBe(10)
    expect(nextPageStart(body(10, 10), 0)).toBeNull()
    expect(nextPageStart(body(9, 40), 10)).toBe(20)
    expect(nextPageStart(body(0, 40), 10)).toBeNull()
  })
  it('without a total, asks again only after a full page', () => {
    expect(nextPageStart(body(10), 0)).toBe(10)
    expect(nextPageStart(body(9), 0)).toBeNull()
    expect(nextPageStart(null, 0)).toBeNull()
  })
  it('never passes the largest start Kroger takes', () => {
    expect(nextPageStart(body(10, 9999), MAX_SEARCH_START - 10)).toBe(MAX_SEARCH_START)
    expect(nextPageStart(body(10, 9999), MAX_SEARCH_START)).toBeNull()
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

describe('the longest term sent', () => {
  it('keeps whole words within 100 characters, and cuts a single longer one between letters', () => {
    const long = Array.from({ length: 8 }, (_, i) => `${i}`.repeat(30)).join(' ')
    expect(typedTerm(long)).toBe(['0', '1', '2'].map((c) => c.repeat(30)).join(' '))
    expect([...typedTerm('𝒜'.repeat(150))!]).toHaveLength(MAX_SEARCH_CHARS)
    expect(searchTermFor(long)!.length).toBeLessThanOrEqual(MAX_SEARCH_CHARS)
  })
})
