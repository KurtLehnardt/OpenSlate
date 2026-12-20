import { describe, expect, it } from 'vitest'
import { KROGER_REDIRECT_URI, validateCredentials, validateZip } from './settings-state'

describe('credentials form', () => {
  it('trims the pasted values', () => {
    expect(validateCredentials('  my-id ', ' my-secret\n')).toEqual({ ok: true, value: { clientId: 'my-id', clientSecret: 'my-secret' } })
  })
  it('asks for both fields', () => {
    expect(validateCredentials('', 'x')).toMatchObject({ ok: false })
    expect(validateCredentials('x', ' ')).toMatchObject({ ok: false })
  })
  it('refuses spaces inside, non-ASCII text and a colon in the id', () => {
    expect(validateCredentials('my id', 'x')).toMatchObject({ ok: false })
    expect(validateCredentials('id', 'sécret')).toMatchObject({ ok: false })
    expect(validateCredentials('a:b', 'x')).toMatchObject({ ok: false })
  })
  it('refuses absurdly long values', () => {
    expect(validateCredentials('a'.repeat(201), 'x')).toMatchObject({ ok: false })
  })
})

describe('ZIP', () => {
  it('accepts 5 digits and ZIP+4, and refuses everything else', () => {
    expect(validateZip(' 45039 ')).toEqual({ ok: true, value: '45039' })
    expect(validateZip('45039-1234')).toEqual({ ok: true, value: '45039' })
    for (const bad of ['4503', '450390', 'abcde', '45039&x=1', '']) expect(validateZip(bad).ok).toBe(false)
  })
})

describe('redirect', () => {
  it('is the custom scheme the app owns', () => {
    expect(KROGER_REDIRECT_URI).toBe('skylite://kroger/callback')
  })
})
