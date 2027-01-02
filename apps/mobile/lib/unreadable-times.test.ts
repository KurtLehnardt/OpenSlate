/**
 * Events with a time that names no real day ('2027-01-45T09:00:00') or a repeat rule that cannot be used. The database
 * only checks the shape of a time, so another device or a backup can bring such a row. It must not break a list or stop
 * the sync, and it must stay as it is, here and on the other devices.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { ownCalendarEvents } from './calendar-event'
import { nextCountdowns } from './countdowns'
import { createRepos } from './db/repos'
import { runMigrations } from './db/migrations'
import { openNodeDriver } from './db/testing/node-driver'
import { loadEventDetail, updateEvent } from './event-series'
import { nextPastChange, pastTest } from './past-events'
import { expandEventRows } from './recurrence'
import { scheduleRows } from './schedule-rows'
import { makePair, putRow, syncUntilQuiet } from './sync/testing/device'
import { FakeCloudKit } from './sync/testing/fake-cloudkit'
import { buildAgenda } from './today/agenda'

const FROM = '2027-01-01T00:00:00'
const TO = '2027-02-01T00:00:00'
const NOW = Date.parse('2027-01-05T12:00:00Z')
const ZONE = 'America/New_York'

const BAD_TIMES = ['2027-01-45T09:00:00', '2027-01-05T29:00:00', '2027-01-05T09:75:00', '2026-13-45T09:00:00', '2026-00-00T00:00:00', '2026-02-30T09:00:00']
const BAD_RULES = ['RRULE:FREQ=HOURLY;INTERVAL=24;BYHOUR=5', 'RRULE:FREQ=YEARLY;BYMONTH=2;BYMONTHDAY=30', 'RRULE:FREQ=SECONDLY', 'no rule']

let db: ReturnType<typeof openNodeDriver>
let repos: ReturnType<typeof createRepos>

beforeEach(async () => {
  db = openNodeDriver()
  await runMigrations(db)
  await db.run(`INSERT INTO households (id, name, timezone) VALUES ('h1', 'Home', ?)`, [ZONE])
  repos = createRepos(db)
})
afterEach(() => db.close())

type Values = Record<string, string | number | null>

/** Written past the repository, as sync and a restore write rows. */
async function insert(id: string, values: Values) {
  const row: Values = { id, household_id: 'h1', title: id, ...values }
  const cols = Object.keys(row)
  await db.run(`INSERT INTO events (${cols.join(', ')}) VALUES (${cols.map(() => '?').join(', ')})`, Object.values(row))
}

/** Every list an event is in: the calendar's, the agenda of Today, the schedule and the countdowns. */
async function lists() {
  const events = ownCalendarEvents(await repos.events.listRange('h1', FROM, TO), FROM, TO)
  buildAgenda(events, NOW, ZONE)
  nextPastChange(events, NOW, ZONE)
  events.forEach(pastTest(NOW, ZONE))
  scheduleRows(events, ['2027-01-05', '2027-01-06'])
  const countdowns = nextCountdowns(await repos.events.listCountdowns('h1', '2027-01-05T00:00:00'), { now: '2027-01-05T07:00:00', limit: 99, upcomingIn: ZONE })
  for (const e of events) {
    for (const time of [e.start_time, e.end_time]) if (time) expect(Number.isNaN(Date.parse(time)), `${e.id} ${time}`).toBe(false)
  }
  return { events, countdowns: countdowns.items }
}

