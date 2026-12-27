import { describe, expect, it } from 'vitest'
import { CART_HOST_ALLOW_LIST, CHOOSE_STORE_AGAIN_HINT, KROGER_CART_URL, cartLinkFor, cartLinkForStore, cartStoreNote, isAllowedCartUrl, normalizeChain } from './links'

const EXPECTED: Record<string, string> = {
  KROGER: 'https://www.kroger.com/cart/',
  SMITHS: 'https://www.smithsfoodanddrug.com/cart/',
  FRYS: 'https://www.frysfood.com/cart/',
  KINGSOOPERS: 'https://www.kingsoopers.com/cart/',
  RALPHS: 'https://www.ralphs.com/cart/',
  FRED: 'https://www.fredmeyer.com/cart/',
  FREDMEYER: 'https://www.fredmeyer.com/cart/',
  QFC: 'https://www.qfc.com/cart/',
  DILLONS: 'https://www.dillons.com/cart/',
  BAKERS: 'https://www.bakersplus.com/cart/',
  GERBES: 'https://www.gerbes.com/cart/',
  JAYC: 'https://www.jaycfoods.com/cart/',
  CITYMARKET: 'https://www.citymarket.com/cart/',
  MARIANOS: 'https://www.marianos.com/cart/',
  METROMARKET: 'https://www.metromarket.net/cart/',
  PICKNSAVE: 'https://www.picknsave.com/cart/',
  FOOD4LESS: 'https://www.food4less.com/cart/',
}

describe('cartLinkFor', () => {
  it.each(Object.entries(EXPECTED))('%s opens %s', (chain, url) => {
    expect(cartLinkFor(chain).url).toBe(url)
  })
  // The store apps claim exactly "/cart" (universal links). Without the slash iOS opens the app (#478).
  it('keeps the slash after "cart" for every store, the fallback included', () => {
    for (const chain of [...Object.keys(EXPECTED), 'NOPE', undefined]) expect(new URL(cartLinkFor(chain).url).pathname).toBe('/cart/')
    expect(new URL(KROGER_CART_URL).pathname).toBe('/cart/')
    for (const host of CART_HOST_ALLOW_LIST) {
      expect(isAllowedCartUrl(`https://${host}/cart/`), host).toBe(true)
      expect(isAllowedCartUrl(`https://${host}/cart`), host).toBe(false)
    }
  })
  it('names the banner and its site', () => {
    expect(cartLinkFor('SMITHS')).toEqual({ url: 'https://www.smithsfoodanddrug.com/cart/', banner: "Smith's", domain: 'smithsfoodanddrug.com' })
    expect(cartLinkFor('KROGER').banner).toBe('Kroger')
  })
  it('keeps Harris Teeter on kroger.com (its site is on another platform)', () => {
    expect(cartLinkFor('HARRISTEETER').url).toBe(KROGER_CART_URL)
  })
  it('opens the cart of the saved store, and kroger.com when there is no store or chain', () => {
    expect(cartLinkForStore({ chain: 'SMITHS' }).url).toBe(EXPECTED.SMITHS)
    expect(cartLinkForStore({}).url).toBe(KROGER_CART_URL)
    expect(cartLinkForStore(null).url).toBe(KROGER_CART_URL)
  })
  it('ignores case and surrounding spaces', () => {
    expect(cartLinkFor(' smiths ').url).toBe(EXPECTED.SMITHS)
  })
  it.each([undefined, null, '', '   ', 'NOPE', 'PAYLESS', 'HARRISTEETER', '__proto__', 'constructor', 'https://evil.test'])('falls back to kroger.com for %j', (chain) => {
    expect(cartLinkFor(chain as never)).toEqual({ url: KROGER_CART_URL, banner: 'Kroger', domain: 'kroger.com' })
  })
  it('only ever returns an allowed https address', () => {
    for (const chain of [...Object.keys(EXPECTED), 'x', undefined]) expect(isAllowedCartUrl(cartLinkFor(chain).url)).toBe(true)
  })
})

describe('allow-list', () => {
  it('lists exactly the known banner hosts, all under their own domains', () => {
    expect([...CART_HOST_ALLOW_LIST].sort()).toEqual(Object.values(EXPECTED).map((u) => new URL(u).hostname).sort())
  })
  it.each([
    'http://www.kroger.com/cart/',
    'https://www.kroger.com/cart',
    'https://www.kroger.com/cart//',
    'https://kroger.com.evil.test/cart/',
    'https://evil.test/cart/',
    'https://user@www.kroger.com/cart/',
    'https://www.kroger.com:8443/cart/',
    'https://www.kroger.com/cart/?x=1',
    'https://www.kroger.com/checkout',
    'javascript:alert(1)',
    'kroger://cart/',
    'not a url',
    'https:\\\\www.kroger.com\\cart\\',
    'https://www.kro\tger.com/cart/',
    'https://www.kroger.com/x/../cart/',
    'https://www.kroger.com:443/cart/',
    'https://www.kroger.com/cart/?',
    'https://www.kroger.com/cart/#',
    'https://WWW.kroger.com/cart/',
    'https://www.metromarket.com/cart/',
  ])('rejects %s', (url) => {
    expect(isAllowedCartUrl(url)).toBe(false)
  })
})

describe('cartStoreNote', () => {
  it('names the banner and its domain, and says to choose the store there', () => {
    expect(cartStoreNote("Smith's", 'smithsfoodanddrug.com')).toBe(
      "Your cart's store is set on the Smith's site (smithsfoodanddrug.com). If prices show another store, choose your store there."
    )
    expect(cartStoreNote('Ralphs', 'ralphs.com')).toContain('set on the Ralphs site (ralphs.com).')
  })
  it('has a hint for a store with no banner', () => {
    expect(CHOOSE_STORE_AGAIN_HINT).toContain('More > Tasks & meals > Grocery store')
  })
})

describe('normalizeChain', () => {
  it.each([
    [' smiths ', 'SMITHS'],
    ['Fred', 'FRED'],
    ['A'.repeat(32), 'A'.repeat(32)],
    ['FRED MEYER', 'FREDMEYER'],
    ["Pick 'n Save", 'PICKNSAVE'],
  ])('keeps %j as %j', (v, want) => expect(normalizeChain(v)).toBe(want))
  it.each([undefined, null, 7, {}, '', '  ', '!!', '://', 'A'.repeat(33)])('drops %j', (v) => {
    expect(normalizeChain(v)).toBeUndefined()
  })
})
