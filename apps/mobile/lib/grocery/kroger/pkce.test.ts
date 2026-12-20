import { describe, expect, it } from 'vitest'
import { STATE_LENGTH, VERIFIER_LENGTH, base64, base64Url, challengeFor, makeState, makeVerifier, randomString } from './pkce'

/** A repeatable byte source. */
function seeded(start = 1) {
  let n = start
  return (len: number) => Uint8Array.from({ length: len }, () => (n = (n * 73 + 41) % 256))
}

describe('PKCE', () => {
  it('derives the S256 challenge of the RFC 7636 appendix B example', () => {
    expect(challengeFor('dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk')).toBe('E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM')
  })

  it('makes a 64 character verifier from the RFC 7636 alphabet', () => {
    const v = makeVerifier(seeded())
    expect(v).toHaveLength(VERIFIER_LENGTH)
    expect(v).toMatch(/^[A-Za-z0-9\-._~]{64}$/)
  })

  it('makes a 32 character state and different values from different bytes', () => {
    const a = makeState(seeded(1))
    const b = makeState(seeded(2))
    expect(a).toHaveLength(STATE_LENGTH)
    expect(a).toMatch(/^[A-Za-z0-9]{32}$/)
    expect(a).not.toBe(b)
  })

  it('does not use a byte that would bias the choice', () => {
    // 256 % 62 = 8, so bytes 248 to 255 are skipped; a stream of 255s then a good byte gives one character.
    const bytes = [255, 255, 255, 3]
    let at = 0
    const s = randomString(1, 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789', () => Uint8Array.from({ length: 16 }, () => bytes[Math.min(at++, 3)]))
    expect(s).toBe('D')
  })

  it('encodes base64url without padding and base64 with it', () => {
    expect(base64Url(Uint8Array.from([251, 255, 254]))).toBe('-__-')
    expect(base64Url(Uint8Array.from([1]))).toBe('AQ')
    expect(base64('a:b')).toBe('YTpi')
    expect(base64('ab')).toBe('YWI=')
    expect(base64('abcd')).toBe('YWJjZA==')
  })

  it('refuses non-ASCII credentials instead of mangling them', () => {
    expect(() => base64('id:sécret')).toThrow()
  })
})
