import { describe, expect, it } from 'vitest'
import { checkWebUrl, isPinterestHost, normalizeWebUrlInput, PINTEREST_MESSAGE } from './url-policy'
import { buildUserAgent } from './user-agent'

const okUrl = (u: string) => {
  const r = checkWebUrl(u)
  if (!r.ok) throw new Error(`${u}: ${r.message}`)
  return r
}

describe('web address policy', () => {
  it('accepts ordinary https recipe links and removes the fragment', () => {
    expect(okUrl('https://www.example.com/recipes/banana-bread/').url).toBe('https://www.example.com/recipes/banana-bread/')
    expect(okUrl('HTTPS://Cooking.Example.COM/a?b=1#comments').url).toBe('https://cooking.example.com/a?b=1')
    expect(okUrl('https://example.com:443/x').url).toBe('https://example.com/x')
    expect(okUrl('https://example.com').url).toBe('https://example.com')
    expect(okUrl('https://münchen-kochen.de/rezept').host).toBe('münchen-kochen.de')
  })

  it.each([
    'http://example.com/a',
    'file:///etc/passwd',
    'data:text/html,<b>x</b>',
    'javascript:alert(1)',
    'ftp://example.com/a',
    'about:blank',
    'https:example.com',
    'https:///a',
    'https://',
    'https://user:pass@example.com/',
    'https://example.com@evil.test/',
    'https://example.com:8443/',
    'https://example.com:80/',
    'https://localhost/x',
    'https://LOCALHOST./x',
    'https://printer.local/x',
    'https://app.localhost/x',
    'https://git.internal/x',
    'https://nas.lan/x',
    'https://router.home.arpa/x',
    'https://intranet/x',
    'https://127.0.0.1/x',
    'https://10.0.0.5/x',
    'https://192.168.1.1/x',
    'https://172.16.0.1/x',
    'https://169.254.169.254/latest/meta-data',
    'https://8.8.8.8/x',
    'https://2130706433/x',
    'https://0x7f000001/x',
    'https://0177.0.0.1/x',
    'https://127.1/x',
    'https://[::1]/x',
    'https://[fe80::1]/x',
    'https://[::ffff:127.0.0.1]/x',
    'https://exa mple.com/',
    'https://example.com/a b',
    'https://example.com/\u0000',
    'https://exa%6Dple.com/',
    'https://example.com\\@evil.test/',
    'https://..example.com/',
    'https://.example.com/',
    '',
    '   ',
    'not a url',
  ])('rejects %j', (u) => {
    const r = checkWebUrl(u)
    expect(r.ok).toBe(false)
    if (!r.ok) {
      expect(r.reason).toBe('bad_url')
      expect(r.message.length).toBeGreaterThan(5)
    }
  })

  it('rejects an address over 2048 characters and non-strings', () => {
    expect(checkWebUrl(`https://example.com/${'a'.repeat(2100)}`).ok).toBe(false)
    expect(checkWebUrl(undefined as unknown as string).ok).toBe(false)
  })

  it('gives Pinterest links a friendly message', () => {
    for (const u of ['https://www.pinterest.com/pin/123/', 'https://pinterest.co.uk/pin/1', 'https://pin.it/abc123', 'https://uk.pinterest.com/x', 'https://www.pinterest.com.au/pin/1']) {
      const r = checkWebUrl(u)
      expect(r).toEqual({ ok: false, reason: 'pinterest', message: PINTEREST_MESSAGE })
    }
    expect(PINTEREST_MESSAGE).toMatch(/Pinterest support is coming/)
    expect(PINTEREST_MESSAGE).toMatch(/original recipe link/)
    expect(isPinterestHost('notpinterest.com')).toBe(false)
    expect(isPinterestHost('example.com')).toBe(false)
  })

  it('adds https to an address typed without a scheme, and leaves other schemes for the check', () => {
    expect(normalizeWebUrlInput('  example.com/pie ')).toBe('https://example.com/pie')
    expect(normalizeWebUrlInput('example.com:443/pie')).toBe('https://example.com:443/pie')
    expect(normalizeWebUrlInput('//example.com/pie')).toBe('https://example.com/pie')
    expect(normalizeWebUrlInput('http://example.com')).toBe('http://example.com')
    expect(normalizeWebUrlInput('file:///x')).toBe('file:///x')
    expect(normalizeWebUrlInput('')).toBe('')
    expect(checkWebUrl(normalizeWebUrlInput('http://example.com')).ok).toBe(false)
  })

  it('builds the user agent', () => {
    expect(buildUserAgent('1.2.3')).toBe('OpenSlate/1.2.3 (recipe import; +https://github.com/KurtLehnardt/OpenSlate)')
    expect(buildUserAgent('bad version\r\nX: y')).toBe('OpenSlate/0 (recipe import; +https://github.com/KurtLehnardt/OpenSlate)')
  })
})
