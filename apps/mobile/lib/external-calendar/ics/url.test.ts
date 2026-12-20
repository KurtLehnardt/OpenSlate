import { describe, expect, it } from 'vitest'
import { HTTP_REFUSED_MESSAGE, feedHost, isDuplicateFeed, maskFeedUrl, normalizeFeedUrl } from './url'

const SECRET = 'https://calendar.google.com/calendar/ical/family%40example.invalid/private-SECRETTOKEN123/basic.ics'

describe('R1.1 webcal addresses become https', () => {
  it.each([
    ['webcal://example.com/cal.ics', 'https://example.com/cal.ics'],
    ['WEBCAL://example.com/cal.ics', 'https://example.com/cal.ics'],
    ['webcals://example.com/a/b.ics?x=1', 'https://example.com/a/b.ics?x=1'],
  ])('%s', (input, expected) => {
    const r = normalizeFeedUrl(input)
    expect(r).toMatchObject({ ok: true, url: expected, host: 'example.com' })
  })

  it('keeps an https address as it is, apart from the host case', () => {
    const r = normalizeFeedUrl('https://Example.COM/Cal/Private-AbC.ics')
    expect(r).toMatchObject({ ok: true, host: 'example.com' })
    expect((r as { url: string }).url).toContain('/Cal/Private-AbC.ics')
  })

  it('trims spaces and strips angle brackets and quotes pasted around an address', () => {
    for (const input of ['  https://example.com/c.ics \n', '<https://example.com/c.ics>', '"https://example.com/c.ics"']) {
      expect(normalizeFeedUrl(input)).toMatchObject({ ok: true, url: 'https://example.com/c.ics' })
    }
  })
})

describe('R1.2 http is rejected with a clear message', () => {
  it.each(['http://example.com/cal.ics', 'HTTP://example.com/cal.ics'])('%s', (input) => {
    expect(normalizeFeedUrl(input)).toEqual({ ok: false, message: HTTP_REFUSED_MESSAGE })
  })

  it('the message says what to do', () => {
    expect(HTTP_REFUSED_MESSAGE).toBe('Plain http:// addresses are not allowed. Use the https:// address of the calendar.')
  })
})

describe('R1.3 invalid addresses are rejected before any request', () => {
  it.each([
    ['empty', ''],
    ['spaces only', '   '],
    ['no scheme', 'example.com/cal.ics'],
    ['plain words', 'my school calendar'],
    ['credentials', 'https://user:pass@example.com/c.ics'],
    ['ip address', 'https://192.168.1.20/c.ics'],
    ['ip address in hex', 'https://0x7f000001/c.ics'],
    ['localhost', 'https://localhost/c.ics'],
    ['internal name', 'https://printer.local/c.ics'],
    ['other port', 'https://example.com:8443/c.ics'],
    ['file scheme', 'file:///etc/passwd'],
    ['ftp scheme', 'ftp://example.com/c.ics'],
    ['javascript scheme', 'javascript:alert(1)'],
    ['no host', 'https:///c.ics'],
    ['too long', `https://example.com/${'a'.repeat(2100)}`],
    ['control character', 'https://example.com/c\u0000.ics'],
  ])('%s', (_label, input) => {
    const r = normalizeFeedUrl(input)
    expect(r.ok).toBe(false)
    expect((r as { message: string }).message.length).toBeGreaterThan(10)
  })

  it('error messages never echo the address', () => {
    const r = normalizeFeedUrl('https://user:SECRETPW@example.com/private-SECRETTOKEN123/c.ics')
    expect(JSON.stringify(r)).not.toContain('SECRETPW')
    expect(JSON.stringify(r)).not.toContain('SECRETTOKEN123')
  })
})

describe('R1.8 duplicates are compared after normalisation', () => {
  it('finds the same calendar written another way', () => {
    const existing = ['https://example.com/cal.ics']
    expect(isDuplicateFeed(existing, 'webcal://EXAMPLE.com/cal.ics')).toBe(true)
    expect(isDuplicateFeed(existing, 'https://example.com/other.ics')).toBe(false)
    expect(isDuplicateFeed([], 'https://example.com/cal.ics')).toBe(false)
  })
})

describe('R7.4 / R8 the address is masked and only the host is shown', () => {
  it('feedHost returns the host and nothing else', () => {
    expect(feedHost(SECRET)).toBe('calendar.google.com')
    expect(feedHost('not a url')).toBe('')
  })

  it('maskFeedUrl keeps the scheme and host only', () => {
    const masked = maskFeedUrl(SECRET)
    expect(masked.startsWith('https://calendar.google.com/')).toBe(true)
    expect(masked).not.toContain('SECRETTOKEN123')
    expect(masked).not.toContain('family')
    expect(masked).not.toContain('basic.ics')
  })

  it('a malformed value masks to a fixed placeholder, never to itself', () => {
    expect(maskFeedUrl('SECRETTOKEN123')).not.toContain('SECRETTOKEN123')
  })
})
