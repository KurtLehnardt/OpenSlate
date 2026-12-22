import { describe, expect, it } from 'vitest'
import { CART_HOST_ALLOW_LIST, KROGER_CART_URL, cartLinkFor, cartStoreNote, isAllowedCartUrl } from './links'

const EXPECTED: Record<string, string> = {
  KROGER: 'https://www.kroger.com/cart',
  SMITHS: 'https://www.smithsfoodanddrug.com/cart',
  FRYS: 'https://www.frysfood.com/cart',
  KINGSOOPERS: 'https://www.kingsoopers.com/cart',
  RALPHS: 'https://www.ralphs.com/cart',
  FREDMEYER: 'https://www.fredmeyer.com/cart',
  QFC: 'https://www.qfc.com/cart',
  HARRISTEETER: 'https://www.harristeeter.com/cart',
  DILLONS: 'https://www.dillons.com/cart',
  BAKERS: 'https://www.bakersplus.com/cart',
  GERBES: 'https://www.gerbes.com/cart',
  JAYC: 'https://www.jaycfoods.com/cart',
  CITYMARKET: 'https://www.citymarket.com/cart',
  MARIANOS: 'https://www.marianos.com/cart',
  METROMARKET: 'https://www.metromarket.com/cart',
  PICKNSAVE: 'https://www.picknsave.com/cart',
  FOOD4LESS: 'https://www.food4less.com/cart',
}

describe('cartLinkFor', () => {
  it.each(Object.entries(EXPECTED))('%s opens %s', (chain, url) => {
    expect(cartLinkFor(chain).url).toBe(url)
  })
  it('names the banner', () => {
    expect(cartLinkFor('SMITHS').banner).toBe("Smith's")
    expect(cartLinkFor('KROGER').banner).toBe('Kroger')
  })
  it('ignores case and surrounding spaces', () => {
    expect(cartLinkFor(' smiths ').url).toBe(EXPECTED.SMITHS)
  })
  it.each([undefined, null, '', '   ', 'NOPE', 'PAYLESS', '__proto__', 'constructor', 'https://evil.test'])('falls back to kroger.com for %j', (chain) => {
    expect(cartLinkFor(chain as never)).toEqual({ url: KROGER_CART_URL, banner: 'Kroger' })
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
    'http://www.kroger.com/cart',
    'https://kroger.com.evil.test/cart',
    'https://evil.test/cart',
    'https://user@www.kroger.com/cart',
    'https://www.kroger.com:8443/cart',
    'https://www.kroger.com/cart?x=1',
    'https://www.kroger.com/checkout',
    'javascript:alert(1)',
    'kroger://cart',
    'not a url',
  ])('rejects %s', (url) => {
    expect(isAllowedCartUrl(url)).toBe(false)
  })
})

describe('cartStoreNote', () => {
  it('names the banner and says to choose the store there', () => {
    expect(cartStoreNote('Kroger')).toBe("Your cart's store is set on Kroger's site. If prices show another store, choose your store there.")
    expect(cartStoreNote("Smith's")).toContain("set on Smith's site.")
    expect(cartStoreNote('Ralphs')).toContain("set on Ralphs' site.")
  })
})
