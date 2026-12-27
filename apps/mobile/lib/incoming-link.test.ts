import { describe, expect, it } from 'vitest'
// The function expo-router reads every incoming link with: what it throws on is what must not reach it.
import { extractExpoPathFromURL } from 'expo-router/build/fork/extractPathFromURL'
import { redirectSystemPath } from '../app/+native-intent'
import { routerCanRead } from './incoming-link'

const routerThrows = (url: string) => {
  try {
    extractExpoPathFromURL([], url)
    return false
  } catch {
    return true
  }
}

const READABLE = [
  'skylite://',
  'skylite:///',
  'skylite://calendar',
  'skylite://calendar?day=2027-05-13',
  'skylite:///(tabs)/calendar?day=2027%2D05%2D13',
  'skylite://calendar?day=',
  'skylite://calendar?day',
  'skylite://calendar?day=nonsense',
  'skylite://join/abc123?code=a%2Bb&name=%E2%9C%93+x',
  'skylite://tasks?q=%2525',
  // An escape in the path or in a parameter's name, a web link and a bare path are not decoded that way.
  'skylite://list/%25',
  'skylite://tasks?%25=1',
  'https://example.test/join/token?x=%25',
  '/calendar?day=%25',
  'com.googleusercontent.apps.example:/oauth2redirect?code=4%2F0Ab',
  'not a link %',
  '',
]

const UNREADABLE = [
  'skylite://calendar?day=%25',
  'skylite://calendar?day=%',
  'skylite://calendar?day=%E0%A4%A',
  'skylite://calendar?day=2027-05-13&x=%25',
  'skylite://tasks?segment=100%25',
  'skylite:///calendar?day=%25zz',
]

describe('routerCanRead', () => {
  it.each(READABLE)('reads %s', (url) => {
    expect([routerCanRead(url), routerThrows(url)]).toEqual([true, false])
  })

  it.each(UNREADABLE)('cannot read %s', (url) => {
    expect([routerCanRead(url), routerThrows(url)]).toEqual([false, true])
  })

  it('agrees with the router on any mix of escapes and separators', () => {
    const parts = ['%', '2', '5', 'E', '0', 'A', '4', '=', '&', '?', '#', '+', 'a', '/']
    let seed = 1
    const next = (n: number) => {
      seed = (seed * 48271) % 2147483647
      return seed % n
    }
    let unreadable = 0
    for (let i = 0; i < 5000; i++) {
      const url = 'skylite://calendar?day=' + Array.from({ length: 1 + next(12) }, () => parts[next(parts.length)]).join('')
      const throws = routerThrows(url)
      if (throws) unreadable++
      expect([url, routerCanRead(url)]).toEqual([url, !throws])
    }
    expect(unreadable).toBeGreaterThan(500)
  })
})

describe('redirectSystemPath', () => {
  it.each(READABLE)('passes %s through as it is', (path) => {
    expect(redirectSystemPath({ path, initial: true })).toBe(path)
    expect(redirectSystemPath({ path, initial: false })).toBe(path)
  })

  it.each(UNREADABLE)('%s: a start through it is the normal start, and the running app ignores it', (path) => {
    expect(redirectSystemPath({ path, initial: true })).toBe('/')
    expect(redirectSystemPath({ path, initial: false })).toBe('')
  })
})
