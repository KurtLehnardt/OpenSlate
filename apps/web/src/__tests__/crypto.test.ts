import { describe, it, expect, vi, beforeEach } from 'vitest'

// Set a valid 32-byte (64 hex char) encryption key before importing
const TEST_KEY = 'a'.repeat(64)

beforeEach(() => {
  vi.stubEnv('ENCRYPTION_KEY', TEST_KEY)
})

describe('crypto encrypt/decrypt', () => {
  it('roundtrip: decrypt(encrypt(text)) returns original text', async () => {
    const { encrypt, decrypt } = await import('@/lib/crypto')
    const plaintext = 'Hello, world!'
    const encrypted = encrypt(plaintext)
    const decrypted = decrypt(encrypted)
    expect(decrypted).toBe(plaintext)
  })

  it('encrypted output has iv:authTag:ciphertext format', async () => {
    const { encrypt } = await import('@/lib/crypto')
    const encrypted = encrypt('test')
    const parts = encrypted.split(':')
    expect(parts).toHaveLength(3)
    // IV should be 12 bytes = 24 hex chars
    expect(parts[0]).toHaveLength(24)
    // Auth tag should be 16 bytes = 32 hex chars
    expect(parts[1]).toHaveLength(32)
    // Ciphertext is non-empty
    expect(parts[2].length).toBeGreaterThan(0)
  })

  it('different inputs produce different ciphertexts', async () => {
    const { encrypt } = await import('@/lib/crypto')
    const enc1 = encrypt('message one')
    const enc2 = encrypt('message two')
    expect(enc1).not.toBe(enc2)
  })

  it('same input produces different ciphertexts (random IV)', async () => {
    const { encrypt } = await import('@/lib/crypto')
    const enc1 = encrypt('same message')
    const enc2 = encrypt('same message')
    expect(enc1).not.toBe(enc2)
  })

  it('handles empty string', async () => {
    const { encrypt, decrypt } = await import('@/lib/crypto')
    const encrypted = encrypt('')
    const decrypted = decrypt(encrypted)
    expect(decrypted).toBe('')
  })

  it('handles special characters and unicode', async () => {
    const { encrypt, decrypt } = await import('@/lib/crypto')
    const special = 'Hello! @#$%^&*() emoji: \u{1F600} accents: \u00E9\u00E0\u00FC'
    const encrypted = encrypt(special)
    const decrypted = decrypt(encrypted)
    expect(decrypted).toBe(special)
  })

  it('decrypt throws on malformed input (wrong format)', async () => {
    const { decrypt } = await import('@/lib/crypto')
    expect(() => decrypt('not:valid')).toThrow('Invalid encrypted string format')
  })

  it('decrypt throws on tampered ciphertext', async () => {
    const { encrypt, decrypt } = await import('@/lib/crypto')
    const encrypted = encrypt('secret')
    const parts = encrypted.split(':')
    // Tamper with ciphertext
    parts[2] = 'ff'.repeat(parts[2].length / 2)
    expect(() => decrypt(parts.join(':'))).toThrow()
  })

  it('throws when ENCRYPTION_KEY is not set', async () => {
    vi.stubEnv('ENCRYPTION_KEY', '')
    // Need fresh import to pick up changed env
    vi.resetModules()
    const { encrypt } = await import('@/lib/crypto')
    expect(() => encrypt('test')).toThrow('ENCRYPTION_KEY')
  })

  it('throws when ENCRYPTION_KEY has wrong length', async () => {
    vi.stubEnv('ENCRYPTION_KEY', 'tooshort')
    vi.resetModules()
    const { encrypt } = await import('@/lib/crypto')
    expect(() => encrypt('test')).toThrow('64-character hex string')
  })
})
