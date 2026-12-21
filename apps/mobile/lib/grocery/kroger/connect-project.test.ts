import { describe, expect, it } from 'vitest'
import { BROKER_TOKEN_PATH } from './broker'
import { connectWithKroger, connectionMode, isConnected } from './connect'
import { KrogerHttpError } from './http'
import { KROGER_CALLBACK_SCHEME, KROGER_REDIRECT_URI } from './oauth'
import { challengeFor } from './pkce'
import { TOKEN_RESPONSE } from './testing/fixtures'
import { memoryStorage, scriptedFetch } from './testing/fake-fetch'

const ORIGIN = 'https://broker.example.test'
const PROJECT_ID = 'openslate-project-client-id'
const random = (n: number) => Uint8Array.from({ length: n }, (_, i) => (i * 17 + 3) % 256)
const own = { clientId: 'own-id', clientSecret: 'own-secret' }

function params(url: string) {
  return new Map(url.split('?')[1].split('&').map((p) => p.split('=').map(decodeURIComponent) as [string, string]))
}

function run(opts: { mem: ReturnType<typeof memoryStorage>; reply?: Parameters<typeof scriptedFetch>[0]; back?: (url: string) => string | null }) {
  const b = scriptedFetch(opts.reply ?? [{ status: 200, body: TOKEN_RESPONSE }])
  let opened = ''
  const result = connectWithKroger({
    storage: opts.mem.storage,
    clientId: PROJECT_ID,
    broker: { fetchImpl: b.fetchImpl, origin: ORIGIN },
    random,
    now: () => 0,
    openAuth: async (url, scheme) => {
      opened = url
      expect(scheme).toBe(KROGER_CALLBACK_SCHEME)
      return opts.back ? opts.back(url) : `${KROGER_REDIRECT_URI}?code=AUTHCODE&state=${params(url).get('state')}`
    },
  })
  return { b, result, opened: () => opened }
}

describe('M3: Sign in with Kroger', () => {
  it('opens Kroger with the project client id, PKCE and state, and trades the code through the token server', async () => {
    const mem = memoryStorage()
    const { b, result, opened } = run({ mem })
    expect(await result).toEqual({ ok: true })
    const q = params(opened())
    expect(opened().startsWith('https://api.kroger.com/v1/connect/oauth2/authorize?')).toBe(true)
    expect(q.get('client_id')).toBe(PROJECT_ID)
    expect(q.get('redirect_uri')).toBe(KROGER_REDIRECT_URI)
    expect(q.get('code_challenge_method')).toBe('S256')
    expect(q.get('scope')).toBe('product.compact cart.basic:write')
    expect(b.calls).toHaveLength(1)
    expect(b.calls[0].url).toBe(`${ORIGIN}${BROKER_TOKEN_PATH}`)
    const body = JSON.parse(b.calls[0].init.body ?? '') as Record<string, string>
    expect(Object.keys(body).sort()).toEqual(['code', 'code_verifier', 'grant_type'])
    expect(body.code).toBe('AUTHCODE')
    expect(challengeFor(body.code_verifier)).toBe(q.get('code_challenge'))
    expect(mem.peek().tokens?.refreshToken).toBe('fake-refresh-token-bbbb')
    expect(mem.peek().tokens?.issuer).toEqual({ mode: 'project', clientId: PROJECT_ID })
    expect(mem.peek().creds).toBeNull()
  })

  it('stores nothing and contacts nobody when the state does not match, or the user cancels', async () => {
    for (const back of [(u: string) => `${KROGER_REDIRECT_URI}?code=AUTHCODE&state=wrong${params(u).get('state')}`, () => null]) {
      const mem = memoryStorage({ creds: own })
      const { b, result } = run({ mem, back })
      expect((await result).ok).toBe(false)
      expect(b.calls).toHaveLength(0)
      expect(mem.peek()).toEqual({ creds: own, tokens: null })
    }
  })

  it('does not spend the code when the secure storage cannot be written', async () => {
    const mem = memoryStorage({
      ensureWritable: async () => {
        throw new KrogerHttpError('storage_not_ready')
      },
    })
    const { b, result } = run({ mem })
    expect(await result).toEqual({ ok: false, message: new KrogerHttpError('storage_not_ready').message })
    expect(b.calls).toHaveLength(0)
  })

  it('keeps the saved BYO credentials when the exchange fails', async () => {
    const mem = memoryStorage({ creds: own })
    const { result } = run({ mem, reply: [{ status: 502, body: { error: 'upstream_unavailable' } }] })
    const r = await result
    expect(r).toEqual({ ok: false, message: new KrogerHttpError('token_server').message })
    expect(mem.peek().creds).toEqual(own)
  })

  it('removes the saved BYO credentials only after the tokens were saved', async () => {
    const mem = memoryStorage({ creds: own })
    const { result } = run({ mem })
    expect(await result).toEqual({ ok: true })
    expect(mem.peek().creds).toBeNull()
    expect(mem.writes.slice(-2)).toEqual(['tokens', 'clearCredentials'])
    expect(mem.writes).not.toContain('clearAll')
  })

  it('keeps the saved BYO credentials (and their sign-in) when saving the new tokens fails', async () => {
    const byoTokens = { accessToken: 'a', refreshToken: 'r', expiresAt: 1, issuer: { mode: 'byo', clientId: 'own-id' } } as const
    const mem = memoryStorage({ creds: own, tokens: byoTokens })
    mem.storage.saveTokens = async () => {
      throw new KrogerHttpError('storage_not_ready')
    }
    const { result } = run({ mem })
    expect(await result).toEqual({ ok: false, message: new KrogerHttpError('storage_not_ready').message })
    expect(mem.peek()).toEqual({ creds: own, tokens: byoTokens })
    expect(mem.writes).not.toContain('clearCredentials')
  })

  it('refuses an answer without a refresh token', async () => {
    const mem = memoryStorage()
    const { result } = run({ mem, reply: [{ status: 200, body: { access_token: 'x', expires_in: 1800 } }] })
    expect((await result).ok).toBe(false)
    expect(mem.peek().tokens).toBeNull()
  })
})

