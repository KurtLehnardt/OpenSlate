import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

const repo = join(import.meta.dirname, '../../../..')
const read = (p: string) => readFileSync(join(repo, p), 'utf8')

describe('R18 privacy documents cover the weather feature', () => {
  const policy = read('PRIVACY.md')

  it('keeps the docs copy identical to PRIVACY.md', () => {
    expect(read('docs/privacy-policy.md')).toBe(policy)
  })

  it('lists weather as a network use that is off by default and sent straight from the device', () => {
    expect(policy).toMatch(/Weather \(Settings, Weather, off by default\)/)
    expect(policy).toMatch(/api\.open-meteo\.com/)
    expect(policy).toMatch(/geocoding-api\.open-meteo\.com/)
    expect(policy).toMatch(/Nothing goes through the developer or any server of ours/)
  })

  it('says what is sent: rounded coordinates or the typed town, plus the IP address, and no device location', () => {
    expect(policy).toMatch(/coordinates of the place you chose, rounded to two decimal places/)
    expect(policy).toMatch(/the town or postal code you type/)
    expect(policy).toMatch(/Open-Meteo also sees your device's IP address/)
    expect(policy).toMatch(/does not use your device's location/i)
  })

  it('says what is stored, what is in backups, and when it is refreshed', () => {
    expect(policy).toMatch(/place name, its rounded coordinates, the temperature unit/)
    expect(policy).toMatch(/last forecast[^.]*not in OpenSlate backup files/)
    expect(policy).toMatch(/at most once an hour/)
    expect(policy).toMatch(/never in the background/)
  })

  it('credits Open-Meteo under CC BY 4.0', () => {
    expect(policy).toMatch(/Weather data by Open-Meteo\.com/)
    expect(policy).toMatch(/CC BY 4\.0/)
  })

  it('has a change history row and no longer lists weather as not in this version', () => {
    expect(policy).toMatch(/\| 2026-12-20 \|[^\n]*[Ww]eather/)
    expect(policy).toMatch(/- \[x\] Weather/)
  })

  it('keeps what the Kroger change added', () => {
    expect(policy).toMatch(/Kroger grocery cart \(Settings, Labs, off by default\)/)
  })

  it('is in the data safety notes, with the label question left to the owner', () => {
    const safety = read('apps/mobile/store/data-safety.md')
    expect(safety).toMatch(/Weather \(off by default\)/)
    expect(safety).toMatch(/Open-Meteo/)
    expect(safety).toMatch(/approximate location/i)
    expect(safety).toMatch(/owner/i)
  })

  it('is in both store listings', () => {
    for (const f of ['apps/mobile/store/app-store-listing.md', 'apps/mobile/store/play-store-listing.md']) {
      const listing = read(f)
      expect(listing, f).toMatch(/WEATHER \(OPTIONAL, OFF BY DEFAULT\)/)
      expect(listing, f).toMatch(/rounded location[^.]*sent from your device to Open-Meteo/s)
      expect(listing, f).toMatch(/Weather data by Open-Meteo\.com/)
    }
  })
})
