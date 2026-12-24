import { describe, expect, it } from 'vitest'
import { findIcsEvent } from './find'
import { createIcsProvider } from './provider'
import { makeSub } from './testing/fake-store'

const AT = '2026-12-01T00:00:00.000Z'
const vevent = (...lines: string[]) => ['BEGIN:VEVENT', ...lines, 'END:VEVENT'].join('\r\n')
const feedOf = (...events: string[]) => ['BEGIN:VCALENDAR', 'VERSION:2.0', ...events, 'END:VCALENDAR', ''].join('\r\n')

/** A provider over these feeds (subscription id to text), in the household zone `zone()`. */
const providerOf = (feeds: Record<string, string>, zone: () => string) =>
  createIcsProvider({
    getContext: async () => ({ householdId: 'h1', timezone: zone(), allDayZone: 'America/New_York' }),
    list: async () => Object.keys(feeds).map((id) => ({ ...makeSub({ id }), fetched_at: AT })),
    loadCache: async (id) => ({ body: feeds[id], fetched_at: AT }),
  })

const key = (sub: string, uid: string, iso: string) => `ics:${sub}:${uid}:${iso}`

describe('findIcsEvent', () => {
  // 1 PM wherever the household is: no zone and no Z.
  const floating = vevent('UID:bell', 'DTSTART:20261203T130000', 'DTEND:20261203T140000', 'SUMMARY:Bell')

  it('finds the occurrence its key names', async () => {
    const p = providerOf({ s: feedOf(floating) }, () => 'America/New_York')
    expect((await findIcsEvent(p, key('s', 'bell', '2026-12-03T18:00:00.000Z')))?.title).toBe('Bell')
  })

  it.each([
    ['America/Chicago', '2026-12-03T19:00:00.000Z'],
    ['Asia/Tokyo', '2026-12-03T04:00:00.000Z'],
  ])('finds a time without a zone after the household moved from New York to %s', async (zone, start) => {
    const p = providerOf({ s: feedOf(floating) }, () => zone)
    const found = await findIcsEvent(p, key('s', 'bell', '2026-12-03T18:00:00.000Z'))
    expect(found?.start.toISOString()).toBe(start)
  })

  it('takes the nearest occurrence of the same event, never another event or another subscription', async () => {
    const daily = vevent('UID:bell', 'DTSTART:20261201T130000', 'DTEND:20261201T140000', 'RRULE:FREQ=DAILY;COUNT=10', 'SUMMARY:Bell')
    const nearer = vevent('UID:other', 'DTSTART:20261203T180500Z', 'DTEND:20261203T190000Z', 'SUMMARY:Other')
    const p = providerOf({ s: feedOf(daily, nearer), t: feedOf(vevent('UID:bell', 'DTSTART:20261203T181000Z', 'SUMMARY:Not this')) }, () => 'America/Chicago')
    const found = await findIcsEvent(p, key('s', 'bell', '2026-12-03T18:00:00.000Z'))
    expect(found).toMatchObject({ title: 'Bell', sourceId: 's', start: new Date('2026-12-03T19:00:00.000Z') })
  })

  it('says a cancelled day of a daily series is gone, and does not show the day beside it', async () => {
    const daily = vevent('UID:bell', 'DTSTART:20261201T180000Z', 'DTEND:20261201T190000Z', 'RRULE:FREQ=DAILY;COUNT=10', 'EXDATE:20261203T180000Z', 'SUMMARY:Bell')
    const p = providerOf({ s: feedOf(daily) }, () => 'America/New_York')
    expect(await findIcsEvent(p, key('s', 'bell', '2026-12-03T18:00:00.000Z'))).toBeNull()
  })

  it('is null for another kind of key and for a subscription that is gone', async () => {
    const p = providerOf({ s: feedOf(floating) }, () => 'America/New_York')
    expect(await findIcsEvent(p, 'device:cal:bell:2026-12-03T18:00:00.000Z')).toBeNull()
    expect(await findIcsEvent(p, key('gone', 'bell', '2026-12-03T18:00:00.000Z'))).toBeNull()
  })
})
