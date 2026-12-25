import { describe, expect, it } from 'vitest'
import { KrogerHttpError, guardFetch, hardenedFetch, isAllowedUrl, type KrogerFetch } from './http'
import { scriptedFetch } from './testing/fake-fetch'

const ORIGIN = 'https://api.example.test'
const req = (url: string) => ({ url, method: 'GET' as const, headers: {} })

describe('isAllowedUrl', () => {
  it.each([
    [`${ORIGIN}/v1/x`, true],
    [`${ORIGIN}/v1/x?a=b%20c`, true],
    ['http://api.example.test/v1/x', false],
    [`${ORIGIN}.evil.test/v1/x`, false],
    ['https://api.example.test@evil.test/v1/x', false],
    [`${ORIGIN}@evil.test/v1/x`, false],
    [`${ORIGIN}//evil.test/x`, false],
    [`${ORIGIN}/v1/x#frag`, false],
    [`${ORIGIN}/v1/x y`, false],
    ['https://api-ce.example.test/v1/x', false],
    [`${ORIGIN}`, false],
  ])('%s -> %s', (url, expected) => {
    expect(isAllowedUrl(url, ORIGIN)).toBe(expected)
  })
  it('refuses an allowed origin that is not https or ends with a slash', () => {
    expect(isAllowedUrl('http://a.test/x', 'http://a.test')).toBe(false)
    expect(isAllowedUrl('https://a.test//x', 'https://a.test/')).toBe(false)
  })
})

describe('guardFetch', () => {
  const okFetch: KrogerFetch = async () => ({ status: 200, text: async () => '{}' })
  const init = { method: 'GET' as const, headers: {}, redirect: 'manual' as const, credentials: 'omit' as const, signal: new AbortController().signal }
  it('passes a request to the allowed origin through', async () => {
    const calls: string[] = []
    const guarded = guardFetch(async (u, i) => (calls.push(u), okFetch(u, i)), ORIGIN)
    await expect(guarded(`${ORIGIN}/v1/x`, init)).resolves.toMatchObject({ status: 200 })
    expect(calls).toEqual([`${ORIGIN}/v1/x`])
  })
  it.each(['https://evil.test/v1/x', 'http://api.example.test/v1/x', `${ORIGIN}.evil.test/v1/x`, 'https://api-ce.example.test/v1/x'])(
    'refuses %s without calling the real fetch',
    async (url) => {
      let called = 0
      const guarded = guardFetch(async (u, i) => (called++, okFetch(u, i)), ORIGIN)
      await expect(guarded(url, init)).rejects.toMatchObject({ code: 'refused' })
      expect(called).toBe(0)
    }
  )
})

describe('hardenedFetch with statusOnly (issue #412)', () => {
  const failing: Array<[string, () => Promise<string>]> = [
    ['fails', () => Promise.reject(new Error('connection lost'))],
    ['never ends', () => new Promise<string>(() => undefined)],
  ]
  it.each(failing)('returns the status when the body %s', async (_name, text) => {
    const fetchImpl: KrogerFetch = async () => ({ status: 204, text })
    await expect(hardenedFetch(req(`${ORIGIN}/v1/x`), { fetchImpl, allowedOrigin: ORIGIN, timeoutMs: 20, statusOnly: true })).resolves.toEqual({ status: 204, text: '' })
  })
  it('aborts the request once the status is in, so an unread body does not keep it open', async () => {
    let signal: AbortSignal | undefined
    let abortedBeforeStatusRead = false
    const fetchImpl: KrogerFetch = async (_u, init) => {
      signal = init.signal
      return {
        // As a native response might after a cancel: the status must be read first.
        get status() {
          abortedBeforeStatusRead ||= init.signal.aborted
          return init.signal.aborted ? -1 : 204
        },
        text: () => new Promise<string>(() => undefined),
      }
    }
    await expect(hardenedFetch(req(`${ORIGIN}/v1/x`), { fetchImpl, allowedOrigin: ORIGIN, statusOnly: true })).resolves.toEqual({ status: 204, text: '' })
    expect(signal?.aborted).toBe(true)
    expect(abortedBeforeStatusRead).toBe(false)
  })
  it('does not abort a request whose body it read', async () => {
    let signal: AbortSignal | undefined
    const fetchImpl: KrogerFetch = async (_u, init) => ((signal = init.signal), { status: 200, text: async () => 'ok' })
    await hardenedFetch(req(`${ORIGIN}/v1/x`), { fetchImpl, allowedOrigin: ORIGIN })
    expect(signal?.aborted).toBe(false)
  })
  it('still fails such a body when the text is needed', async () => {
    const fetchImpl: KrogerFetch = async () => ({ status: 200, text: () => new Promise<string>(() => undefined) })
    await expect(hardenedFetch(req(`${ORIGIN}/v1/x`), { fetchImpl, allowedOrigin: ORIGIN, timeoutMs: 20 })).rejects.toMatchObject({ code: 'timeout' })
  })
})

describe('hardenedFetch', () => {
  it('refuses another host without making a request', async () => {
    const f = scriptedFetch([])
    await expect(hardenedFetch(req('https://evil.test/x'), { fetchImpl: f.fetchImpl, allowedOrigin: ORIGIN })).rejects.toMatchObject({ code: 'refused' })
    expect(f.calls).toHaveLength(0)
  })

  it('sends no cookies, follows no redirects and passes a signal', async () => {
    const f = scriptedFetch([{ status: 200, raw: 'ok' }])
    const r = await hardenedFetch(req(`${ORIGIN}/v1/x`), { fetchImpl: f.fetchImpl, allowedOrigin: ORIGIN })
    expect(r).toEqual({ status: 200, text: 'ok' })
    expect(f.calls[0].init.redirect).toBe('manual')
    expect(f.calls[0].init.credentials).toBe('omit')
    expect(f.calls[0].init.signal).toBeInstanceOf(AbortSignal)
  })

  it('times out when the server never answers', async () => {
    const hang: KrogerFetch = (_u, init) => new Promise((_res, rej) => init.signal.addEventListener('abort', () => rej(new Error('x'))))
    await expect(hardenedFetch(req(`${ORIGIN}/v1/x`), { fetchImpl: hang, allowedOrigin: ORIGIN, timeoutMs: 20 })).rejects.toMatchObject({ code: 'timeout' })
  })

  it('stops when the user cancels', async () => {
    const hang: KrogerFetch = (_u, init) => new Promise((_res, rej) => init.signal.addEventListener('abort', () => rej(new Error('x'))))
    const ctl = new AbortController()
    const p = hardenedFetch(req(`${ORIGIN}/v1/x`), { fetchImpl: hang, allowedOrigin: ORIGIN, signal: ctl.signal })
    ctl.abort()
    await expect(p).rejects.toMatchObject({ code: 'cancelled' })
    await expect(hardenedFetch(req(`${ORIGIN}/v1/x`), { fetchImpl: hang, allowedOrigin: ORIGIN, signal: ctl.signal })).rejects.toMatchObject({ code: 'cancelled' })
  })

  it('turns a thrown network error into a fixed message without the original text', async () => {
    const boom: KrogerFetch = async () => {
      throw new Error('socket hang up Bearer SECRET-TOKEN-123')
    }
    const err = await hardenedFetch(req(`${ORIGIN}/v1/x`), { fetchImpl: boom, allowedOrigin: ORIGIN }).catch((e: unknown) => e)
    expect(err).toBeInstanceOf(KrogerHttpError)
    expect((err as KrogerHttpError).code).toBe('network')
    expect((err as KrogerHttpError).message).not.toContain('SECRET-TOKEN-123')
  })
})
