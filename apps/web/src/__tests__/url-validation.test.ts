import { describe, it, expect } from 'vitest'
import { validateUrl, googleMediaUrl, isAllowedGoogleMediaUrl } from '@/lib/url-validation'

describe('validateUrl', () => {
  it('accepts valid HTTPS URLs', () => {
    expect(validateUrl('https://example.com')).toEqual({ valid: true })
    expect(validateUrl('https://calendar.google.com/ical/feed.ics')).toEqual({
      valid: true,
    })
  })

  it('rejects HTTP URLs', () => {
    const result = validateUrl('http://example.com')
    expect(result.valid).toBe(false)
    expect(result.error).toContain('HTTPS')
  })

  it('rejects completely invalid URLs', () => {
    const result = validateUrl('not a url at all')
    expect(result.valid).toBe(false)
    expect(result.error).toContain('Invalid URL')
  })

  it('rejects localhost', () => {
    const result = validateUrl('https://localhost/secret')
    expect(result.valid).toBe(false)
    expect(result.error).toContain('Internal')
  })

  it('rejects 127.0.0.1', () => {
    const result = validateUrl('https://127.0.0.1/api')
    expect(result.valid).toBe(false)
    expect(result.error).toContain('Internal')
  })

  it('rejects IPv6 loopback', () => {
    const result = validateUrl('https://[::1]/api')
    expect(result.valid).toBe(false)
    expect(result.error).toContain('Internal')
  })

  it('rejects AWS metadata endpoint', () => {
    const result = validateUrl('https://169.254.169.254/latest/meta-data')
    expect(result.valid).toBe(false)
    expect(result.error).toContain('Internal')
  })

  it('rejects private 10.x.x.x addresses', () => {
    const result = validateUrl('https://10.0.0.1/internal')
    expect(result.valid).toBe(false)
    expect(result.error).toContain('Internal')
  })

  it('rejects private 192.168.x.x addresses', () => {
    const result = validateUrl('https://192.168.1.1/admin')
    expect(result.valid).toBe(false)
    expect(result.error).toContain('Internal')
  })

  it('rejects private 172.16-31.x.x addresses', () => {
    expect(validateUrl('https://172.16.0.1/api').valid).toBe(false)
    expect(validateUrl('https://172.31.255.255/api').valid).toBe(false)
  })

  it('accepts 172.32.x.x (outside private range)', () => {
    // 172.32.x.x is not in the private range
    expect(validateUrl('https://172.32.0.1/api').valid).toBe(true)
  })

  it('rejects empty string', () => {
    expect(validateUrl('').valid).toBe(false)
  })

  it('rejects FTP protocol', () => {
    expect(validateUrl('ftp://files.example.com').valid).toBe(false)
  })
})

describe('googleMediaUrl', () => {
  it.each(['lh3', 'lh4', 'lh5', 'lh6'])('keeps the host %s, the path and the query, and drops the fragment', (name) => {
    const url = `https://${name}.googleusercontent.com/drive-storage/a-b_c%2Fd=s220?x=1&y=2`
    expect(googleMediaUrl(`${url}#part`)).toBe(url)
  })

  it('keeps the host when the path starts with two slashes', () => {
    expect(new URL(googleMediaUrl('https://lh3.googleusercontent.com//example.com/a')!).hostname).toBe(
      'lh3.googleusercontent.com'
    )
  })

  it.each([
    'ppa/AF1QipN-a_b0=d',
    'ppa/AF1QipN-a_b0=w2048-h2048',
    'ppa/AF1QipN-a_b0=w400-h400-c',
    'lr/AAJ1LKd-x_Y=w1920-h1080-no?authuser=0',
    'pw/AP1GczM-x_Y~z=s220-c-k-no,rw',
    'drive-storage/AJQWtBN-x_Y=s220',
    'drive-viewer/AKGpihY-x_Y=w200-h190-p-k-nu-iv1?auditContext=thumbnail&authuser=0',
    'd/1aB-c_D=w1000',
    'u/0/d/1aB-c_D=w200-iv2',
    'a/ACg8oc-x_Y=s96-c',
    '-AbC/XyZ/AAA/b%2Bc+d/s220/photo.jpg',
  ])('keeps the Google address shape %s', (path) => {
    const url = `https://lh3.googleusercontent.com/${path}`
    expect(googleMediaUrl(url)).toBe(url)
  })

  it.each(['a;b', 'a:b', 'a@b', "a'b", 'a!b', 'a$b', 'a*b', 'a(b)', 'a|b', 'a[b]', 'a?b=https://example.com'])(
    'is null for a path with other characters: %s',
    (path) => {
      expect(googleMediaUrl(`https://lh3.googleusercontent.com/${path}`)).toBeNull()
    }
  )

  it('is null for another host', () => {
    expect(googleMediaUrl('https://example.com/a')).toBeNull()
  })
})

describe('isAllowedGoogleMediaUrl', () => {
  it.each(['lh3', 'lh4', 'lh5', 'lh6'])('accepts the Google image server %s', (name) => {
    expect(isAllowedGoogleMediaUrl(`https://${name}.googleusercontent.com/abc=w400-h400-c`)).toBe(true)
  })

  it.each([
    'https://www.googleapis.com/drive/v3/files/x',
    'https://storage.googleapis.com/bucket/x',
    'https://script.googleusercontent.com/x',
    'https://other.googleusercontent.com/x',
    'https://a.lh3.googleusercontent.com/x',
    'https://googleusercontent.com/x',
    'https://lh3.googleusercontent.com./x',
  ])('accepts exact hosts only: %s', (url) => {
    expect(isAllowedGoogleMediaUrl(url)).toBe(false)
  })

  it('accepts the default port only, and no user name or password', () => {
    expect(isAllowedGoogleMediaUrl('https://lh3.googleusercontent.com:443/x')).toBe(true)
    expect(isAllowedGoogleMediaUrl('https://lh3.googleusercontent.com:8443/x')).toBe(false)
    expect(isAllowedGoogleMediaUrl('https://user:pw@lh3.googleusercontent.com/x')).toBe(false)
  })

  it('rejects arbitrary attacker hosts (token exfiltration)', () => {
    expect(isAllowedGoogleMediaUrl('https://attacker.example/collect')).toBe(false)
  })

  it('rejects lookalike hosts', () => {
    expect(isAllowedGoogleMediaUrl('https://evilgoogleusercontent.com/x')).toBe(false)
    expect(isAllowedGoogleMediaUrl('https://googleapis.com.attacker.example/x')).toBe(false)
    expect(isAllowedGoogleMediaUrl('https://googleusercontent.com.evil.test/x')).toBe(false)
  })

  it('rejects userinfo smuggling', () => {
    expect(isAllowedGoogleMediaUrl('https://lh3.googleusercontent.com@attacker.example/x')).toBe(false)
  })

  it('rejects non-HTTPS and internal targets', () => {
    expect(isAllowedGoogleMediaUrl('http://lh3.googleusercontent.com/x')).toBe(false)
    expect(isAllowedGoogleMediaUrl('https://169.254.169.254/latest/meta-data')).toBe(false)
    expect(isAllowedGoogleMediaUrl('')).toBe(false)
  })
})
