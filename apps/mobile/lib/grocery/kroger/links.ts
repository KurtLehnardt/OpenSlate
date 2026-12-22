/**
 * Where the app sends the user after the items are added. Kroger says checkout must happen on
 * its own site or app, so the app only opens the cart page and never a checkout address. On iPad
 * and iPhone, iOS opens this link in the Kroger app when it is installed.
 */
export const KROGER_CART_URL = 'https://www.kroger.com/cart'

interface Banner {
  name: string
  host: string
}

/**
 * Kroger family banners, keyed by the `chain` field of a Kroger Locations API result (upper case,
 * no spaces or apostrophes, e.g. "SMITHS"). Only banners whose own site is known are listed; any
 * other chain falls back to kroger.com. Each cart page is https://<host>/cart.
 */
const BANNERS: Record<string, Banner> = {
  KROGER: { name: 'Kroger', host: 'www.kroger.com' },
  SMITHS: { name: "Smith's", host: 'www.smithsfoodanddrug.com' },
  FRYS: { name: "Fry's", host: 'www.frysfood.com' },
  KINGSOOPERS: { name: 'King Soopers', host: 'www.kingsoopers.com' },
  RALPHS: { name: 'Ralphs', host: 'www.ralphs.com' },
  FREDMEYER: { name: 'Fred Meyer', host: 'www.fredmeyer.com' },
  QFC: { name: 'QFC', host: 'www.qfc.com' },
  HARRISTEETER: { name: 'Harris Teeter', host: 'www.harristeeter.com' },
  DILLONS: { name: 'Dillons', host: 'www.dillons.com' },
  BAKERS: { name: "Baker's", host: 'www.bakersplus.com' },
  GERBES: { name: 'Gerbes', host: 'www.gerbes.com' },
  JAYC: { name: 'Jay C Food Stores', host: 'www.jaycfoods.com' },
  CITYMARKET: { name: 'City Market', host: 'www.citymarket.com' },
  MARIANOS: { name: "Mariano's", host: 'www.marianos.com' },
  METROMARKET: { name: 'Metro Market', host: 'www.metromarket.com' },
  PICKNSAVE: { name: "Pick 'n Save", host: 'www.picknsave.com' },
  FOOD4LESS: { name: 'Food 4 Less', host: 'www.food4less.com' },
}

/** The only hosts a cart link may open on. */
export const CART_HOST_ALLOW_LIST: readonly string[] = Object.values(BANNERS).map((b) => b.host)

/**
 * The cart address and banner name for a store's chain. A missing, non-text or unknown chain gives
 * kroger.com. The result is always an https address on the allow-list.
 */
export function cartLinkFor(chain: string | null | undefined): { url: string; banner: string } {
  const key = typeof chain === 'string' ? chain.trim().toUpperCase() : ''
  const b = Object.prototype.hasOwnProperty.call(BANNERS, key) ? BANNERS[key] : BANNERS.KROGER
  const url = `https://${b.host}/cart`
  if (!isAllowedCartUrl(url)) return { url: KROGER_CART_URL, banner: 'Kroger' }
  return { url, banner: b.name }
}

/** True for an https address, with no user name, port or query, whose host is on the allow-list. */
export function isAllowedCartUrl(url: string): boolean {
  let u: URL
  try {
    u = new URL(url)
  } catch {
    return false
  }
  return u.protocol === 'https:' && u.username === '' && u.password === '' && u.port === '' && u.search === '' && u.hash === '' && CART_HOST_ALLOW_LIST.includes(u.hostname) && u.pathname === '/cart'
}

/** The line shown beside the cart button: the public Cart API cannot set the cart's store. */
export function cartStoreNote(banner: string): string {
  const owner = banner.endsWith("'s") ? banner : banner.endsWith('s') ? `${banner}'` : `${banner}'s`
  return `Your cart's store is set on ${owner} site. If prices show another store, choose your store there.`
}

/** Where the user registers their own Kroger app (shown as a link in Settings > Grocery store). */
export const KROGER_DEVELOPER_URL = 'https://developer.kroger.com'
