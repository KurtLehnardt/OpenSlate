/**
 * The privacy documents cover the screensaver's albums from the Photos library
 * (docs/specs/photos-library-albums.md): read on the device only, nothing sent,
 * only the references kept, and "Data Not Collected" unchanged. That the
 * screensaver settings are not in backups is checked in lib/screensaver/persist.test.ts.
 */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

const repo = join(import.meta.dirname, '../../../..')
const read = (p: string) => readFileSync(join(repo, p), 'utf8')

describe('privacy documents: albums from Photos on the screensaver', () => {
  const policy = read('PRIVACY.md')
  const safety = read('apps/mobile/store/data-safety.md')
  const label = read('apps/mobile/store/app-privacy.md')

  it('keeps the docs copy identical to PRIVACY.md', () => {
    expect(read('docs/privacy-policy.md')).toBe(policy)
  })

  it('PRIVACY.md: the permission, when it is asked for, read on the device only, nothing sent, only the list kept', () => {
    expect(policy).toMatch(/\| Photo library \(all photos, or only those you select\) \|/)
    expect(policy).toMatch(/Only when you tap "Add albums…" in Settings, Screensaver/)
    expect(policy).toMatch(/\*\*on this device only\*\*/)
    expect(policy).toMatch(/sends nothing from them anywhere/)
    expect(policy).toMatch(/never changes, adds to or deletes anything in your photo library/)
    expect(policy).toMatch(/Albums from Photos on the screensaver \(this device only\):\*\* the list of albums/)
    expect(policy).toMatch(/not in backups and not synced/)
  })

  it('data-safety.md and app-privacy.md: the same facts, and the label stays Data Not Collected', () => {
    expect(safety).toMatch(/\*\*Albums from Photos on the screensaver \(iOS only\):\*\*/)
    expect(safety).toMatch(/Nothing from the library is copied into the app's storage, put in a backup, synced or sent anywhere/)
    expect(safety).toMatch(/Albums from Photos on the screensaver\.\*\* No network request by the app[^\n]*The answer stays "Data Not Collected"/)
    expect(label).toMatch(/Photos and videos of the albums chosen for the screensaver[^\n]*Never transmitted by the app/)
    expect(label).toMatch(/\*\*Data Not Collected\*\*/)
  })
})
