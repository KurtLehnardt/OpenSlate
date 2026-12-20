import { describe, expect, it } from 'vitest'
import { KROGER_REDIRECT_URI, connectedLabel, connectionLayout, validateCredentials, validateZip } from './settings-state'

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

describe('M2: which connection modes the Grocery store screen offers', () => {
  it('offers only your own developer app when this build has no token server', () => {
    expect(connectionLayout({ projectConfigured: false, hasOwnCredentials: false })).toEqual({ signInWithKroger: false, advancedOpen: true })
    expect(connectionLayout({ projectConfigured: false, hasOwnCredentials: true })).toEqual({ signInWithKroger: false, advancedOpen: true })
  })
  it('leads with Sign in with Kroger and folds the developer app form away when the token server is configured', () => {
    expect(connectionLayout({ projectConfigured: true, hasOwnCredentials: false })).toEqual({ signInWithKroger: true, advancedOpen: false })
  })
  it('opens the advanced section when the user already saved their own credentials', () => {
    expect(connectionLayout({ projectConfigured: true, hasOwnCredentials: true })).toEqual({ signInWithKroger: true, advancedOpen: true })
  })
  it('names the connected mode', () => {
    expect(connectedLabel('project')).toBe('Connected with your Kroger account.')
    expect(connectedLabel('byo')).toBe('Connected with your own Kroger developer app.')
    expect(connectedLabel(null)).toBe('Not connected.')
  })
})
