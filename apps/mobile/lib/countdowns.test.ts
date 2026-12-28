/**
 * Countdowns (#248): which events are counted to, how many whole days are
 * left, and how that is said. The series cases go through the real database,
 * the real series edits and the real query (events.listCountdowns), so a
 * deleted day, an edited day and a split are what the app makes of them.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { countdownSlots, countdownWords, nextCountdowns, type Countdown } from './countdowns'
import { runMigrations } from './db/migrations'
import { createRepos } from './db/repos'
import type { EventView, Repos } from './db/repos/types'
import { openNodeDriver } from './db/testing/node-driver'
import { createEvent, deleteEvent, eventFieldsFromForm, loadEventDetail, updateEvent, type EditMode } from './event-series'
import { toWallClock } from './wallclock'

type EventCreate = Parameters<Repos['events']['create']>[0]
let db: ReturnType<typeof openNodeDriver>
let repos: Repos
beforeEach(async () => {
  db = openNodeDriver()
  await runMigrations(db)
  await db.exec(`
    INSERT INTO households (id, name, timezone) VALUES ('h1', 'Home', 'America/New_York');
    INSERT INTO members (id, household_id, name, color) VALUES ('ann', 'h1', 'Ann', '#f00'), ('bo', 'h1', 'Bo', '#00f');
  `)
  repos = createRepos(db)
})
afterEach(() => db.close())

/** An all-day event of `days` days from `day`, marked as a countdown. */
const allDay = (title: string, day: string, over: Partial<EventCreate> = {}, last = day) =>
  repos.events.create({ household_id: 'h1', title, start_time: `${day}T00:00:00`, end_time: `${last}T23:59:59`, all_day: true, countdown: true, ...over })
const timed = (title: string, start: string, end: string | null, over: Partial<EventCreate> = {}) =>
  repos.events.create({ household_id: 'h1', title, start_time: start, end_time: end, countdown: true, ...over })
const birthday = (day: string, over: Partial<EventCreate> = {}) => allDay('Birthday', day, { recurrence_rule: 'RRULE:FREQ=YEARLY', ...over })

type Options = Partial<Parameters<typeof nextCountdowns>[1]>
async function compute(now: string, over: Options = {}) {
  const rows = await repos.events.listCountdowns('h1', `${now.slice(0, 10)}T00:00:00`)
  return nextCountdowns(rows, { now, ...over })
}
const line = (c: Countdown) => `${c.title} ${countdownWords(c)}`
/** What the band says at `now` (a day means its morning). */
const says = async (now: string, over: Options = {}) =>
  (await compute(now.length === 10 ? `${now}T08:00:00` : now, over)).items.map(line)

describe('the words', () => {
  it('today, tomorrow, in N days, on now', () => {
    expect([0, 1, 2, 12, 365].map((days) => countdownWords({ days, onNow: false }))).toEqual(['today', 'tomorrow', 'in 2 days', 'in 12 days', 'in 365 days'])
    expect(countdownWords({ days: 0, onNow: true })).toBe('on now')
  })
})

describe('whole days left', () => {
  it.each([
    ['2026-12-14', '2026-12-26', 'in 12 days'],
    ['2026-12-31', '2027-01-01', 'tomorrow'],
    ['2026-01-31', '2026-03-01', 'in 29 days'],
    ['2028-02-28', '2028-03-01', 'in 2 days'], // a leap year
    ['2027-02-28', '2027-03-01', 'tomorrow'],
    ['2026-03-07', '2026-03-09', 'in 2 days'], // the clocks go forward on the 8th
    ['2026-10-31', '2026-11-02', 'in 2 days'], // and back on 1 November
  ])('from %s to %s is "%s", at any time of either day', async (today, day, words) => {
    await allDay('A', day)
    await timed('B', `${day}T00:00:00`, `${day}T00:30:00`)
    await timed('C', `${day}T23:30:00`, null)
    for (const time of ['00:00:00', '02:30:00', '23:59:59']) {
      expect((await says(`${today}T${time}`)).sort()).toEqual([`A ${words}`, `B ${words}`, `C ${words}`])
    }
  })

  it("are counted from the household's today, wherever the device is", async () => {
    await allDay('Trip', '2026-12-27')
    // 02:00 UTC on the 26th: still the 25th in New York, already the 26th in Berlin.
    const instant = new Date('2026-12-26T02:00:00Z')
    expect(await says(toWallClock(instant, 'America/New_York'))).toEqual(['Trip in 2 days'])
    expect(await says(toWallClock(instant, 'Europe/Berlin'))).toEqual(['Trip tomorrow'])
  })
})

