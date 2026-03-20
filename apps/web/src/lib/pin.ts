/**
 * PIN hashing utilities for parental lock.
 * Uses Web Crypto API PBKDF2 with SHA-512 for secure PIN hashing.
 * Works in both browser and Node.js (Edge runtime) environments.
 */

function bufToHex(buf: ArrayBuffer): string {
  return Array.from(new Uint8Array(buf))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('')
}

function hexToBuf(hex: string): Uint8Array {
  const bytes = new Uint8Array(hex.length / 2)
  for (let i = 0; i < hex.length; i += 2) {
    bytes[i / 2] = parseInt(hex.slice(i, i + 2), 16)
  }
  return bytes
}

function generateSalt(): string {
  const salt = new Uint8Array(16)
  crypto.getRandomValues(salt)
  return bufToHex(salt.buffer)
}

async function deriveKey(pin: string, saltHex: string): Promise<string> {
  const encoder = new TextEncoder()
  const keyMaterial = await crypto.subtle.importKey(
    'raw',
    encoder.encode(pin),
    'PBKDF2',
    false,
    ['deriveBits']
  )

  const saltBuf = hexToBuf(saltHex)

  const derived = await crypto.subtle.deriveBits(
    {
      name: 'PBKDF2',
      salt: saltBuf.buffer as ArrayBuffer,
      iterations: 100000,
      hash: 'SHA-512',
    },
    keyMaterial,
    512 // 64 bytes
  )

  return bufToHex(derived)
}

export async function hashPin(pin: string): Promise<{ hash: string; salt: string }> {
  const salt = generateSalt()
  const hash = await deriveKey(pin, salt)
  return { hash, salt }
}

export async function verifyPin(pin: string, hash: string, salt: string): Promise<boolean> {
  const computed = await deriveKey(pin, salt)
  // Constant-time comparison via subtle crypto
  if (computed.length !== hash.length) return false
  let result = 0
  for (let i = 0; i < computed.length; i++) {
    result |= computed.charCodeAt(i) ^ hash.charCodeAt(i)
  }
  return result === 0
}
