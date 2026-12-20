import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

const repo = join(import.meta.dirname, '../../../../..')
const read = (p: string) => readFileSync(join(repo, p), 'utf8')

describe('privacy documents cover the Kroger Labs feature', () => {
  const policy = read('PRIVACY.md')

  it('keeps the docs copy identical to PRIVACY.md', () => {
    expect(read('docs/privacy-policy.md')).toBe(policy)
  })

  it('keeps what the Calendar sync change (#259) added, next to the Kroger text', () => {
    expect(policy).toMatch(/\*\*Calendars\.\*\* Calendar data is read and written on this device only/)
    expect(policy).toMatch(/- \[x\] Calendar sync with the iPad's own calendars/)
    expect(policy).toMatch(/- \[ \] Any new network calendar feature/)
    expect(policy).toMatch(/- \[x\] Kroger \(Labs, bring your own credentials\)/)
    expect(policy).toMatch(/\| 2026-12-12 \|[^\n]*videos/)
    // Calendar subscriptions shipped, so the "not in this version" list keeps only the sign-in to a calendar service and the grocery providers beyond Kroger.
    expect(policy).toMatch(/Sign-in to a calendar service/)
    expect(policy).toMatch(/Grocery and delivery providers other than Kroger/)
    const safety = read('apps/mobile/store/data-safety.md')
    expect(safety).toMatch(/sign-in to a calendar service/)
    expect(safety).toMatch(/grocery or delivery providers other than the Kroger Labs feature/)
  })

  it('says list item names are sent to Kroger when the user turns it on and searches', () => {
    expect(policy).toMatch(/Kroger grocery cart \(Settings, Labs, off by default\)/)
    expect(policy).toMatch(/names of the unchecked items on that list/)
  })

  it('says the credentials stay in the Keychain on the device and out of backups', () => {
    expect(policy).toMatch(/client id, client secret, sign-in access token, sign-in refresh token/)
    expect(policy).toMatch(/never put in an OpenSlate backup file/)
    expect(policy).toMatch(/not in OpenSlate backup files, but an iOS device backup[^.]*includes the app's data/)
    expect(policy).toMatch(/Erase all data/)
  })

  it('says the app saves nothing Kroger returns and never checks out', () => {
    expect(policy).toMatch(/nothing that Kroger returns is saved/i)
    expect(policy).toMatch(/never checks out/)
  })

  it('no longer claims the app writes no Keychain items beyond the PIN, and has a change history row', () => {
    expect(policy).not.toMatch(/The app writes no other Keychain items\./)
    expect(policy).toMatch(/\| 2026-12-19 \|[^\n]*Kroger/)
  })

  it('is in the data safety notes and both store listings', () => {
    const safety = read('apps/mobile/store/data-safety.md')
    expect(safety).toMatch(/Kroger grocery cart \(Labs, off by default\)/)
    expect(safety).toMatch(/iOS Keychain, this device only, never in an OpenSlate backup file/)
    for (const f of ['apps/mobile/store/app-store-listing.md', 'apps/mobile/store/play-store-listing.md']) {
      const listing = read(f)
      expect(listing, f).toMatch(/LABS \(OPTIONAL, OFF BY DEFAULT\)/)
      expect(listing, f).toMatch(/item\s+names\s+on\s+the\s+list\s+and\s+your\s+chosen\s+store\s+are\s+sent\s+from\s+your\s+device\s+to\s+Kroger/)
    }
  })

  it('M7: says what passes through the OpenSlate token server in Sign in with Kroger mode', () => {
    expect(policy).toMatch(/Sign in with Kroger/)
    expect(policy).toMatch(/OpenSlate token server/)
    expect(policy).toMatch(/one-time sign-in code, the code verifier and the refresh token/)
    expect(policy).toMatch(/keeps nothing/)
    expect(policy).toMatch(/list item names[^.]*still go straight from your device to Kroger/i)
    expect(policy).toMatch(/\| 2026-12-20 \|[^\n]*Sign in with Kroger/)
    const safety = read('apps/mobile/store/data-safety.md')
    expect(safety).toMatch(/Sign in with Kroger/)
    expect(safety).toMatch(/changes the App Store privacy answers/)
    for (const f of ['apps/mobile/store/app-store-listing.md', 'apps/mobile/store/play-store-listing.md']) {
      expect(read(f), f).toMatch(/OpenSlate\s+token\s+server/)
    }
  })
})
