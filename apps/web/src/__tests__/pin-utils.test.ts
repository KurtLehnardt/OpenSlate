import { describe, it, expect } from 'vitest'
import { hashPin, verifyPin } from '@/lib/pin'

describe('hashPin', () => {
  it('returns a hash and salt', async () => {
    const { hash, salt } = await hashPin('1234')
    expect(typeof hash).toBe('string')
    expect(typeof salt).toBe('string')
    expect(hash.length).toBeGreaterThan(0)
    expect(salt.length).toBeGreaterThan(0)
  })

  it('produces hex-encoded output', async () => {
    const { hash, salt } = await hashPin('1234')
    expect(hash).toMatch(/^[0-9a-f]+$/)
    expect(salt).toMatch(/^[0-9a-f]+$/)
  })

  it('produces 128-char hash (512 bits = 64 bytes)', async () => {
    const { hash } = await hashPin('1234')
    expect(hash).toHaveLength(128)
  })

  it('produces different salts on each call', async () => {
    const result1 = await hashPin('1234')
    const result2 = await hashPin('1234')
    expect(result1.salt).not.toBe(result2.salt)
  })

  it('different PINs produce different hashes (same salt would, but salts differ too)', async () => {
    const result1 = await hashPin('1234')
    const result2 = await hashPin('5678')
    expect(result1.hash).not.toBe(result2.hash)
  })
})

describe('verifyPin', () => {
  it('returns true for the correct PIN', async () => {
    const { hash, salt } = await hashPin('9999')
    const isValid = await verifyPin('9999', hash, salt)
    expect(isValid).toBe(true)
  })

  it('returns false for a wrong PIN', async () => {
    const { hash, salt } = await hashPin('1234')
    const isValid = await verifyPin('0000', hash, salt)
    expect(isValid).toBe(false)
  })

  it('returns false for empty PIN against a real hash', async () => {
    const { hash, salt } = await hashPin('1234')
    const isValid = await verifyPin('', hash, salt)
    expect(isValid).toBe(false)
  })

  it('works with longer PINs', async () => {
    const { hash, salt } = await hashPin('123456789')
    expect(await verifyPin('123456789', hash, salt)).toBe(true)
    expect(await verifyPin('123456780', hash, salt)).toBe(false)
  })
})