describe('which ones', () => {
  it('only marked events, the nearest first, at most as many as asked for', async () => {
    await allDay('Holiday', '2026-12-25')
    await allDay('Trip', '2026-12-20')
    await allDay('Dentist', '2026-12-15', { countdown: false })
    await allDay('Party', '2026-12-31')
    await allDay('Play', '2026-12-22')
    expect(await says('2026-12-14')).toEqual(['Trip in 6 days', 'Play in 8 days', 'Holiday in 11 days'])
    expect(await says('2026-12-14', { limit: 1 })).toEqual(['Trip in 6 days'])
  })

  it('with room for one, what is on now makes way for what is still to come', async () => {
    await allDay('School holidays', '2026-12-19', {}, '2027-01-03')
    await allDay('Christmas', '2026-12-25')
    const one = { limit: 1 }
    expect(await says('2026-12-24', one)).toEqual(['Christmas tomorrow'])
    expect(await says('2026-12-25', one)).toEqual(['Christmas today'])
    expect(await says('2026-12-26', one)).toEqual(['School holidays on now'])
    expect(await says('2026-12-24')).toEqual(['Christmas tomorrow', 'School holidays on now'])
  })

  it('what is finished today comes after what is still to come and what is on now, and the end is named', async () => {
    await timed('Playdate', '2026-12-14T10:00:00', '2026-12-14T11:00:00')
    await timed('Concert', '2026-12-14T19:00:00', '2026-12-14T21:00:00')
    await allDay('Fair', '2026-12-13', {}, '2026-12-15')
    expect(await compute('2026-12-14T10:30:00', { limit: 1 })).toMatchObject({ items: [{ title: 'Playdate' }], changesAt: '2026-12-14T11:00:00' })
    expect(await compute('2026-12-14T18:00:00', { limit: 1 })).toMatchObject({ items: [{ title: 'Concert' }], changesAt: '2026-12-14T21:00:00' })
    expect(await says('2026-12-14T18:00:00')).toEqual(['Concert today', 'Fair on now', 'Playdate today'])
    expect(await says('2026-12-14T21:00:00')).toEqual(['Fair on now', 'Playdate today', 'Concert today'])
  })

  it('one without an end is finished once it has begun, an all-day one never before midnight', async () => {
    await timed('Bus', '2026-12-14T10:00:00', null)
    await allDay('Birthday', '2026-12-14', { end_time: null })
    expect(await says('2026-12-14T09:00:00')).toEqual(['Birthday today', 'Bus today'])
    await allDay('Trip', '2026-12-20')
    expect(await says('2026-12-14T10:00:00')).toEqual(['Birthday today', 'Trip in 6 days', 'Bus today'])
  })

  it('an event is "today" all day and gone the next day', async () => {
    await timed('Play', '2026-12-14T10:00:00', '2026-12-14T11:00:00')
    expect(await says('2026-12-14T09:00:00')).toEqual(['Play today'])
    expect(await says('2026-12-14T18:00:00')).toEqual(['Play today'])
    expect(await says('2026-12-15T00:00:00')).toEqual([])
  })

  it('nothing marked: nothing to show, and no clock to wait for', async () => {
    await allDay('Dentist', '2026-12-15', { countdown: false })
    expect(await compute('2026-12-14T08:00:00')).toEqual({ items: [], changesAt: null })
  })
})

