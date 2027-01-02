/**
 * The calendar on a device in another time zone than the household's (#616), with an event of every source: OpenSlate's
 * own, a repeating one, the iPad's calendar, a subscription and a repeating meal. The month's pane and the day view list
 * each on the same days, which are the household's. The device is in New York, where it is Tuesday, 1 December 2026, 09:00.
 */
import { expect, it } from 'vitest'
import { DEVICE_EVENT, ID, seedEverything, withDeviceCalendar } from '../dataflow/fixture'
import { renderApp, type App } from '../harness/app'
import { MEMBER_COLORS } from '../../lib/member-colors'

const HOLIDAY = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'BEGIN:VEVENT', 'UID:holiday@example.test', 'DTSTART;VALUE=DATE:20261207', 'DTEND;VALUE=DATE:20261209', 'SUMMARY:Holiday', 'END:VEVENT', 'END:VCALENDAR', ''].join('\r\n')

const launch = (timezone: string) =>
  renderApp({
    seed: async (ctx) => {
      await seedEverything(ctx)
      const own = (title: string, start_time: string, end_time: string, all_day = false) =>
        ctx.repos.events.create({ household_id: ID.household, title, start_time, end_time, all_day, memberIds: [] })
      await own('Birthday', '2026-12-09T00:00:00', '2026-12-09T23:59:59', true)
      await own('Late film', '2026-12-02T22:30:00', '2026-12-02T23:45:00')
      await own('Early run', '2026-12-10T00:30:00', '2026-12-10T01:00:00')
      await own('Party', '2026-12-05T22:00:00', '2026-12-06T01:00:00')
      await own('Concert', '2026-12-08T22:00:00', '2026-12-09T00:00:00')
      await ctx.repos.icsSubscriptions.create(
        { id: 'ics-holidays', household_id: ID.household, url: 'https://example.test/holidays.ics', name: 'Holidays', color: MEMBER_COLORS[1], memberIds: [] },
        { body: HOLIDAY, etag: '"1"', lastModified: null, at: '2026-12-01T13:55:00.000Z' }
      )
      const { patchDeviceSettings } = await import('../../lib/external-calendar/device/settings')
      await patchDeviceSettings(ctx.driver, { selected: ['ek-work'] })
      await ctx.repos.households.update({ timezone })
    },
    natives: (w) => {
      withDeviceCalendar(w)
      // All day on 11 December, on the midnights of New York, as EventKit gives it there.
      w.calendar.events.push({ ...DEVICE_EVENT, id: 'ek-trip', title: 'Work trip', startDate: '2026-12-11T05:00:00.000Z', endDate: '2026-12-12T04:59:59.000Z', allDay: true })
    },
  })

const TITLES = ['Birthday', 'Late film', 'Early run', 'Party', 'Concert', 'Soccer', 'Piano', 'Dentist', 'Work trip', 'Book fair', 'Bake sale', 'Holiday']
const LAST = 12
const listed = () => TITLES.filter((title) => document.querySelector(`[data-app-root] [aria-label^="${title}, "]:not([aria-label*="multi-day event"])`) !== null)

/** The days from 1 to 12 December that list each title. */
async function daysOf(show: (day: number) => Promise<void>): Promise<Record<string, number[]>> {
  const found: Record<string, number[]> = Object.fromEntries(TITLES.map((t) => [t, []]))
  for (let day = 1; day <= LAST; day++) {
    await show(day)
    for (const title of listed()) found[title].push(day)
  }
  return found
}

const WRITTEN = {
  Birthday: [9], 'Late film': [2], 'Early run': [10], Party: [5, 6], Concert: [8], Soccer: [2], Piano: [1],
  // No zone of its own: 10:00 on the 3rd, wherever the household is.
  'Bake sale': [3],
  // All day: their dates, whatever the zones are.
  'Work trip': [11], Holiday: [7, 8],
}

it.each([
  // Dentist is at 18:00 UTC on the 4th, the book fair on the 3rd.
  ['Asia/Tokyo', { Dentist: [5], 'Book fair': [4] }],
  ['Pacific/Honolulu', { Dentist: [4], 'Book fair': [3] }],
  ['America/New_York', { Dentist: [4], 'Book fair': [3] }],
])('a household in %s: every source on its day, in the month’s pane and in the day view', { timeout: 60_000 }, async (timezone, instants) => {
  const app: App = await launch(timezone)
  const expected = { ...WRITTEN, ...instants }
  expect(await daysOf((day) => app.press(new RegExp(`^December ${day}, `)))).toEqual(expected)

  await app.press(/^December 1, /)
  await app.press('Day view')
  expect(await daysOf(async (day) => (day === 1 ? undefined : app.press('Next day')))).toEqual(expected)

  await app.press('Month view')
  await app.press(/^December 2, /)
  await app.press('Schedule view')
  const inSchedule: Record<string, number[]> = Object.fromEntries(TITLES.map((t) => [t, []]))
  for (const { day, label } of schedule()) {
    const title = TITLES.find((t) => label.startsWith(`${t}, `))
    if (title && day <= LAST) inSchedule[title].push(day)
  }
  expect(inSchedule).toEqual(expected)
  await app.advance(30_000)
})

/** The rows of the schedule in December, each with the day of the heading above it. */
function schedule(): { day: number; label: string; row: HTMLElement }[] {
  const rows: { day: number; label: string; row: HTMLElement }[] = []
  let day = 0
  for (const el of Array.from(document.querySelectorAll<HTMLElement>('[data-app-root] *'))) {
    const heading = el.childElementCount === 0 && /^[A-Z][a-z]+day, ([A-Z][a-z]+) (\d+)$/.exec(el.textContent ?? '')
    if (heading) day = heading[1] === 'December' ? Number(heading[2]) : 0
    const label = el.getAttribute('aria-label')
    if (day > 0 && label) rows.push({ day, label, row: el })
  }
  return rows
}

it('the schedule lists what began before its first day, and each row of a trip opens the event', { timeout: 60_000 }, async () => {
  const app = await launch('America/New_York')
  // The list begins on the 8th: the second day of the holiday, which a subscription holds.
  await app.press(/^December 9, /)
  await app.press('Schedule view')
  const named = (title: string) => schedule().filter((r) => r.label.startsWith(`${title}, `))
  expect(named('Holiday').map((r) => [r.day, r.label])).toEqual([[8, expect.stringMatching(/^Holiday, All day, day 2 of 2, /)]])

  await app.press('Month view')
  await app.press(/^December 5, /)
  await app.press('Schedule view')
  expect(named('Party').map((r) => [r.day, r.label])).toEqual([
    [5, 'Party, 10:00 PM - 1:00 AM, day 1 of 2'],
    [6, 'Party, Until 1:00 AM, day 2 of 2'],
  ])
  const opened: string[] = []
  for (const label of named('Party').map((r) => r.label)) {
    await app.press(label)
    opened.push(JSON.stringify(app.route()))
    expect(app.route().pathname).toMatch(/^\/event\//)
    await app.press('Back')
  }
  expect(opened[1]).toBe(opened[0])
  await app.advance(30_000)
})
