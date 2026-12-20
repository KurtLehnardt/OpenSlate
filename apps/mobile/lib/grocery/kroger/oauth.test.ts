import { describe, expect, it } from 'vitest'
import { KrogerHttpError } from './http'
import {
  KROGER_REDIRECT_URI,
  KROGER_SCOPES,
  buildAuthorizeUrl,
  clientCredentialsToken,
  exchangeCode,
  parseCallback,
  refreshTokens,
} from './oauth'
import { base64 } from './pkce'
import { AUTH_ERROR_INVALID_GRANT, FAKE_CLIENT_ID, FAKE_CLIENT_SECRET, APP_TOKEN_RESPONSE, REFRESHED_TOKEN_RESPONSE, TOKEN_RESPONSE } from './testing/fixtures'
import { scriptedFetch } from './testing/fake-fetch'

const creds = { clientId: FAKE_CLIENT_ID, clientSecret: FAKE_CLIENT_SECRET }

describe('authorize address', () => {
  const url = buildAuthorizeUrl({ clientId: FAKE_CLIENT_ID, state: 'STATE123', challenge: 'CHALLENGE-abc' })
  it('is the documented authorize endpoint over https', () => {
    expect(url.startsWith('https://api.kroger.com/v1/connect/oauth2/authorize?')).toBe(true)
  })
  it('carries code response type, S256 challenge, state, scopes and the registered redirect', () => {
    const q = new Map(url.split('?')[1].split('&').map((p) => p.split('=').map(decodeURIComponent) as [string, string]))
    expect(q.get('response_type')).toBe('code')
    expect(q.get('client_id')).toBe(FAKE_CLIENT_ID)
    expect(q.get('redirect_uri')).toBe(KROGER_REDIRECT_URI)
    expect(q.get('scope')).toBe(KROGER_SCOPES)
    expect(q.get('state')).toBe('STATE123')
    expect(q.get('code_challenge')).toBe('CHALLENGE-abc')
    expect(q.get('code_challenge_method')).toBe('S256')
  })
  it('never carries the client secret', () => {
    expect(url).not.toContain(FAKE_CLIENT_SECRET)
  })
  it('asks for the product and cart scopes and no profile scope', () => {
    expect(KROGER_SCOPES).toBe('product.compact cart.basic:write')
    expect(KROGER_SCOPES).not.toMatch(/profile|identity/)
  })
})

describe('callback', () => {
  const ok = `${KROGER_REDIRECT_URI}?code=zWrT1Gkd&state=S1`
  it('accepts a matching state with a code', () => {
    expect(parseCallback(ok, 'S1')).toEqual({ ok: true, code: 'zWrT1Gkd' })
  })
  it('refuses a wrong state, a missing state and a replay with a new state', () => {
    expect(parseCallback(ok, 'S2')).toMatchObject({ ok: false, reason: 'state' })
    expect(parseCallback(`${KROGER_REDIRECT_URI}?code=x`, 'S1')).toMatchObject({ ok: false, reason: 'state' })
    expect(parseCallback(ok, 'S1').ok).toBe(true)
    expect(parseCallback(ok, 'NEWSTATE')).toMatchObject({ ok: false })
  })
  it.each([
    ['a longer path', 'skylite://kroger/callback/extra'],
    ['a path that only starts the same', 'skylite://kroger/callbackevil'],
    ['a look-alike with a dot', 'skylite://kroger/callback.evil'],
    ['a look-alike host', 'skylite://kroger.evil/callback'],
    ['another scheme', 'skylite2://kroger/callback'],
    ['a trailing slash', 'skylite://kroger/callback/'],
  ])('refuses %s even with a good state and code', (_name, base) => {
    expect(parseCallback(`${base}?code=zWrT1Gkd&state=S1`, 'S1')).toMatchObject({ ok: false, reason: 'no_code' })
  })
  it('accepts the registered address with a fragment after the query', () => {
    expect(parseCallback(`${ok}#done`, 'S1')).toEqual({ ok: true, code: 'zWrT1Gkd' })
  })
  it('treats a closed sheet as cancelled', () => {
    expect(parseCallback(null, 'S1')).toMatchObject({ ok: false, reason: 'cancelled' })
  })
  it('treats an error parameter as denied, even with a code', () => {
    expect(parseCallback(`${KROGER_REDIRECT_URI}?error=access_denied&state=S1&code=x`, 'S1')).toMatchObject({ ok: false, reason: 'denied' })
  })
  it('needs a code', () => {
    expect(parseCallback(`${KROGER_REDIRECT_URI}?state=S1`, 'S1')).toMatchObject({ ok: false, reason: 'no_code' })
  })
  it('refuses an address that is not the registered redirect', () => {
    expect(parseCallback('https://evil.test/cb?code=x&state=S1', 'S1')).toMatchObject({ ok: false })
  })
  it('ignores a fragment and decodes the code', () => {
    expect(parseCallback(`${KROGER_REDIRECT_URI}?state=S1&code=a%2Bb#frag`, 'S1')).toEqual({ ok: true, code: 'a+b' })
  })
})

