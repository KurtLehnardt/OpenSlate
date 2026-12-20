/**
 * Connect and disconnect, in both modes: with the user's own Kroger developer app, or "Sign in
 * with Kroger" through the OpenSlate token server (broker.ts). Connect runs Kroger's authorization
 * code flow with PKCE: it makes a verifier and a state, opens the sign-in through the injected `openAuth` (an
 * ASWebAuthenticationSession on the device), checks the state, trades the code for tokens and
 * stores them in the Keychain. The user signs in on Kroger's own page, so the app never sees a
 * Kroger password.
 */
import { brokerExchangeCode } from './broker'
import { KrogerHttpError, type KrogerFetch } from './http'
import { KROGER_CALLBACK_SCHEME, KROGER_REDIRECT_URI, buildAuthorizeUrl, exchangeCode, parseCallback, type KrogerTokens } from './oauth'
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

/** What differs between the two ways to connect: whose client id signs in, and who trades the code. */
interface CodeFlow {
  clientId: string
  exchange: (code: string, verifier: string) => Promise<KrogerTokens>
  /** Runs after a successful exchange, right before the tokens are saved. */
  beforeSave?: () => Promise<void>
}

/** Kroger's authorization code flow with PKCE and state, shared by both modes. */
async function runCodeFlow(deps: Omit<ConnectDeps, 'fetchImpl'>, flow: CodeFlow): Promise<ConnectResult> {
  const random = deps.random ?? deviceRandomBytes
  const verifier = makeVerifier(random)
  const state = makeState(random)
  const url = buildAuthorizeUrl({ clientId: flow.clientId, state, challenge: challengeFor(verifier) })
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
    const tokens = await flow.exchange(parsed.code, verifier)
    if (!tokens.refreshToken) return { ok: false, message: new KrogerHttpError('bad_response').message }
    await flow.beforeSave?.()
    await deps.storage.saveTokens({ ...tokens, refreshToken: tokens.refreshToken })
    return { ok: true }
  } catch (err) {
    return { ok: false, message: err instanceof KrogerHttpError ? err.message : 'Connecting to Kroger failed.' }
  }
}

/** Connects with the user's own Kroger developer app (the client id and secret saved in the Keychain). */
export async function connectKroger(deps: ConnectDeps): Promise<ConnectResult> {
  const creds = await deps.storage.getCredentials()
  if (!creds) return { ok: false, message: 'Save your Kroger client id and secret first.' }
  return runCodeFlow(deps, {
    clientId: creds.clientId,
    exchange: (code, verifier) => exchangeCode({ code, verifier }, creds, { fetchImpl: deps.fetchImpl, now: deps.now, signal: deps.signal }),
  })
}

export interface ProjectConnectDeps extends Omit<ConnectDeps, 'fetchImpl'> {
  /** The project's Kroger client id (broker.ts, projectApp). */
  clientId: string
  /** The token server, with a fetch limited to its origin. */
  broker: { fetchImpl: KrogerFetch; origin: string }
}

/**
 * "Sign in with Kroger": the same flow with the project's client id, and the code traded through the
 * OpenSlate token server, which holds the project's secret. Only the code and the verifier are sent
 * to it. Tokens on file without saved credentials mean this mode, so any credentials of the user's
 * own developer app are removed, but only once the exchange has succeeded: a failed sign-in keeps them.
 */
export async function connectWithKroger(deps: ProjectConnectDeps): Promise<ConnectResult> {
  return runCodeFlow(deps, {
    clientId: deps.clientId,
    exchange: (code, verifier) =>
      brokerExchangeCode({ code, verifier }, { fetchImpl: deps.broker.fetchImpl, origin: deps.broker.origin, now: deps.now, signal: deps.signal }),
    beforeSave: () => deps.storage.clearAll(),
  })
}

/** Removes the tokens, the client id and secret. The caller also clears the saved store. */
export async function disconnectKroger(storage: KrogerStorage): Promise<void> {
  await storage.clearAll()
}

/** Which way the saved sign-in was made: with the user's own developer app, through the token server, or none. */
export async function connectionMode(storage: KrogerStorage): Promise<'byo' | 'project' | null> {
  if ((await storage.getTokens()) === null) return null
  return (await storage.getCredentials()) !== null ? 'byo' : 'project'
}

/**
 * Connected means tokens on file that this build can refresh: with saved credentials, or through the
 * token server when this build has one (`projectConfigured`).
 */
export async function isConnected(storage: KrogerStorage, projectConfigured = false): Promise<boolean> {
  const mode = await connectionMode(storage)
  return mode === 'byo' || (mode === 'project' && projectConfigured)
}
