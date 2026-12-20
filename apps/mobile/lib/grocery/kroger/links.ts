/**
 * Where the app sends the user after the items are added. Kroger says checkout must happen on
 * its own site or app, so the app only opens the cart page and never a checkout address. On iPad
 * and iPhone, iOS opens this link in the Kroger app when it is installed.
 */
export const KROGER_CART_URL = 'https://www.kroger.com/cart'

/** Where the user registers their own Kroger app (shown as a link in Settings > Grocery store). */
export const KROGER_DEVELOPER_URL = 'https://developer.kroger.com'