describe('token requests', () => {
  it('exchanges a code with Basic auth, the verifier and the redirect, and stores an expiry from expires_in', async () => {
    const f = scriptedFetch([{ status: 200, body: TOKEN_RESPONSE }])
    const t = await exchangeCode({ code: 'CODE', verifier: 'VERIFIER' }, creds, { fetchImpl: f.fetchImpl, now: () => 1_000_000 })
    expect(t).toEqual({ accessToken: 'fake-access-token-aaaa', refreshToken: 'fake-refresh-token-bbbb', expiresAt: 1_000_000 + 1800 * 1000 })
    const c = f.calls[0]
    expect(c.url).toBe('https://api.kroger.com/v1/connect/oauth2/token')
    expect(c.init.method).toBe('POST')
    expect(c.init.headers.Authorization).toBe(`Basic ${base64(`${FAKE_CLIENT_ID}:${FAKE_CLIENT_SECRET}`)}`)
    expect(c.init.headers['Content-Type']).toBe('application/x-www-form-urlencoded')
    expect(c.init.body).toBe(`grant_type=authorization_code&code=CODE&redirect_uri=${encodeURIComponent(KROGER_REDIRECT_URI)}&code_verifier=VERIFIER`)
    expect(c.init.redirect).toBe('manual')
    expect(c.init.credentials).toBe('omit')
  })

  it('sends the client secret only in the Authorization header, never in the body or address', async () => {
    const f = scriptedFetch([{ status: 200, body: TOKEN_RESPONSE }])
    await exchangeCode({ code: 'CODE', verifier: 'V' }, creds, { fetchImpl: f.fetchImpl })
    expect(f.calls[0].url).not.toContain(FAKE_CLIENT_SECRET)
    expect(f.calls[0].init.body).not.toContain(FAKE_CLIENT_SECRET)
  })

  it('refreshes with the refresh token and Basic auth', async () => {
    const f = scriptedFetch([{ status: 200, body: REFRESHED_TOKEN_RESPONSE }])
    const t = await refreshTokens('old-refresh', creds, { fetchImpl: f.fetchImpl, now: () => 0 })
    expect(t.refreshToken).toBe('fake-refresh-token-dddd')
    expect(f.calls[0].init.body).toBe('grant_type=refresh_token&refresh_token=old-refresh')
    expect(f.calls[0].init.headers.Authorization).toMatch(/^Basic /)
  })

  it('gets an app level token with the product scope and no refresh token', async () => {
    const f = scriptedFetch([{ status: 200, body: APP_TOKEN_RESPONSE }])
    const t = await clientCredentialsToken(creds, { fetchImpl: f.fetchImpl, now: () => 5 })
    expect(t.refreshToken).toBeNull()
    expect(f.calls[0].init.body).toBe('grant_type=client_credentials&scope=product.compact')
  })

  it('maps on a refresh: invalid_grant, 401 (signed out), 429 and 500 to their own error codes', async () => {
    const codes = async (reply: { status: number; body?: unknown }) => {
      const f = scriptedFetch([reply])
      try {
        await refreshTokens('r', creds, { fetchImpl: f.fetchImpl })
      } catch (e) {
        return (e as KrogerHttpError).code
      }
      return 'no error'
    }
    expect(await codes({ status: 400, body: AUTH_ERROR_INVALID_GRANT })).toBe('invalid_grant')
    expect(await codes({ status: 400, body: { error: 'invalid_request' } })).toBe('bad_request')
    expect(await codes({ status: 401, body: { error: 'unauthorized' } })).toBe('signed_out')
    expect(await codes({ status: 429 })).toBe('rate_limited')
    expect(await codes({ status: 500 })).toBe('server')
  })

  it('maps a 401 to bad credentials on the code exchange and on the app token', async () => {
    const f1 = scriptedFetch([{ status: 401, body: {} }])
    await expect(exchangeCode({ code: 'c', verifier: 'v' }, creds, { fetchImpl: f1.fetchImpl })).rejects.toMatchObject({ code: 'bad_credentials' })
    const f2 = scriptedFetch([{ status: 401, body: {} }])
    await expect(clientCredentialsToken(creds, { fetchImpl: f2.fetchImpl })).rejects.toMatchObject({ code: 'bad_credentials' })
  })

  it('rejects an answer with no access token', async () => {
    const f = scriptedFetch([{ status: 200, body: { expires_in: 1800 } }])
    await expect(exchangeCode({ code: 'c', verifier: 'v' }, creds, { fetchImpl: f.fetchImpl })).rejects.toMatchObject({ code: 'bad_response' })
  })

  it('rejects an answer that is not JSON', async () => {
    const f = scriptedFetch([{ status: 200, raw: '<html>' }])
    await expect(exchangeCode({ code: 'c', verifier: 'v' }, creds, { fetchImpl: f.fetchImpl })).rejects.toMatchObject({ code: 'bad_response' })
  })
})
