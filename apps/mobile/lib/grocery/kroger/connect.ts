/**
 * Connect and disconnect. Connect runs Kroger's authorization code flow with PKCE: it makes a
 * verifier and a state, opens the sign-in through the injected `openAuth` (an
 * ASWebAuthenticationSession on the device), checks the state, trades the code for tokens and
 * stores them in the Keychain. The user signs in on Kroger's own page, so the app never sees a
 * Kroger password.
 */
import { KrogerHttpError, type KrogerFetch } from './http'
import { KROGER_CALLBACK_SCHEME, KROGER_REDIRECT_URI, buildAuthorizeUrl, exchangeCode, parseCallback } from './oauth'
import { challengeFor, deviceRandomBytes, makeState, makeVerifier, type RandomBytes } from './pkce'
import type { KrogerStorage } from './storage'

/** Opens `url` in a system sign-in sheet and resolves with the address it came back to, or null when the user closed it. */
export type OpenAuth = (url: string, callbackScheme: string) => Promise<string | null>

export interface ConnectDeps {
  storage: KrogerStorage
  fetchImpl: KrogerFetch
  openAuth: OpenAuth
  random?: RandomBytes
  now?: () => number
  signal?: AbortSignal
}

export type ConnectResult = { ok: true } | { ok: false; message: string }

export async function connectKroger(deps: ConnectDeps): Promise<ConnectResult> {
  const creds = await deps.storage.getCredentials()
  if (!creds) return { ok: false, message: 'Save your Kroger client id and secret first.' }
  const random = deps.random ?? deviceRandomBytes
  const verifier = makeVerifier(random)
  const state = makeState(random)
  const url = buildAuthorizeUrl({ clientId: creds.clientId, state, challenge: challengeFor(verifier) })
  let back: string | null
  try {
    back = await deps.openAuth(url, KROGER_CALLBACK_SCHEME)
  } catch {
    return { ok: false, message: 'The Kroger sign-in could not be opened.' }
  }
  const parsed = parseCallback(back, state, KROGER_REDIRECT_URI)
  if (!parsed.ok) return { ok: false, message: parsed.message }
  try {
    // The sign-in code works once, so be sure the tokens can be written before it is spent.
    await deps.storage.ensureWritable()
    const tokens = await exchangeCode({ code: parsed.code, verifier }, creds, { fetchImpl: deps.fetchImpl, now: deps.now, signal: deps.signal })
    if (!tokens.refreshToken) return { ok: false, message: new KrogerHttpError('bad_response').message }
    await deps.storage.saveTokens({ ...tokens, refreshToken: tokens.refreshToken })
    return { ok: true }
  } catch (err) {
    return { ok: false, message: err instanceof KrogerHttpError ? err.message : 'Connecting to Kroger failed.' }
  }
}

/** Removes the tokens, the client id and secret. The caller also clears the saved store. */
export async function disconnectKroger(storage: KrogerStorage): Promise<void> {
  await storage.clearAll()
}

export async function isConnected(storage: KrogerStorage): Promise<boolean> {
  return (await storage.getTokens()) !== null && (await storage.getCredentials()) !== null
}
