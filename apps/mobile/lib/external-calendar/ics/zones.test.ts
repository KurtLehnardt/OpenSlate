import { describe, expect, it } from 'vitest'
import { WINDOWS_ZONES, resolveZone } from './zones'

describe('R3.2 time zone names', () => {
  it('accepts an IANA name', () => {
    expect(resolveZone('America/New_York')).toBe('America/New_York')
    expect(resolveZone('Europe/Berlin')).toBe('Europe/Berlin')
    expect(resolveZone('UTC')).toBe('UTC')
  })

  it.each([
    ['Eastern Standard Time', 'America/New_York'],
    ['eastern standard time', 'America/New_York'],
    ['Pacific Standard Time', 'America/Los_Angeles'],
    ['Central Standard Time', 'America/Chicago'],
    ['Mountain Standard Time', 'America/Denver'],
    ['W. Europe Standard Time', 'Europe/Berlin'],
    ['GMT Standard Time', 'Europe/London'],
    ['AUS Eastern Standard Time', 'Australia/Sydney'],
    ['Tokyo Standard Time', 'Asia/Tokyo'],
    ['UTC', 'UTC'],
  ])('maps the Windows name %s', (name, iana) => {
    expect(resolveZone(name)).toBe(iana)
  })

  it('every Windows name maps to a zone this engine knows', () => {
    expect(Object.keys(WINDOWS_ZONES).length).toBeGreaterThan(100)
    for (const [name, iana] of Object.entries(WINDOWS_ZONES)) {
      expect(() => new Intl.DateTimeFormat('en-US', { timeZone: iana }), name).not.toThrow()
    }
  })

  it('strips the path older generators put in front of a name', () => {
    expect(resolveZone('/freeassociation.sourceforge.net/America/New_York')).toBe('America/New_York')
    expect(resolveZone('/mozilla.org/20050126_1/Europe/Paris')).toBe('Europe/Paris')
  })

  it('reads a quoted name, and a name longer than 128 characters is never a zone', () => {
    expect(resolveZone('"America/New_York"')).toBe('America/New_York')
    expect(resolveZone(`"${'"'.repeat(300)}America/New_York`)).toBeNull()
    expect(resolveZone('a'.repeat(129))).toBeNull()
    expect(resolveZone(`/${'a/'.repeat(100)}America/New_York`)).toBeNull()
  })

  it('uses a hint from the feed (X-LIC-LOCATION) for a custom id', () => {
    const hints = new Map([['Custom Zone 7', 'Europe/Paris']])
    expect(resolveZone('Custom Zone 7', hints)).toBe('Europe/Paris')
  })

  it('ignores a hint that is not a real zone', () => {
    expect(resolveZone('Custom', new Map([['Custom', 'Not/AZone']]))).toBeNull()
  })

  it('returns null for a name it cannot place', () => {
    expect(resolveZone('Totally Custom Zone')).toBeNull()
    expect(resolveZone('')).toBeNull()
  })
})
