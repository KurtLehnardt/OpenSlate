/**
 * Where the app sends the user after the items are added. Kroger says checkout must happen on
 * its own site or app, so the app only opens the cart page and never a checkout address.
 *
 * Keep the slash at the end (#478). The store sites' association files give the path "/cart", and not
 * "/cart/", to the store apps (universal links), and some of those apps do not work on every device. So
 * iOS hands "/cart" to an installed store app, and "/cart/" is not claimed by one. Not tried on a device:
 * if a site redirects "/cart/" back to "/cart", iOS may still open the app.
 */
export const KROGER_CART_URL = 'https://www.kroger.com/cart/'

interface Banner {
  name: string
  host: string
}

/**
 * Kroger family banners, keyed by the `chain` field of a Kroger Locations API result (upper case,
 * no spaces or apostrophes, e.g. "SMITHS"). Only banners whose own site is known are listed; any
 * other chain falls back to kroger.com. Each cart page is https://<host>/cart/.
 *
 * Harris Teeter is left out on purpose: its site is served from a separate platform, so items
 * added through the Cart API may not show in a cart there. It falls back to kroger.com until
 * checked on a device. Fred Meyer has two keys because both "FRED" and "FREDMEYER" are seen.
 */
const BANNERS: Record<string, Banner> = {
  KROGER: { name: 'Kroger', host: 'www.kroger.com' },
  SMITHS: { name: "Smith's", host: 'www.smithsfoodanddrug.com' },
  FRYS: { name: "Fry's", host: 'www.frysfood.com' },
  KINGSOOPERS: { name: 'King Soopers', host: 'www.kingsoopers.com' },
  RALPHS: { name: 'Ralphs', host: 'www.ralphs.com' },
  FRED: { name: 'Fred Meyer', host: 'www.fredmeyer.com' },
  FREDMEYER: { name: 'Fred Meyer', host: 'www.fredmeyer.com' },
  QFC: { name: 'QFC', host: 'www.qfc.com' },
  DILLONS: { name: 'Dillons', host: 'www.dillons.com' },
  BAKERS: { name: "Baker's", host: 'www.bakersplus.com' },
  GERBES: { name: 'Gerbes', host: 'www.gerbes.com' },
  JAYC: { name: 'Jay C Food Stores', host: 'www.jaycfoods.com' },
  CITYMARKET: { name: 'City Market', host: 'www.citymarket.com' },
  MARIANOS: { name: "Mariano's", host: 'www.marianos.com' },
  METROMARKET: { name: 'Metro Market', host: 'www.metromarket.net' },
  PICKNSAVE: { name: "Pick 'n Save", host: 'www.picknsave.com' },
  FOOD4LESS: { name: 'Food 4 Less', host: 'www.food4less.com' },
}

/** The only hosts a cart link may open on. */
export const CART_HOST_ALLOW_LIST: readonly string[] = Object.values(BANNERS).map((b) => b.host)

/**
 * The cart address and banner name for a store's chain. A missing, non-text or unknown chain gives
 * kroger.com. The result is always an https address on the allow-list.
 */
export function cartLinkFor(chain: string | null | undefined): { url: string; banner: string; domain: string } {
  const key = typeof chain === 'string' ? chain.trim().toUpperCase() : ''
  const b = Object.prototype.hasOwnProperty.call(BANNERS, key) ? BANNERS[key] : BANNERS.KROGER
  const url = `https://${b.host}/cart/`
  if (!isAllowedCartUrl(url)) return { url: KROGER_CART_URL, banner: 'Kroger', domain: 'kroger.com' }
  return { url, banner: b.name, domain: b.host.replace(/^www\./, '') }
}

/** The cart link for the saved store (a store with no chain, or no store, gives kroger.com). */
export function cartLinkForStore(store: { chain?: string } | null | undefined): { url: string; banner: string; domain: string } {
  return cartLinkFor(store?.chain)
}

/**
 * A chain name as it may be saved: upper case, with anything but letters and digits removed (so
 * "Fred Meyer" gives FREDMEYER), 1 to 32 long. It only picks a key, so this stays safe. Anything
 * else gives undefined (the store is then treated as having no chain).
 */
export function normalizeChain(v: unknown): string | undefined {
  if (typeof v !== 'string') return undefined
  const c = v.replace(/[^A-Za-z0-9]/g, '').toUpperCase()
  return /^[A-Z0-9]{1,32}$/.test(c) ? c : undefined
}

/** True for an https address, with no user name, port or query, whose host is on the allow-list. */
export function isAllowedCartUrl(url: string): boolean {
  let u: URL
  try {
    u = new URL(url)
  } catch {
    return false
  }
  return u.protocol === 'https:' && u.username === '' && u.password === '' && u.port === '' && u.search === '' && u.hash === '' && CART_HOST_ALLOW_LIST.includes(u.hostname) && u.pathname === '/cart/' && u.href === url && !url.includes('?') && !url.includes('#')
}

/** The line shown beside the cart button: the public Cart API cannot set the cart's store. */
export function cartStoreNote(banner: string, domain: string): string {
  return `Your cart's store is set on the ${banner} site (${domain}). If prices show another store, choose your store there.`
}

/** Shown instead of the note when the saved store has no banner yet and could not be looked up. */
export const CHOOSE_STORE_AGAIN_HINT = "To open your store's own site, choose your store again in More > Tasks & meals > Grocery store."

/** Where the user registers their own Kroger app (shown as a link in More > Tasks & meals > Grocery store). */
export const KROGER_DEVELOPER_URL = 'https://developer.kroger.com'
