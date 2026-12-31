/** The requests to the family's own server for Alexa, and which address may be one. */
import { describe, expect, it, vi } from 'vitest'
import { createAlexaClient, type AlexaFetch, type AlexaRequestInit } from './client'
import { alexaServerUrl } from './server'

const URL = 'https://home.example/api/alexa/device'
const TOKEN = 't'.repeat(43)

describe('alexaServerUrl', () => {
  it.each([
    ['https://home.example', URL],
    [' https://home.example/ ', URL],
    ['https://home.example:8443', 'https://home.example:8443/api/alexa/device'],
  ])('%j', (setting, url) => {
    expect(alexaServerUrl(setting)).toBe(url)
  })

  it.each([[undefined], [''], ['http://home.example'], ['home.example'], ['https://home.example/app'], ['https://user@home.example'], ['https://home.example?x=1'], ['https://home.example#x'], ['https://'], ['javascript:alert(1)']])('%j is none', (setting) => {
    expect(alexaServerUrl(setting)).toBeNull()
  })
})

function client(status: number, body: unknown) {
  const fetchImpl = vi.fn(async (_url: string, _init: AlexaRequestInit) => ({ status, text: async () => (typeof body === 'string' ? body : JSON.stringify(body)) }))
  return { fetchImpl, client: createAlexaClient({ url: URL, fetchImpl }) }
}

describe('createAlexaClient', () => {
  it('sends to the one address, without cookies or redirects, and the token only in its header', async () => {
    const { client: c, fetchImpl } = client(200, { commands: [], needsSnapshot: true })
    expect(await c.sync(TOKEN, { done: [] })).toEqual({ ok: true, value: { commands: [], needsSnapshot: true } })
    const [url, init] = fetchImpl.mock.calls[0]!
    expect([url, init.method, init.redirect, init.credentials, init.headers.Authorization]).toEqual([URL, 'POST', 'manual', 'omit', `Bearer ${TOKEN}`])
    expect(JSON.parse(init.body)).toEqual({ op: 'sync', done: [] })
  })

  it('a code has no token yet', async () => {
    const { client: c, fetchImpl } = client(200, { token: TOKEN })
    expect(await c.link('123456')).toEqual({ ok: true, value: { token: TOKEN } })
    expect(fetchImpl.mock.calls[0]![1].headers).not.toHaveProperty('Authorization')
  })

  it.each([
    [400, 'refused'],
    [401, 'refused'],
    [404, 'off'],
    [429, 'busy'],
    [503, 'off'],
    [500, 'offline'],
    [302, 'offline'],
  ])('%s is %s', async (status, problem) => {
    expect(await client(status, {}).client.sync(TOKEN, { done: [] })).toEqual({ ok: false, problem })
  })

  it.each([['no JSON', '<html>'], ['no token', {}], ['a token in another form', { token: 'x' }]])('an answer with %s is none', async (_name, body) => {
    expect(await client(200, body).client.link('123456')).toEqual({ ok: false, problem: 'offline' })
  })

  it('leaves out a command that it does not know, so that it is not reported as done', async () => {
    const known = { id: '00000000-0000-4000-8000-000000000001', at: '2026-12-31T20:00:00.000Z', command: { kind: 'grocery.add', items: 'milk' } }
    const { client: c } = client(200, { commands: [known, { ...known, command: { kind: 'other' } }, { ...known, id: 'x' }, null], needsSnapshot: false })
    expect(await c.sync(TOKEN, { done: [] })).toEqual({ ok: true, value: { commands: [known], needsSnapshot: false } })
  })

  it('gives up on a server that never answers, and on an answer that never ends', async () => {
    const never = () => new Promise<never>(() => undefined)
    const stopped: boolean[] = []
    const hang: AlexaFetch = (_url, init) => (init.signal.addEventListener('abort', () => stopped.push(true)), never())
    expect(await createAlexaClient({ url: URL, fetchImpl: hang, timeoutMs: 5 }).unlink(TOKEN)).toEqual({ ok: false, problem: 'offline' })
    expect(await createAlexaClient({ url: URL, fetchImpl: async () => ({ status: 200, text: never }), timeoutMs: 5 }).unlink(TOKEN)).toEqual({ ok: false, problem: 'offline' })
    expect(stopped).toEqual([true])
  })
})