describe('an event of several days', () => {
  it('counts to the first day, is "on now" while it runs, then goes', async () => {
    await allDay('Lake', '2026-12-20', {}, '2026-12-22')
    expect(await says('2026-12-18')).toEqual(['Lake in 2 days'])
    expect(await says('2026-12-20')).toEqual(['Lake today'])
    expect(await says('2026-12-21')).toEqual(['Lake on now'])
    expect(await says('2026-12-22T23:00:00')).toEqual(['Lake on now'])
    expect(await says('2026-12-23')).toEqual([])
  })

  it('with times, it goes at its end, and the end is named so that the screen can change then', async () => {
    await timed('Party', '2026-12-31T20:00:00', '2027-01-01T01:00:00')
    expect(await compute('2026-12-31T21:00:00')).toMatchObject({ items: [{ days: 0, onNow: false }], changesAt: null })
    expect(await compute('2027-01-01T00:30:00')).toMatchObject({ items: [{ onNow: true }], changesAt: '2027-01-01T01:00:00' })
    expect(await says('2027-01-01T01:00:00')).toEqual([])
  })

  it('that ends at midnight does not reach into the next day', async () => {
    await timed('Late', '2026-12-14T20:00:00', '2026-12-15T00:00:00')
    expect(await says('2026-12-15T00:00:00')).toEqual([])
  })

  it('and repeats: the one that is on, then the next', async () => {
    await allDay('Camp', '2026-07-01', { recurrence_rule: 'RRULE:FREQ=YEARLY' }, '2026-07-03')
    expect(await says('2026-07-02')).toEqual(['Camp on now'])
    expect(await says('2026-07-04')).toEqual(['Camp in 362 days'])
  })
})

/** Open the entry the band shows and save the form with the switch as given. */
async function saveCountdown(id: string, countdown: boolean, editMode?: EditMode, over: Record<string, unknown> = {}) {
  const d = (await loadEventDetail(repos, id))!
  return updateEvent(repos, {
    id,
    editMode,
    fields: eventFieldsFromForm({ title: d.title, start_time: d.start_time, end_time: d.end_time, all_day: d.all_day, recurrence_rule: d.recurrence_rule ?? undefined, countdown, ...over }),
  })
}
const nextId = async (now: string) => (await compute(`${now}T08:00:00`)).items[0].id

