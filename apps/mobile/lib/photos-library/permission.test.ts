/**
 * Photos library access states (docs/specs/photos-library-albums.md): never
 * asked, full, Selected Photos (limited) and denied or restricted, read from what
 * expo-media-library reports, and what the picker says in each.
 */
import { describe, expect, it } from 'vitest'
import { accessOf, canRead, describeLibraryAccess, getLibraryAccess, requestLibraryAccess, type LibraryAccess } from './permission'
import { DENIED, FULL, LIMITED, UNDETERMINED, fakeLibrary } from './testing/fake-port'
import type { LibraryPort } from './native'

describe('accessOf', () => {
  it('reads the four states from a permission response', () => {
    expect(accessOf(FULL)).toBe('full')
    expect(accessOf(LIMITED)).toBe('limited')
    expect(accessOf(UNDETERMINED)).toBe('undetermined')
    expect(accessOf(DENIED)).toBe('denied')
  })

  it('restricted (Screen Time) and anything unknown read as denied', () => {
    expect(accessOf({ status: 'denied', granted: false, canAskAgain: false })).toBe('denied')
    expect(accessOf({})).toBe('denied')
    expect(accessOf(null)).toBe('denied')
    expect(accessOf(undefined)).toBe('denied')
  })

  it('granted without a privileges field is full access (Android, older iOS)', () => {
    expect(accessOf({ status: 'granted', granted: true })).toBe('full')
  })

  it('only full and limited access may read', () => {
    const all: LibraryAccess[] = ['undetermined', 'full', 'limited', 'denied']
    expect(all.filter(canRead)).toEqual(['full', 'limited'])
  })
})

describe('getLibraryAccess and requestLibraryAccess', () => {
  it('reading the state never shows a prompt', async () => {
    const lib = fakeLibrary({ permission: UNDETERMINED })
    expect(await getLibraryAccess(lib.port)).toBe('undetermined')
    expect(lib.count('requestPermissions')).toBe(0)
  })

  it('requesting returns the answer to the prompt', async () => {
    const lib = fakeLibrary({ permission: UNDETERMINED })
    lib.onRequest = LIMITED
    expect(await requestLibraryAccess(lib.port)).toBe('limited')
    expect(lib.count('requestPermissions')).toBe(1)
  })

  it('a failing system call reads as denied, never as an error', async () => {
    const broken = {
      getPermissions: () => Promise.reject(new Error('no module')),
      requestPermissions: () => {
        throw new Error('sync throw')
      },
    } as unknown as LibraryPort
    expect(await getLibraryAccess(broken)).toBe('denied')
    expect(await requestLibraryAccess(broken)).toBe('denied')
  })
})

describe('describeLibraryAccess', () => {
  // That the albums are read on the device only is in PRIVACY.md (privacy-docs.test.ts), not here (#545).
  it('says what the access is for, and that iOS asks, before it asks', () => {
    const c = describeLibraryAccess('undetermined')
    expect(c.body).toContain('albums you choose from the Photos app on its screensaver')
    expect(c.body).toContain('iOS asks you first')
  })

  it('Selected Photos access names Manage selection and Full Access', () => {
    const c = describeLibraryAccess('limited')
    expect(c.title).toContain('Selected Photos')
    expect(c.body).toContain('Manage selection')
    expect(c.body).toContain('Full Access')
  })

  it('denied says how to turn it on in Settings, and that the screensaver still works', () => {
    const c = describeLibraryAccess('denied')
    expect(c.body).toContain('open Settings')
    expect(c.body).toContain('Screen Time')
    expect(c.body).toContain('works as usual')
  })

  it('every state has a title and a body', () => {
    for (const a of ['undetermined', 'full', 'limited', 'denied'] as const) {
      const c = describeLibraryAccess(a)
      expect(c.title.length).toBeGreaterThan(0)
      expect(c.body.length).toBeGreaterThan(0)
    }
  })
})
