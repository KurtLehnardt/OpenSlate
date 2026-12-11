import { describe, expect, it } from 'vitest'
import {
  MAX_SOURCE_URL_CHARS,
  SOURCE_URL_INVALID_MESSAGE,
  SOURCE_URL_TOO_LONG_MESSAGE,
  checkSourceUrl,
  isStorableSourceUrl,
  isValidSourceUrl,
  sourceUrlHost,
} from './recipe-source-url'

const at = (n: number) => `https://example.com/${'a'.repeat(n - 'https://example.com/'.length)}`

describe('isValidSourceUrl', () => {
  it.each([
    'https://example.com',
    'http://example.com/',
    'HTTPS://Example.COM/Recipe?x=1&y=2#steps',
    'https://www.example.co.uk:8443/a/b',
    'https://xn--bcher-kva.example/r',
    'https://example.com/caf%C3%A9',
    'https://例え.jp/レシピ',
    at(MAX_SOURCE_URL_CHARS),
  ])('accepts %s', (u) => {
    expect(isValidSourceUrl(u)).toBe(true)
  })

  it.each([
    ['empty', ''],
    ['no scheme', 'example.com/r'],
    ['ftp', 'ftp://example.com/r'],
    ['javascript', 'javascript:alert(1)'],
    ['data', 'data:text/html,<b>x</b>'],
    ['file', 'file:///etc/passwd'],
    ['scheme only', 'https://'],
    ['no host', 'https:///path'],
    ['credentials', 'https://user:pw@example.com/'],
    ['user only', 'https://user@example.com/'],
    ['backslash host', 'https://example.com\\evil.com/'],
    ['space', 'https://example.com/a b'],
    ['leading space', ' https://example.com'],
    ['newline', 'https://example.com/\nx'],
    ['tab', 'https://example.com/\tx'],
    ['NUL', 'https://example.com/\u0000x'],
    ['DEL', 'https://example.com/\u007f'],
    ['C1 control', 'https://example.com/\u0085'],
    ['line separator', 'https://example.com/\u2028'],
    ['too long', at(MAX_SOURCE_URL_CHARS + 1)],
  ])('refuses %s', (_label, u) => {
    expect(isValidSourceUrl(u)).toBe(false)
  })

  it('refuses values that are not text', () => {
    for (const v of [null, undefined, 1, {}, ['https://example.com']]) expect(isValidSourceUrl(v)).toBe(false)
  })
})

describe('checkSourceUrl', () => {
  it('blank and missing mean no link', () => {
    for (const v of [null, undefined, '', '   ', '\n']) expect(checkSourceUrl(v)).toEqual({ ok: true, value: null })
  })

  it('trims surrounding whitespace and keeps the rest exactly', () => {
    expect(checkSourceUrl('  https://Example.com/R?x=1 \n')).toEqual({ ok: true, value: 'https://Example.com/R?x=1' })
  })

  it('explains a refusal', () => {
    expect(checkSourceUrl('example.com')).toEqual({ ok: false, message: SOURCE_URL_INVALID_MESSAGE })
    expect(checkSourceUrl('https://example.com/\u0000')).toEqual({ ok: false, message: SOURCE_URL_INVALID_MESSAGE })
    expect(checkSourceUrl(at(MAX_SOURCE_URL_CHARS + 1))).toEqual({ ok: false, message: SOURCE_URL_TOO_LONG_MESSAGE })
  })
})

describe('isStorableSourceUrl (the schema rule, used by backups)', () => {
  it('accepts what the CHECK accepts, NUL aside', () => {
    expect(isStorableSourceUrl('HTTP://a b')).toBe(true)
    expect(isStorableSourceUrl(at(MAX_SOURCE_URL_CHARS))).toBe(true)
    expect(isStorableSourceUrl('https://a\u0000')).toBe(false)
    expect(isStorableSourceUrl('ftp://a')).toBe(false)
    expect(isStorableSourceUrl('')).toBe(false)
    expect(isStorableSourceUrl(at(MAX_SOURCE_URL_CHARS + 1))).toBe(false)
  })
})

describe('sourceUrlHost', () => {
  it('shows the host in lower case', () => {
    expect(sourceUrlHost('https://WWW.Example.com:8080/a?b#c')).toBe('www.example.com:8080')
    expect(sourceUrlHost('not a link')).toBe('not a link')
  })
})
