import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

const MOBILE = join(import.meta.dirname, '..', '..')
const REPO = join(MOBILE, '..', '..')
const read = (path: string) => readFileSync(path, 'utf8')

const PROMISE = /calendar data is read and written on this device only/i

describe('privacy copy says calendar data stays on the device (R9.2)', () => {
  const files: Record<string, string> = {
    'PRIVACY.md': join(REPO, 'PRIVACY.md'),
    'store/data-safety.md': join(MOBILE, 'store', 'data-safety.md'),
    'store/app-store-listing.md': join(MOBILE, 'store', 'app-store-listing.md'),
    'store/play-store-listing.md': join(MOBILE, 'store', 'play-store-listing.md'),
  }

  for (const [name, path] of Object.entries(files)) {
    it(`${name} makes the promise`, () => {
      expect(read(path)).toMatch(PROMISE)
    })
  }

  it('no longer says the app has no device calendar access', () => {
    expect(read(files['PRIVACY.md'])).not.toMatch(/contacts, device calendar/i)
    expect(read(files['store/data-safety.md'])).not.toMatch(/contacts, device calendar/i)
    expect(read(files['store/data-safety.md'])).not.toMatch(/Not in this version, so not declared here: [^.]*calendar sync/i)
  })

  it('asks the user before reading, in the privacy policy', () => {
    expect(read(files['PRIVACY.md'])).toMatch(/only after you (allow|give)/i)
  })
})

describe('F10 the copy mentions the automatic calendar refresh', () => {
  const docs = ['PRIVACY.md', 'docs/privacy-policy.md', 'apps/mobile/store/data-safety.md']
  const root = join(import.meta.dirname, '../../../..')
  for (const name of docs) {
    it(`${name} says a subscribed calendar refreshes by itself while the app is open, and does not say only on request`, () => {
      const text = readFileSync(join(root, name), 'utf8')
      expect(text).toMatch(/refreshed automatically while the app is open/)
      expect(text).not.toMatch(/only network requests are started by the user/i)
      expect(text).not.toMatch(/All are started by you\./)
    })
  }
})