describe('events with a time that cannot be read', () => {
  it('a start: the event and the series are left out, the others are shown, and the rows stay', async () => {
    await insert('good', { start_time: '2027-01-05T15:00:00', end_time: '2027-01-05T16:00:00', countdown: 1 })
    for (const [i, start_time] of BAD_TIMES.entries()) {
      await insert(`single${i}`, { start_time, end_time: '2027-01-20T10:00:00', countdown: 1 })
      await insert(`series${i}`, { start_time, recurrence_rule: 'RRULE:FREQ=DAILY', countdown: 1 })
    }
    const before = await db.all('SELECT * FROM events ORDER BY id')
    const { events, countdowns } = await lists()
    expect(events.map((e) => e.id)).toEqual(['good'])
    expect(countdowns.map((c) => c.id)).toEqual(['good'])
    expect(await db.all('SELECT * FROM events ORDER BY id')).toEqual(before)
  })

  it('an end: the event is shown without one, and can be opened and renamed', async () => {
    for (const [i, end_time] of BAD_TIMES.entries()) {
      await insert(`single${i}`, { start_time: '2027-01-05T09:00:00', end_time })
      await insert(`series${i}`, { start_time: '2027-01-05T09:00:00', end_time, recurrence_rule: 'RRULE:FREQ=YEARLY' })
    }
    const { events } = await lists()
    expect(events).toHaveLength(2 * BAD_TIMES.length)
    for (const e of events) {
      expect(e.end_time).toBeUndefined()
      expect(await loadEventDetail(repos, e.id)).toMatchObject({ start_time: '2027-01-05T09:00:00', end_time: null })
      await updateEvent(repos, { id: e.id, editMode: 'all', fields: { title: 'Renamed' } })
    }
    expect(await db.all(`SELECT id FROM events WHERE title <> 'Renamed'`)).toEqual([])
  })

  it('the place of an edited day in its series: it is shown as an event of its own, and can be moved', async () => {
    await insert('S', { start_time: '2027-01-04T09:00:00', recurrence_rule: 'RRULE:FREQ=WEEKLY' })
    await insert('O', { start_time: '2027-01-05T09:00:00', recurrence_parent_id: 'S', original_start: '2027-01-45T09:00:00' })
    const { events } = await lists()
    expect(events.filter((e) => e.id === 'O')).toMatchObject([{ start_time: '2027-01-05T09:00:00', series_id: undefined }])
    expect(events).toHaveLength(5)
    await updateEvent(repos, { id: 'O', fields: { start_time: '2027-01-06T09:00:00' } })
    // The whole series, with the edited day in it.
    await updateEvent(repos, { id: 'S', editMode: 'all', fields: { start_time: '2027-01-04T10:00:00' } })
    expect(await repos.events.get('O')).toMatchObject({ start_time: '2027-01-06T09:00:00' })
  })

  it('a repeat that lasts for thousands of years does not fill the list', async () => {
    await insert('S', { start_time: '2015-01-01T09:00:00', end_time: '6000-01-01T09:00:00', recurrence_rule: 'RRULE:FREQ=DAILY' })
    const { events } = await lists()
    expect(events.length).toBeLessThan(400)
    expect(await loadEventDetail(repos, events[0].id)).toMatchObject({ start_time: events[0].start_time, end_time: events[0].end_time })
  })

  it('a repeat rule that cannot be used: the event is shown once', async () => {
    for (const [i, recurrence_rule] of BAD_RULES.entries()) await insert(`e${i}`, { start_time: '2027-01-05T09:00:00', recurrence_rule, countdown: 1 })
    const { events, countdowns } = await lists()
    expect(events.map((e) => [e.id, e.start_time])).toEqual(BAD_RULES.map((_, i) => [`e${i}`, '2027-01-05T09:00:00']))
    expect(countdowns).toHaveLength(BAD_RULES.length)
  })
})

describe('such rows in sync', () => {
  const event = (values: Values & { id: string }) => ({ household_id: 'h1', title: 'x', start_time: '2027-01-05T09:00:00', ...values })

  it('are kept on every device, next to the others, and nothing is sent back or deleted', async () => {
    const ck = new FakeCloudKit()
    const { ipad, phone, zone } = await makePair(ck)
    const stamp = '2026-12-01T11:00:00.000Z|dev-other'
    const rows = [
      ...BAD_TIMES.flatMap((t, i) => [event({ id: `start${i}`, start_time: t }), event({ id: `end${i}`, end_time: t })]),
      ...BAD_RULES.map((recurrence_rule, i) => event({ id: `rule${i}`, recurrence_rule })),
      event({ id: 'good' }),
    ]
    for (const row of rows) putRow(ck, zone, 'events', await ipad.fullRow('events', row), stamp)
    const cloud = ck.rows(zone)
    await syncUntilQuiet([ipad, phone])
    for (const d of [ipad, phone]) {
      expect(await d.quarantine(), d.name).toEqual([])
      expect(await d.changeLog(), d.name).toEqual([])
      expect((await d.all('events')).map((e) => e.id).sort(), d.name).toEqual(rows.map((r) => r.id).sort())
      const shown = expandEventRows(await createRepos(d.db).events.listRange('h1', FROM, TO), FROM, TO)
      expect(shown.map((e) => e.id).sort(), d.name).toEqual(rows.map((r) => r.id).filter((id) => !id.startsWith('start')).sort())
    }
    expect(ck.rows(zone)).toEqual(cloud)
  })

  it('an edited day whose place in its series cannot be read, against an edit of it here: the sync goes on, and all devices end the same', async () => {
    const ck = new FakeCloudKit()
    const { ipad, phone, zone } = await makePair(ck, {
      seed: async (d) => {
        for (const id of ['S', 'T']) await d.insert('events', event({ id, start_time: '2026-12-02T17:00:00', recurrence_rule: 'RRULE:FREQ=WEEKLY' }))
        await d.insert('events', event({ id: 'O', start_time: '2026-12-09T18:00:00', recurrence_parent_id: 'S', original_start: '2026-12-09T17:00:00' }))
      },
    })
    phone.tick(60_000)
    await phone.update('events', 'O', { title: 'Renamed here' })
    const theirs = { ...(await ipad.get('events', 'O')), recurrence_parent_id: 'T', original_start: '2026-12-45T17:00:00' }
    putRow(ck, zone, 'events', theirs, '2026-12-01T11:00:00.000Z|dev-other')
    expect((await phone.sync()).kind).toBe('ok')
    await syncUntilQuiet([ipad, phone])
    expect(await ipad.get('events', 'O')).toEqual(await phone.get('events', 'O'))
    for (const d of [ipad, phone]) expect(await d.changeLog(), d.name).toEqual([])
  })
})
