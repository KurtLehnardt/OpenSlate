/**
 * Tokens, secrets and sign-in codes must never be logged or put in a message. These tests push a
 * recognizable value through every failing path and look for it in what is thrown, returned and logged.
 */
import { describe, expect, it, vi } from 'vitest'
import { createKrogerClient } from './client'
import { connectKroger } from './connect'
import { KrogerHttpError, type KrogerFetch } from './http'
import { KROGER_REDIRECT_URI, exchangeCode, refreshTokens } from './oauth'
import { parseProducts } from './match'
import { newRow, performSend, toggleSelect, withResults } from './send-state'
import { PRODUCTS_RESPONSE } from './testing/fixtures'
import { memoryStorage } from './testing/fake-fetch'

const SECRET = 'LEAK-CHECK-SECRET-7731'
const TOKEN = 'LEAK-CHECK-TOKEN-5519'
const CODE = 'LEAK-CHECK-CODE-9042'
const creds = { clientId: 'LEAK-CHECK-ID-1', clientSecret: SECRET }

function mentions(value: unknown): boolean {
  const text = value instanceof Error ? `${value.name} ${value.message} ${value.stack ?? ''}` : JSON.stringify(value) ?? String(value)
  return [SECRET, TOKEN, CODE, creds.clientId].some((s) => text.includes(s))
}

const failing = (status: number): KrogerFetch => async () => ({ status, text: async () => `{"error":"x","echo":"${SECRET} ${TOKEN} ${CODE}"}` })
const throwing: KrogerFetch = async () => {
  throw new Error(`network failure for Bearer ${TOKEN} and Basic ${SECRET} and code ${CODE}`)
}

describe('no secret in errors, results or logs', () => {
  it.each([[400], [401], [403], [429], [500], [302]])('token request with status %i', async (status) => {
    const err = await exchangeCode({ code: CODE, verifier: 'v' }, creds, { fetchImpl: failing(status) }).catch((e: unknown) => e)
    expect(err).toBeInstanceOf(KrogerHttpError)
    expect(mentions(err)).toBe(false)
  })

  it('token request that throws', async () => {
    const err = await refreshTokens(TOKEN, creds, { fetchImpl: throwing }).catch((e: unknown) => e)
    expect(mentions(err)).toBe(false)
  })

  it.each([[401], [403], [429], [500]])('cart call with status %i', async (status) => {
    const mem = memoryStorage({ creds, tokens: { accessToken: TOKEN, refreshToken: TOKEN, expiresAt: Date.now() + 600_000 } })
    const client = createKrogerClient({ fetchImpl: failing(status), storage: mem.storage })
    const err = await client.addToCart([{ upc: '1', quantity: 1 }], 'PICKUP').catch((e: unknown) => e)
    expect(mentions(err)).toBe(false)
  })

  it('connect result and every console call', async () => {
    const spies = (['log', 'info', 'warn', 'error', 'debug'] as const).map((m) => vi.spyOn(console, m).mockImplementation(() => undefined))
    const mem = memoryStorage({ creds })
    const r = await connectKroger({
      storage: mem.storage,
      fetchImpl: failing(401),
      openAuth: async (url) => `${KROGER_REDIRECT_URI}?code=${CODE}&state=${/state=([^&]+)/.exec(url)?.[1]}`,
    })
    const r2 = await connectKroger({ storage: mem.storage, fetchImpl: throwing, openAuth: async (url) => `${KROGER_REDIRECT_URI}?code=${CODE}&state=${/state=([^&]+)/.exec(url)?.[1]}` })
    expect(mentions(r)).toBe(false)
    expect(mentions(r2)).toBe(false)
    for (const s of spies) {
      expect(mentions(s.mock.calls)).toBe(false)
      s.mockRestore()
    }
  })

  it('searching, refreshing and sending, failing in every way, never reach a logger or the console', async () => {
    const spies = (['log', 'info', 'warn', 'error', 'debug'] as const).map((m) => vi.spyOn(console, m).mockImplementation(() => undefined))
    const stale = { accessToken: TOKEN, refreshToken: TOKEN, expiresAt: 1000 }
    const bodies = [{ status: 400, text: `{"error":"invalid_grant","echo":"${SECRET} ${TOKEN} ${CODE}"}` }, { status: 500, text: `${SECRET} ${TOKEN}` }]
    const results: unknown[] = []
    for (const fetchImpl of [failing(401), failing(500), throwing, async () => ({ status: bodies[0].status, text: async () => bodies[0].text }), async () => ({ status: bodies[1].status, text: async () => bodies[1].text })] as KrogerFetch[]) {
      for (const tokens of [stale, { ...stale, expiresAt: Date.now() + 600_000 }]) {
        const client = createKrogerClient({ fetchImpl, storage: memoryStorage({ creds, tokens }).storage })
        results.push(await client.addToCart([{ upc: '1', quantity: 1 }], 'PICKUP').catch((e: unknown) => e))
        results.push(await client.searchProducts('milk', '01400376').catch((e: unknown) => e))
        results.push(await client.searchStores('45039').catch((e: unknown) => e))
        const found = parseProducts(PRODUCTS_RESPONSE)
        const row = toggleSelect(withResults(newRow('a', 'milk'), found, undefined), found[0].upc)
        const outcome = await performSend((lines, m) => client.addToCart(lines, m), [row], 'PICKUP')
        results.push(outcome)
      }
    }
    expect(results.length).toBeGreaterThan(20)
    for (const r of results) expect(mentions(r)).toBe(false)
    for (const s of spies) {
      expect(s).not.toHaveBeenCalled()
      s.mockRestore()
    }
  })
})