describe('a repeating event', () => {
  it('counts to the next occurrence, once, and starts again after it', async () => {
    await birthday('2019-03-14')
    expect(await says('2026-03-02')).toEqual(['Birthday in 12 days'])
    expect(await says('2026-03-14')).toEqual(['Birthday today'])
    expect(await says('2026-03-15')).toEqual(['Birthday in 364 days'])
    const [item] = (await compute('2026-03-15T08:00:00')).items
    // The id opens that very day on the event page.
    expect(await loadEventDetail(repos, item.id)).toMatchObject({ title: 'Birthday', start_time: '2027-03-14T00:00:00' })
  })

  it('born on 29 February: the next 29 February, as the calendar shows it', async () => {
    await birthday('2020-02-29')
    expect(await says('2026-02-28')).toEqual(['Birthday in 731 days'])
    expect(await says('2096-03-01')).toEqual(['Birthday in 2920 days']) // 2100 is no leap year
  })

  it('a series that has ended is not counted to; a rare one is', async () => {
    await birthday('2019-03-14', { title: 'Ended', recurrence_rule: 'RRULE:FREQ=YEARLY;UNTIL=20250101T235959Z' })
    await allDay('Used up', '2026-01-01', { recurrence_rule: 'RRULE:FREQ=DAILY;COUNT=3' })
    await birthday('2010-06-01', { title: 'Reunion', recurrence_rule: 'RRULE:FREQ=YEARLY;INTERVAL=25' })
    expect(await says('2026-06-01')).toEqual(['Reunion in 3287 days'])
  })

  it('a deleted day is passed over', async () => {
    await birthday('2019-03-14')
    await deleteEvent(repos, { id: await nextId('2026-03-02'), editMode: 'this' })
    expect(await says('2026-03-02')).toEqual(['Birthday in 377 days'])
  })

  it('a day moved on its own counts to where it was moved, then the series goes on', async () => {
    await birthday('2019-03-14')
    await saveCountdown(await nextId('2026-03-02'), true, 'this', { title: 'Party', start_time: '2026-03-21T00:00:00', end_time: '2026-03-21T23:59:59' })
    expect(await says('2026-03-14')).toEqual(['Party in 7 days'])
    expect(await says('2026-03-22')).toEqual(['Birthday in 357 days'])
  })

  it('switched off for one day: the next one; switched on for one day: only that one', async () => {
    const id = (await birthday('2019-03-14')).id
    await saveCountdown(await nextId('2026-03-02'), false, 'this')
    expect(await says('2026-03-02')).toEqual(['Birthday in 377 days'])
    await repos.events.remove(id)
    const plain = await birthday('2019-03-14', { countdown: false })
    await saveCountdown(`${plain.id}~20270314T000000`, true, 'this')
    expect(await says('2026-03-02')).toEqual(['Birthday in 377 days'])
    expect(await says('2027-03-15')).toEqual([])
  })

  it('split in two ("this and following"): the nearest of both halves, never both', async () => {
    const plain = await timed('Swimming', '2026-12-01T16:00:00', '2026-12-01T17:00:00', { recurrence_rule: 'RRULE:FREQ=WEEKLY', member_id: 'ann' })
    await saveCountdown(`${plain.id}~20261215T160000`, true, 'thisAndFollowing', { start_time: '2026-12-16T16:00:00', end_time: '2026-12-16T17:00:00' })
    expect(await says('2026-12-07')).toEqual(['Swimming tomorrow'])
    expect(await says('2026-12-09')).toEqual(['Swimming in 7 days'])
  })

  it('two different series with one title are both shown, unless one only starts after the other has ended', async () => {
    const dentist = (day: string, member_id: string) => allDay('Dentist', day, { member_id, recurrence_rule: 'RRULE:FREQ=MONTHLY' })
    await dentist('2026-12-20', 'ann')
    await dentist('2026-12-22', 'bo')
    expect(await says('2026-12-14')).toEqual(['Dentist in 6 days', 'Dentist in 8 days'])
  })

  it('two endless series of the same title and people are both shown', async () => {
    for (const day of ['2026-12-20', '2026-12-22']) await allDay('Dentist', day, { member_id: 'ann', recurrence_rule: 'RRULE:FREQ=MONTHLY' })
    expect(await says('2026-12-14')).toEqual(['Dentist in 6 days', 'Dentist in 8 days'])
  })

  it('a series that starts after another has ended continues it only with the same people', async () => {
    const swim = (day: string, member_id: string, rule = 'RRULE:FREQ=WEEKLY') => allDay('Swimming', day, { member_id, recurrence_rule: rule })
    await swim('2026-12-01', 'ann', 'RRULE:FREQ=WEEKLY;UNTIL=20261216T000000Z')
    await swim('2026-12-22', 'bo')
    expect(await says('2026-12-14')).toEqual(['Swimming tomorrow', 'Swimming in 8 days'])
    await swim('2026-12-23', 'ann')
    expect(await says('2026-12-14')).toEqual(['Swimming tomorrow', 'Swimming in 8 days'])
  })

  describe.each(['all', 'thisAndFollowing'] as const)('from a day edited on its own, for "%s"', (scope) => {
    /** A yearly series whose days in 2026 and 2028 were edited on their own; the ids of those days. */
    async function edited(series: boolean, first: boolean, later: boolean) {
      const { id } = await birthday('2019-03-14', { countdown: series })
      const a = await saveCountdown(`${id}~20260314T000000`, first, 'this', { title: 'Party 2026' })
      const b = await saveCountdown(`${id}~20280314T000000`, later, 'this', { title: 'Party 2028' })
      return [a.id, b.id]
    }
    /** The switch of the entry shown in March of 2026, 2027 and 2028. */
    const flags = async () => {
      const rows = await db.all<{ countdown: number; start_time: string; recurrence_rule: string | null }>('SELECT countdown, start_time, recurrence_rule FROM events ORDER BY start_time')
      const at = (y: string) => rows.find((r) => r.start_time.startsWith(y) && !r.recurrence_rule)!.countdown
      return [at('2026'), rows.filter((r) => r.recurrence_rule).at(-1)!.countdown, at('2028')]
    }

    it.each([true, false])('switching it to %s covers the other edited days, whatever the series had', async (on) => {
      for (const series of [true, false]) {
        const [day] = await edited(series, !on, !on)
        await saveCountdown(day, on, scope)
        expect(await flags()).toEqual([+on, +on, +on])
        await db.exec('DELETE FROM events')
      }
    })

    it.each([true, false])('a new title alone, with the switch showing %s, changes no switch', async (on) => {
      const [day, later] = await edited(!on, on, on)
      await saveCountdown(day, on, scope, { title: 'Party' })
      expect(await flags()).toEqual([+on, +!on, +on])
      expect(await repos.events.get(later)).toMatchObject({ countdown: on })
      const series = await db.all<{ title: string }>(`SELECT title FROM events WHERE recurrence_rule IS NOT NULL ORDER BY start_time`)
      expect(series.at(-1)!.title).toBe('Party')
    })
  })

  it('switching it on for all events includes the days that were edited before', async () => {
    const plain = await birthday('2019-03-14', { countdown: false })
    await saveCountdown(`${plain.id}~20260314T000000`, false, 'this', { title: 'Party' })
    await saveCountdown(`${plain.id}~20270314T000000`, true, 'all')
    expect(await says('2026-03-02')).toEqual(['Party in 12 days'])
    await saveCountdown(`${plain.id}~20270314T000000`, false, 'all')
    expect(await says('2026-03-02')).toEqual([])
  })

  it('switching it on for this and following events includes the days edited after that one, not those before', async () => {
    const plain = await birthday('2019-03-14', { countdown: false })
    for (const y of ['2026', '2028']) await saveCountdown(`${plain.id}~${y}0314T000000`, false, 'this', { title: `Party ${y}` })
    await saveCountdown(`${plain.id}~20270314T000000`, true, 'thisAndFollowing')
    expect(await says('2026-03-02')).toEqual(['Birthday in 377 days'])
    expect(await says('2027-03-15')).toEqual(['Party 2028 in 365 days'])
  })

  it('another edit of all events leaves a day that was switched off as it is', async () => {
    const id = (await birthday('2019-03-14')).id
    await saveCountdown(`${id}~20260314T000000`, false, 'this')
    await saveCountdown(`${id}~20270314T000000`, true, 'all', { title: 'Birthday!' })
    expect(await says('2026-03-02')).toEqual(['Birthday! in 377 days'])
  })
})

