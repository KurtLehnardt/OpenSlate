import { describe, expect, it } from 'vitest'
import { connectKroger, disconnectKroger, isConnected } from './connect'
import { KrogerHttpError } from './http'
import { KROGER_CALLBACK_SCHEME, KROGER_REDIRECT_URI } from './oauth'
import { challengeFor } from './pkce'
import { FAKE_CLIENT_ID, FAKE_CLIENT_SECRET, TOKEN_RESPONSE } from './testing/fixtures'
import { memoryStorage, scriptedFetch } from './testing/fake-fetch'

const creds = { clientId: FAKE_CLIENT_ID, clientSecret: FAKE_CLIENT_SECRET }
const random = (n: number) => Uint8Array.from({ length: n }, (_, i) => (i * 31 + 7) % 256)

function params(url: string) {
  return new Map(url.split('?')[1].split('&').map((p) => p.split('=').map(decodeURIComponent) as [string, string]))
}

describe('connect', () => {
  it('does not spend the sign-in code when the secure storage cannot be written', async () => {
    const mem = memoryStorage({
      creds,
      ensureWritable: async () => {
        throw new KrogerHttpError('storage_not_ready')
      },
    })
    const f = scriptedFetch([{ status: 200, body: TOKEN_RESPONSE }])
    const r = await connectKroger({
      storage: mem.storage,
      fetchImpl: f.fetchImpl,
      random,
      now: () => 0,
      openAuth: async (url) => `${KROGER_REDIRECT_URI}?code=AUTHCODE&state=${params(url).get('state')}`,
    })
    expect(r).toEqual({ ok: false, message: new KrogerHttpError('storage_not_ready').message })
    expect(f.calls).toHaveLength(0)
  })

  it('runs the code flow: sign-in, state check, token exchange with the verifier, tokens stored', async () => {
    const mem = memoryStorage({ creds })
    const f = scriptedFetch([{ status: 200, body: TOKEN_RESPONSE }])
    let opened = ''
    const r = await connectKroger({
      storage: mem.storage,
      fetchImpl: f.fetchImpl,
      random,
      now: () => 0,
      openAuth: async (url, scheme) => {
        opened = url
        expect(scheme).toBe(KROGER_CALLBACK_SCHEME)
        return `${KROGER_REDIRECT_URI}?code=AUTHCODE&state=${params(url).get('state')}`
      },
    })
    expect(r).toEqual({ ok: true })
    const body = new Map((f.calls[0].init.body ?? '').split('&').map((p) => p.split('=').map(decodeURIComponent) as [string, string]))
    expect(body.get('code')).toBe('AUTHCODE')
    // The verifier sent on the exchange hashes to the challenge sent at sign-in.
    expect(challengeFor(body.get('code_verifier') ?? '')).toBe(params(opened).get('code_challenge'))
    expect(mem.peek().tokens?.refreshToken).toBe('fake-refresh-token-bbbb')
    // The tokens remember which app issued them, so they are only ever refreshed with its credentials.
    expect(mem.peek().tokens?.issuer).toEqual({ mode: 'byo', clientId: FAKE_CLIENT_ID })
  })

  it('stores nothing and makes no token request when the state does not match', async () => {
    const mem = memoryStorage({ creds })
    const f = scriptedFetch([])
    const r = await connectKroger({ storage: mem.storage, fetchImpl: f.fetchImpl, random, openAuth: async () => `${KROGER_REDIRECT_URI}?code=X&state=forged` })
    expect(r.ok).toBe(false)
    expect(f.calls).toHaveLength(0)
    expect(mem.peek().tokens).toBeNull()
  })

  it('reports a closed sheet and a failed sheet without a token request', async () => {
    const f = scriptedFetch([])
    const mem = memoryStorage({ creds })
    expect(await connectKroger({ storage: mem.storage, fetchImpl: f.fetchImpl, openAuth: async () => null })).toMatchObject({ ok: false })
    expect(
      await connectKroger({ storage: mem.storage, fetchImpl: f.fetchImpl, openAuth: async () => { throw new Error('sheet failed with ' + FAKE_CLIENT_SECRET) } })
    ).toEqual({ ok: false, message: 'The Kroger sign-in could not be opened.' })
    expect(f.calls).toHaveLength(0)
  })

  it('needs saved credentials first', async () => {
    const mem = memoryStorage()
    const r = await connectKroger({ storage: mem.storage, fetchImpl: scriptedFetch([]).fetchImpl, openAuth: async () => null })
    expect(r).toMatchObject({ ok: false })
  })

  it('shows Kroger rejection as a fixed message', async () => {
    const mem = memoryStorage({ creds })
    const f = scriptedFetch([{ status: 401, body: { error: 'unauthorized', error_description: 'invalid credentials' } }])
    const r = await connectKroger({ storage: mem.storage, fetchImpl: f.fetchImpl, random, openAuth: async (u) => `${KROGER_REDIRECT_URI}?code=c&state=${params(u).get('state')}` })
    expect(r.ok).toBe(false)
    expect(mem.peek().tokens).toBeNull()
  })
})

describe('disconnect', () => {
  it('removes the credentials and tokens', async () => {
    const mem = memoryStorage({ creds, tokens: { accessToken: 'a', refreshToken: 'r', expiresAt: 1 } })
    expect(await isConnected(mem.storage)).toBe(true)
    await disconnectKroger(mem.storage)
    expect(mem.peek()).toEqual({ creds: null, tokens: null })
    expect(await isConnected(mem.storage)).toBe(false)
  })
})
