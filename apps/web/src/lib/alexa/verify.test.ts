/** Only what Amazon signed gets in. The certificates are made for this test (testing/signed.json), under a root of their own. */
import { describe, expect, it, vi } from 'vitest'
import { rootCertificates } from 'node:tls'
import signed from './testing/signed.json'
import { certAddress, createVerifier, isFresh, MAX_AGE_MS } from './verify'

const URL_OK = 'https://s3.amazonaws.com/echo.api/echo-api-cert-12.pem'
const NOW = Date.parse('2027-01-15T12:00:00Z')
const body = new TextEncoder().encode(signed.body)
const good = { signature: signed.signature, certUrl: URL_OK, body }

const verifierFor = (pem: string, { roots = [signed.root] as readonly string[], now = NOW } = {}) => {
  const fetchCert = vi.fn(async (_url: string) => pem)
  return { fetchCert, ...createVerifier({ fetchCert, now: () => now, roots }) }
}

describe('certAddress', () => {
  it.each([
    [URL_OK],
    ['https://s3.amazonaws.com:443/echo.api/echo-api-cert.pem'],
    ['HTTPS://S3.AMAZONAWS.COM/echo.api/echo-api-cert.pem'],
    ['https://s3.amazonaws.com/echo.api/../echo.api/echo-api-cert.pem'],
  ])('takes %s', (url) => {
    expect(certAddress(url)?.startsWith('https://s3.amazonaws.com/echo.api/')).toBe(true)
  })

  it.each([
    [''],
    ['http://s3.amazonaws.com/echo.api/echo-api-cert.pem'],
    ['https://notamazon.com/echo.api/echo-api-cert.pem'],
    ['https://s3.amazonaws.com.example.com/echo.api/echo-api-cert.pem'],
    ['https://s3.amazonaws.com/EcHo.aPi/echo-api-cert.pem'],
    ['https://s3.amazonaws.com/invalid.path/echo-api-cert.pem'],
    ['https://s3.amazonaws.com/echo.api/../invalid.path/echo-api-cert.pem'],
    ['https://s3.amazonaws.com/echo.api/%2e%2e/invalid.path/cert.pem'],
    ['https://s3.amazonaws.com:563/echo.api/echo-api-cert.pem'],
    ['https://user@s3.amazonaws.com/echo.api/echo-api-cert.pem'],
    ['file:///echo.api/cert.pem'],
  ])('refuses %j', (url) => {
    expect(certAddress(url)).toBeNull()
  })
})

describe('the signature', () => {
  it('lets a signed request in, and asks for the certificate once', async () => {
    const v = verifierFor(signed.chain)
    expect(await v.verifySignature(good)).toBeNull()
    expect(await v.verifySignature(good)).toBeNull()
    expect(v.fetchCert).toHaveBeenCalledTimes(1)
  })

  it('refuses a body that was changed, also by one letter or with a certificate that is known', async () => {
    const v = verifierFor(signed.chain)
    await v.verifySignature(good)
    expect(await v.verifySignature({ ...good, body: new TextEncoder().encode(signed.body.replace('milk', 'silk')) })).toBe('signature')
    expect(await v.verifySignature({ ...good, body: new TextEncoder().encode(`${signed.body} `) })).toBe('signature')
  })

  it.each([[null], [''], ['not base64!'], ['AAAA'], [signed.otherSignature]])('refuses the signature %j', async (signature) => {
    expect(await verifierFor(signed.chain).verifySignature({ ...good, signature })).toBe('signature')
  })

  it('asks no other address for a certificate', async () => {
    const v = verifierFor(signed.chain)
    expect(await v.verifySignature({ ...good, certUrl: 'https://example.com/echo.api/cert.pem' })).toBe('cert_url')
    expect(await v.verifySignature({ ...good, certUrl: null })).toBe('cert_url')
    expect(v.fetchCert).not.toHaveBeenCalled()
  })
})

describe('the certificate', () => {
  it.each<[string, string, string]>([
    ['for another name', signed.other, signed.otherSignature],
    ['signed by one that may not sign others', signed.fake, signed.fakeSignature],
    ['without the one that signed it', signed.chain.slice(0, signed.chain.indexOf('-----END CERTIFICATE-----') + 25), signed.signature],
    ['that is no certificate', 'hello', signed.signature],
    ['that is broken', signed.chain.replace(/[A-Z]/g, 'A'), signed.signature],
  ])('is refused %s', async (_name, pem, signature) => {
    expect(await verifierFor(pem).verifySignature({ ...good, signature })).toBe('cert')
  })

  it('is refused under the roots of the internet, because its own root is not one of them', async () => {
    expect(await verifierFor(signed.chain, { roots: rootCertificates }).verifySignature(good)).toBe('cert')
  })

  it.each([['before it is valid', '2020-01-01T00:00:00Z'], ['after it has ended', '2150-01-01T00:00:00Z']])('is refused %s', async (_name, at) => {
    expect(await verifierFor(signed.chain, { now: Date.parse(at) }).verifySignature(good)).toBe('cert')
  })

  it('is refused when it cannot be read, and asked for again the next time', async () => {
    let fails = true
    const v = createVerifier({ fetchCert: async () => (fails ? Promise.reject(new Error('offline')) : signed.chain), now: () => NOW, roots: [signed.root] })
    expect(await v.verifySignature(good)).toBe('cert')
    fails = false
    expect(await v.verifySignature(good)).toBeNull()
  })
})

describe('the age', () => {
  it('is at most 150 seconds, in both directions', () => {
    const at = (ms: number) => new Date(NOW + ms).toISOString()
    expect([0, -MAX_AGE_MS, MAX_AGE_MS].map((ms) => isFresh(at(ms), NOW))).toEqual([true, true, true])
    expect([-MAX_AGE_MS - 1, MAX_AGE_MS + 1].map((ms) => isFresh(at(ms), NOW))).toEqual([false, false])
    expect([undefined, '', 'now', 5].map((t) => isFresh(t, NOW))).toEqual([false, false, false, false])
  })
})