describe('what the calendar hides', () => {
  const forAnn = (e: { memberIds: string[] }) => e.memberIds.length === 0 || e.memberIds.includes('ann')

  it('is not counted to: the next one that shows takes its place', async () => {
    await allDay("Bo's trip", '2026-12-20', { member_id: 'bo' })
    await allDay('Holiday', '2026-12-25')
    expect(await says('2026-12-14', { visible: forAnn })).toEqual(['Holiday in 11 days'])
  })

  it('is decided for each day of a series: a day handed to someone else is passed over', async () => {
    const id = (await allDay('Match', '2026-12-05', { member_id: 'ann', recurrence_rule: 'RRULE:FREQ=WEEKLY' })).id
    await saveCountdown(`${id}~20261219T000000`, true, 'this', { member_id: 'bo', memberIds: ['bo'] })
    expect(await says('2026-12-14', { visible: forAnn })).toEqual(['Match in 12 days'])
    expect(await says('2026-12-14', { visible: (e) => !forAnn(e) })).toEqual(['Match in 5 days'])
  })
})

describe('events.listCountdowns', () => {
  it('reads the marked events that are not over, and the edited days of a marked series', async () => {
    await allDay('Past', '2026-12-01')
    await allDay('Running', '2026-12-10', {}, '2026-12-20')
    await allDay('Coming', '2027-05-01')
    await allDay('Unmarked', '2027-05-01', { countdown: false })
    const id = (await birthday('2019-03-14')).id
    await saveCountdown(`${id}~20270314T000000`, false, 'this', { title: 'Day off' })
    const rows: EventView[] = await repos.events.listCountdowns('h1', '2026-12-14T00:00:00')
    expect(rows.map((r) => r.title)).toEqual(['Birthday', 'Running', 'Day off', 'Coming'])
    await expect(repos.events.listCountdowns('h1', '2026-12-14')).rejects.toThrow(/wall-clock/)
  })

  it('a new event from the form keeps the switch; a caller that does not send it changes nothing', async () => {
    const id = await createEvent(repos, 'h1', eventFieldsFromForm({ title: 'Trip', start_time: '2026-12-26T00:00:00', countdown: true }))
    await updateEvent(repos, { id, fields: eventFieldsFromForm({ title: 'Big trip', countdown: undefined }) })
    expect(await repos.events.get(id)).toMatchObject({ title: 'Big trip', countdown: true })
  })
})

