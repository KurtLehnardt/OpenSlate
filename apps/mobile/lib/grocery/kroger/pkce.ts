/**
 * PKCE (RFC 7636) and the OAuth state value for the Kroger sign-in.
 *
 * The random source is injected so tests are repeatable. The app passes
 * `globalThis.crypto.getRandomValues`, which react-native-get-random-values installs.
 */
import { sha256 } from '@noble/hashes/sha2'

export type RandomBytes = (length: number) => Uint8Array

/** The characters RFC 7636 allows in a code verifier (unreserved URL characters). */
const VERIFIER_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-._~'
const STATE_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789'

export const VERIFIER_LENGTH = 64
export const STATE_LENGTH = 32

/** The device random source, as a RandomBytes. Throws when the platform has none. */
export function deviceRandomBytes(length: number): Uint8Array {
  const c = (globalThis as { crypto?: { getRandomValues?: (a: Uint8Array) => Uint8Array } }).crypto
  if (!c || typeof c.getRandomValues !== 'function') throw new Error('No secure random source is available')
  return c.getRandomValues(new Uint8Array(length))
}

/** A random string of `length` characters from `alphabet`, without modulo bias. */
export function randomString(length: number, alphabet: string, random: RandomBytes): string {
  // Largest multiple of the alphabet size that fits in a byte; bytes above it are thrown away.
  const limit = 256 - (256 % alphabet.length)
  let out = ''
  while (out.length < length) {
    const bytes = random(Math.max(16, (length - out.length) * 2))
    for (let i = 0; i < bytes.length && out.length < length; i++) {
      if (bytes[i] < limit) out += alphabet[bytes[i] % alphabet.length]
    }
  }
  return out
}

export function makeVerifier(random: RandomBytes = deviceRandomBytes): string {
  return randomString(VERIFIER_LENGTH, VERIFIER_ALPHABET, random)
}

export function makeState(random: RandomBytes = deviceRandomBytes): string {
  return randomString(STATE_LENGTH, STATE_ALPHABET, random)
}

const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_'

/** base64url with no padding. */
export function base64Url(bytes: Uint8Array): string {
  let out = ''
  let i = 0
  for (; i + 2 < bytes.length; i += 3) {
    const n = (bytes[i] << 16) | (bytes[i + 1] << 8) | bytes[i + 2]
    out += B64[(n >> 18) & 63] + B64[(n >> 12) & 63] + B64[(n >> 6) & 63] + B64[n & 63]
  }
  if (i + 1 === bytes.length) {
    const n = bytes[i] << 16
    out += B64[(n >> 18) & 63] + B64[(n >> 12) & 63]
  } else if (i + 2 === bytes.length) {
    const n = (bytes[i] << 16) | (bytes[i + 1] << 8)
    out += B64[(n >> 18) & 63] + B64[(n >> 12) & 63] + B64[(n >> 6) & 63]
  }
  return out
}

/** The S256 code challenge: base64url(SHA-256(verifier)). */
export function challengeFor(verifier: string): string {
  const bytes = new Uint8Array(verifier.length)
  for (let i = 0; i < verifier.length; i++) bytes[i] = verifier.charCodeAt(i) & 0xff
  return base64Url(sha256(bytes))
}

/** Standard base64 with padding, for the Basic authorization header. */
export function base64(text: string): string {
  const bytes = new Uint8Array(text.length)
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i)
    // Client ids and secrets are ASCII; refuse anything else instead of mangling it.
    if (c > 0x7e || c < 0x20) throw new Error('Credentials must be plain ASCII text')
    bytes[i] = c
  }
  const std = base64Url(bytes).replace(/-/g, '+').replace(/_/g, '/')
  return std + '='.repeat((4 - (std.length % 4)) % 4)
}
