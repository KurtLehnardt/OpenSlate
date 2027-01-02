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

  it('names every automatic refresh (calendar subscriptions, weather, household sharing) in the short version and the network list', () => {
    expect(policy).toMatch(/with four exceptions: a calendar you subscribe to and, if you turn on Weather, the weather forecast/)
    expect(policy).toMatch(/if you turn on Household sharing \(item 9\), the household is kept in step with your iCloud while the app is open/)
    expect(policy).not.toMatch(/with (?:one|two) exceptions?/)
    expect(policy).toMatch(
      /except three that the app also repeats by itself while it is open: a calendar you subscribed to \(item 6\), if you turned Weather on, the forecast \(item 8\), and, if you turned Household sharing on, the household \(item 9\)/
    )
  })

  it('numbers the network list 1 to 11 once each, and the checklist points at the right items', () => {
    const list = policy.slice(policy.indexOf('### What the app sends over the network'), policy.indexOf('That is the complete list.'))
    const nums = [...list.matchAll(/^(\d+)\. \*\*/gm)].map((m) => Number(m[1]))
    expect(nums).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11])
    expect(list).toMatch(/^11\. \*\*Groceries, dinner and chores with Alexa/m)
    expect(list).toMatch(/^10\. \*\*AI with your own key/m)
    expect(list).toMatch(/^9\. \*\*Household sharing/m)
    expect(list).toMatch(/^6\. \*\*Subscribe to a calendar/m)
    expect(list).toMatch(/^7\. \*\*Kroger/m)
    expect(list).toMatch(/^8\. \*\*Weather/m)
    expect(policy).toMatch(/- \[x\] Kroger[^\n]*\(item 7\)/)
    expect(policy).toMatch(/- \[x\] Weather[^\n]*\(item 8\)/)
    expect(policy).toMatch(/- \[x\] Calendar subscriptions[^\n]*item 6/)
  })

  it('says a failed try counts and when it is tried again, so "at most once an hour" is true on failures', () => {
    expect(policy).toMatch(/A try that fails counts as the hour's try/)
    expect(policy).toMatch(/unless you pull down on the forecast, tap Try again, or change the place or unit/)
    expect(read('apps/mobile/store/data-safety.md')).toMatch(/a failed try counts/)
  })

  it('says iOS may keep a temporary copy if it ignores no-store', () => {
    expect(policy).toMatch(/Cache-Control: no-store/)
    expect(policy).toMatch(/if iOS does not honour that, it may keep a temporary copy/)
    expect(read('apps/mobile/store/data-safety.md')).toMatch(/may keep a temporary copy/)
  })

  it('credits Open-Meteo under CC BY 4.0', () => {
    expect(policy).toMatch(/Weather data by Open-Meteo\.com/)
    expect(policy).toMatch(/CC BY 4\.0/)
    expect(policy).toMatch(/Weather data by Open-Meteo\.com \(CC BY 4\.0\)", say that the data was changed/)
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