describe('the cost', () => {
  it('does not grow with the length of a series: a daily one of ten years, hidden or not, is quick', async () => {
    for (let i = 0; i < 40; i++) await allDay(`Daily ${i}`, '2016-01-01', { recurrence_rule: 'RRULE:FREQ=DAILY', member_id: 'bo' })
    const rows = await repos.events.listCountdowns('h1', '2026-12-14T00:00:00')
    let asked = 0
    const hidden = nextCountdowns(rows, { now: '2026-12-14T08:00:00', visible: () => (asked++, false) })
    expect(hidden.items).toEqual([])
    // One question for each series, not one for each of its days.
    expect(asked).toBe(40)
  })
})

describe('upcomingOnly (the Today screen)', () => {
  const upcoming = { upcomingIn: 'America/New_York' }

  it('passes over a timed one of today once it has ended, and an hour after its start when it has no end', async () => {
    await timed('Playdate', '2026-12-14T09:00:00', '2026-12-14T10:00:00')
    await timed('Call', '2026-12-14T11:00:00', null)
    await allDay('Party', '2026-12-14')
    expect(await says('2026-12-14T09:59:00', upcoming)).toEqual(['Party today', 'Playdate today', 'Call today'])
    expect(await says('2026-12-14T10:00:00', upcoming)).toEqual(['Party today', 'Call today'])
    expect(await says('2026-12-14T11:59:00', upcoming)).toEqual(['Party today', 'Call today'])
    expect(await says('2026-12-14T12:00:00', upcoming)).toEqual(['Party today'])
    // Without it the calendar's band still says today of them.
    expect(await says('2026-12-14T12:00:00')).toEqual(['Party today', 'Playdate today', 'Call today'])
  })

  it('one without an end is running, not finished, for its hour, and the answer changes when that is over', async () => {
    await timed('Call', '2026-12-14T11:00:00', null)
    await allDay('Trip', '2026-12-15')
    const answer = await compute('2026-12-14T11:30:00', upcoming)
    // Before what is still to come, as any event of today that is running.
    expect(answer.items.map(line)).toEqual(['Call today', 'Trip tomorrow'])
    expect(answer.changesAt).toBe('2026-12-14T12:00:00')
    // The calendar's band has it finished, behind what is to come, with nothing left to wait for.
    const band = await compute('2026-12-14T11:30:00')
    expect([band.items.map(line), band.changesAt]).toEqual([['Trip tomorrow', 'Call today'], null])
  })

  it('one without an end late in the evening runs until midnight, and nothing is left to wait for today', async () => {
    await timed('Night feed', '2026-12-14T23:30:00', null)
    const answer = await compute('2026-12-14T23:45:00', upcoming)
    expect([answer.items.map(line), answer.changesAt]).toEqual([['Night feed today'], null])
  })

  it('keeps an all-day one for the whole day, also one that has no end', async () => {
    await repos.events.create({ household_id: 'h1', title: 'Fair', start_time: '2026-12-14T00:00:00', end_time: null, all_day: true, countdown: true })
    expect(await says('2026-12-14T23:00:00', upcoming)).toEqual(['Fair today'])
  })

  it('counts a series to its next time once today’s has ended', async () => {
    await timed('Walk', '2026-12-01T08:00:00', '2026-12-01T09:00:00', { recurrence_rule: 'RRULE:FREQ=DAILY' })
    expect(await says('2026-12-14T08:30:00', upcoming)).toEqual(['Walk today'])
    expect(await says('2026-12-14T09:00:00', upcoming)).toEqual(['Walk tomorrow'])
  })
})

describe('how many fit', () => {
  it('one on a phone, two or three as the calendar widens, fewer with large text', () => {
    expect([0, 393, 600, 810, 900, 1366].map((w) => countdownSlots(w, 1))).toEqual([1, 1, 2, 2, 3, 3])
    expect([810, 1080].map((w) => countdownSlots(w, 2))).toEqual([1, 1])
    expect(countdownSlots(1080, 0.8)).toBe(3)
  })
})