describe('which mode is connected', () => {
  const plain = { accessToken: 'a', refreshToken: 'r', expiresAt: 1 }
  const project = { ...plain, issuer: { mode: 'project', clientId: PROJECT_ID } } as const
  const byo = { ...plain, issuer: { mode: 'byo', clientId: 'own-id' } } as const

  it('comes from the issuer saved with the tokens, not from whether credentials are on file', async () => {
    expect(await connectionMode(memoryStorage({ creds: own, tokens: byo }).storage)).toBe('byo')
    expect(await connectionMode(memoryStorage({ tokens: project }).storage)).toBe('project')
    // Project tokens stay project tokens when BYO credentials are also on file.
    expect(await connectionMode(memoryStorage({ creds: own, tokens: project }).storage)).toBe('project')
    // BYO tokens without their credentials, or next to another app's, cannot be refreshed.
    expect(await connectionMode(memoryStorage({ tokens: byo }).storage)).toBeNull()
    expect(await connectionMode(memoryStorage({ creds: { clientId: 'other-id', clientSecret: 's' }, tokens: byo }).storage)).toBeNull()
    expect(await connectionMode(memoryStorage({ creds: own }).storage)).toBeNull()
  })

  it('treats tokens saved before issuers existed as BYO, and only with credentials', async () => {
    expect(await connectionMode(memoryStorage({ creds: own, tokens: plain }).storage)).toBe('byo')
    expect(await connectionMode(memoryStorage({ tokens: plain }).storage)).toBeNull()
  })

  it('counts project tokens as connected only when this build has the token server for the same client id', async () => {
    expect(await isConnected(memoryStorage({ tokens: project }).storage, { clientId: PROJECT_ID })).toBe(true)
    expect(await isConnected(memoryStorage({ tokens: project }).storage, { clientId: 'another-project-id' })).toBe(false)
    expect(await isConnected(memoryStorage({ tokens: project }).storage, null)).toBe(false)
    expect(await isConnected(memoryStorage({ tokens: project }).storage)).toBe(false)
    expect(await isConnected(memoryStorage({ creds: own, tokens: byo }).storage, null)).toBe(true)
    expect(await isConnected(memoryStorage({ tokens: byo }).storage, { clientId: PROJECT_ID })).toBe(false)
  })
})
