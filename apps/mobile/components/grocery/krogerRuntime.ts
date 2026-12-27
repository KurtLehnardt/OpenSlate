/**
 * The real platform pieces for the Kroger cart: expo's fetch, the iOS web authentication session,
 * the view that shows the cart page and the Keychain storage. The rules live in lib/grocery/kroger/ and take these as inputs, so
 * they are tested on Node. This is the only file that binds expo/fetch for the grocery code.
 */
import 'react-native-get-random-values'
import { fetch as expoFetch } from 'expo/fetch'
import * as WebBrowser from 'expo-web-browser'
import { AppState, Linking, Platform } from 'react-native'
import { BROKER_TOKEN_URL, projectApp } from '../../lib/grocery/kroger/broker'
import { createKrogerClient, type KrogerClient } from '../../lib/grocery/kroger/client'
import { gatedOpenAuth } from '../../lib/grocery/kroger/auth-session'
import { createCartPageOpener } from '../../lib/grocery/kroger/cart-page'
import { presentation } from '../../lib/screensaver/presented'
import { choiceMemory, forgetWhenLeaving } from '../../lib/grocery/kroger/session'
import { guardExactPost, guardFetch, type KrogerFetch } from '../../lib/grocery/kroger/http'
import { KROGER_API_ORIGIN } from '../../lib/grocery/kroger/oauth'
import { createSendGuard } from '../../lib/grocery/kroger/send-guard'
import { keychainStorage } from '../../lib/grocery/kroger/storage'
import type { OpenAuth } from '../../lib/grocery/kroger/connect'

const rawFetch: KrogerFetch = (url, init) => expoFetch(url, init) as unknown as ReturnType<KrogerFetch>

/** The platform fetch, limited to the one Kroger API origin. The unwrapped fetch is not exported. */
export const krogerFetch: KrogerFetch = guardFetch(rawFetch, KROGER_API_ORIGIN)

/** "Sign in with Kroger": the project's Kroger app, or null when this build has no token server (BYO only). */
export const krogerProjectApp = projectApp

/**
 * The OpenSlate token server, for the two token operations in lib/grocery/kroger/broker.ts. Its fetch
 * reaches exactly one address, the token route, with POST only. Null when this build has no token
 * server. Only app/settings/grocery.tsx may import it (lib/no-cloud-code.test.ts).
 */
export const krogerBroker: { fetchImpl: KrogerFetch; origin: string; clientId: string } | null =
  projectApp && BROKER_TOKEN_URL
    ? { fetchImpl: guardExactPost(rawFetch, BROKER_TOKEN_URL), origin: projectApp.brokerOrigin, clientId: projectApp.clientId }
    : null

export const krogerStorage = keychainStorage

/**
 * The send guard for the whole app run: it outlives the send screen, so leaving during a cart add and
 * coming back cannot start a second one. In memory only, and it holds no Kroger data.
 */
export const sendGuard = createSendGuard()

let client: KrogerClient | null = null

/** One client for the app. It holds no secret itself; every call reads the Keychain. */
export function getKrogerClient(): KrogerClient {
  if (!client) client = createKrogerClient({ fetchImpl: krogerFetch, storage: krogerStorage, broker: krogerBroker })
  return client
}

/** Forget the cached client, and with it the in-memory app token, after the credentials change or are removed. */
export function resetKrogerClient(): void {
  client = null
}

/** Opens Kroger's sign-in in an ASWebAuthenticationSession. Resolves with the return address, or null when the user closes it. */
export const openKrogerAuth: OpenAuth = gatedOpenAuth(presentation, async (url, callbackScheme) => {
  const result = await WebBrowser.openAuthSessionAsync(url, `${callbackScheme}://`)
  return result.type === 'success' ? result.url : null
})

/**
 * Shows the cart page: on iPhone and iPad in a Safari view inside the app, so the store's own app does not
 * take the address over (lib/grocery/kroger/cart-page.ts). Elsewhere it goes to the system, as before.
 */
export const openCartPage = createCartPageOpener(presentation, (url) =>
  Platform.OS === 'ios' ? WebBrowser.openBrowserAsync(url) : Linking.openURL(url)
)

let watching = false

/**
 * What the user picked earlier in a visit is dropped as soon as the app leaves the foreground
 * (Kroger's terms: cart-derived data ends when the user closes the app). Call once; safe to repeat.
 */
export function watchAppStateForKroger(): void {
  if (watching) return
  watching = true
  AppState.addEventListener('change', (state) => forgetWhenLeaving(state, choiceMemory))
}
