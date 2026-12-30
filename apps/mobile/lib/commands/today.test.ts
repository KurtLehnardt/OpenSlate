/**
 * "What is on today", "what is for dinner" and the setting that lets a locked device say them (docs/specs/smart-home.md 5.3,
 * 6), on a real database. That they say what the Today screen shows is in integration/journeys/commands-family.test.tsx.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createDriver, type Driver } from '../db/driver'
import { runMigrations } from '../db/migrations'
import { createRepos } from '../db/repos'
import { openNodeConnection } from '../db/testing/node-driver'
import type { Envelope } from './types'

vi.mock('expo-secure-store', () => ({ deleteItemAsync: async () => undefined, getItemAsync: async () => null, setItemAsync: async () => undefined }))
const ios = vi.hoisted(() => ({ status: 'granted', asked: 0, calendars: [] as object[], events: async (): Promise<object[]> => [] }))
vi.mock('expo-calendar', () => ({
  getCalendarPermissionsAsync: async () => (ios.asked++, { status: ios.status, granted: ios.status === 'granted', canAskAgain: false }),
  getCalendarsAsync: async () => ios.calendars,
  getEventsAsync: () => ios.events(),
}))

const { BACKUP_KV_KEYS, eraseAll, exportJson } = await import('../db/backup')
const { KV_KEYS, kvGet, kvRemove, kvSet } = await import('../db/kv')
const { runCommand } = await import('./run')
const { EVENTS_WAIT_MS, eventsWait } = await import('./agenda')
const { loadOutLoud, saveOutLoud } = await import('./settings')
const { saveTodaySettings, saveTodayTile } = await import('../today/store')

const TODAY = '2026-12-29'
/** Tuesday, 29 December 2026, 15:12 in New York. */
const AFTERNOON = '2026-12-29T20:12:00Z'
const LOCKED = 'Please unlock your device for that.'

let conn: ReturnType<typeof openNodeConnection>
let db: Driver
beforeEach(async () => {
  vi.stubGlobal('__DEV__', true)
  for (const level of ['log', 'warn', 'error'] as const) vi.spyOn(console, level).mockImplementation(() => undefined)
  Object.assign(ios, { status: 'granted', asked: 0, calendars: [], events: async () => [] })
  conn = openNodeConnection()
  db = createDriver(conn, { watchdogMs: false })
  await runMigrations(db)
  await db.exec("INSERT INTO households (id, name, timezone) VALUES ('h1', 'Home', 'America/New_York')")
})
afterEach(() => {
  conn.close()
  vi.useRealTimers()
  isPad = true
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

const claim = vi.fn(() => true)
let n = 0
let isPad = true
const ask = (kind: 'agenda.read' | 'dinner.read', over: Partial<Envelope> = {}) =>
  runCommand(
    { version: 1, id: `00000000-0000-4000-8000-${String(++n).padStart(12, '0')}`, command: { kind }, createdAt: AFTERNOON, timeZone: 'America/New_York', source: 'siri', locked: false, voiceOnly: null, ...over },
    { db: async () => db, claim, isPad, now: () => Date.parse(over.createdAt ?? AFTERNOON) + 1000 }
  )
const agenda = async (over?: Partial<Envelope>) => (await ask('agenda.read', over)).outcome.sentence
const dinner = async (over?: Partial<Envelope>) => (await ask('dinner.read', over)).outcome.sentence
const event = (title: string, from: string, to: string, more: object = {}) => {
  const at = (t: string) => (t.includes('T') ? t : `${TODAY}T${t}:00`)
  return createRepos(db).events.create({ household_id: 'h1', title, start_time: at(from), end_time: at(to), memberIds: [], ...more })
}
const allDay = (title: string, first = TODAY, last = TODAY) => event(title, `${first}T00:00:00`, `${last}T23:59:59`, { all_day: true })
const plan = (titles: string[], more: object = {}) =>
  createRepos(db).meals.upsertSlot({ household_id: 'h1', date: TODAY, meal_type: 'dinner', title: titles[0]!, dishes: titles.map((title) => ({ title })), ...more })

describe('what is on today', () => {
  it('nothing', async () => {
    expect(await ask('agenda.read')).toEqual({ outcome: { kind: 'answer', sentence: 'Nothing is planned for today.' }, wrote: false, queue: 'delete' })
    expect(claim).not.toHaveBeenCalled()
  })

  it('nothing more', async () => {
    await event('Dentist', '09:00', '10:00')
    expect(await agenda()).toBe('Nothing more today.')
  })

  it('one thing', async () => {
    await event('Soccer', '16:00', '17:30')
    expect(await agenda()).toBe('One thing today. Next is Soccer at 4 PM.')
  })

  it('all-day first, then what is on now, then the next ones, and what is over only as "more"', async () => {
    await event('Dentist', '09:00', '10:00')
    await event('Choir', '18:30', '19:30')
    await event('Soccer', '16:00', '17:30')
    await event('Piano', '15:00', '15:30')
    await allDay('Grandma is visiting', '2026-12-28', '2026-12-30')
    expect(await agenda()).toBe('Four more things today. All day: Grandma is visiting. On now: Piano until 3:30 PM. Next is Soccer at 4 PM, then Choir at 6:30 PM.')
  })

  it('what is on now is said when nothing more starts, also when it ends tomorrow', async () => {
    await event('Party', '15:00', '2026-12-30T01:00:00')
    expect(await agenda()).toBe('One thing today. On now: Party until tomorrow, 1 AM.')
  })

  it('more than five: the number, the next ones, and how many are left', async () => {
    for (let i = 0; i < 7; i++) await event(`E${i}`, `${16 + i}:00`, `${16 + i}:30`)
    expect(await agenda()).toBe('Seven things today. Next is E0 at 4 PM, then E1 at 5 PM, E2 at 6 PM, E3 at 7 PM and E4 at 8 PM. 2 more after that.')
    for (const title of ['A', 'B', 'C', 'D']) await allDay(title)
    expect(await agenda()).toBe('11 things today. All day: A, B and 2 more. Next is E0 at 4 PM, then E1 at 5 PM and E2 at 6 PM. 4 more after that.')
  })

  it('what is on now and is not named is counted as on now', async () => {
    for (let i = 0; i < 7; i++) await event(`E${i}`, '15:00', '16:00')
    await event('Choir', '18:30', '19:30')
    const until = 'until 4 PM'
    expect(await agenda()).toBe(`Eight things today. On now: E0 ${until}, E1 ${until}, E2 ${until}, E3 ${until}, E4 ${until} and 2 more. 1 more after that.`)
  })

  it('the midnight that ends today is not tomorrow', async () => {
    await event('Party', '15:00', '2026-12-30T00:00:00')
    expect(await agenda()).toBe('One thing today. On now: Party until midnight.')
    await kvSet(db, KV_KEYS.timeFormat, '24h')
    expect(await agenda()).toBe('One thing today. On now: Party until midnight.')
  })

  it('five are all named', async () => {
    for (const title of ['A', 'B', 'C', 'D', 'E']) await allDay(title)
    expect(await agenda()).toBe('Five things today. All day: A, B, C, D and E.')
  })

  it('a long title is cut, one without a title is said, and the time format of the device is used', async () => {
    await kvSet(db, KV_KEYS.timeFormat, '24h')
    await event('very '.repeat(60), '16:00', '17:00')
    await event('', '18:00', '19:00')
    const said = await agenda()
    expect(said.length).toBeLessThan(180)
    expect(said).toMatch(/… at 16:00, then an event without a title at 18:00\.$/)
  })

  it('today is the day of the household when it was asked, also around midnight', async () => {
    await event('Late', '23:00', '23:59')
    await event('Early', '2026-12-30T00:30:00', '2026-12-30T01:00:00')
    expect(await agenda({ createdAt: '2026-12-30T03:59:00Z', timeZone: 'Asia/Tokyo' })).toBe('One thing today. Next is Late at 11 PM.')
    expect(await agenda({ createdAt: '2026-12-30T05:00:01Z' })).toBe('One thing today. Next is Early at 12:30 AM.')
  })

  it('the day on which the clock changes', async () => {
    await event('Brunch', '2027-03-14T11:00:00', '2027-03-14T12:00:00')
    // 9:30 in New York, by then in summer time.
    expect(await agenda({ createdAt: '2027-03-14T13:30:00Z' })).toBe('One thing today. Next is Brunch at 11 AM.')
    expect(await agenda({ createdAt: '2027-03-14T15:30:00Z' })).toBe('One thing today. On now: Brunch until noon.')
  })

  it('a dinner of a hidden category, and the one that its tile shows, are not named', async () => {
    const meal = await plan(['Tacos'])
    await createRepos(db).events.upsertForMeal(meal.id)
    await saveTodaySettings(db, { show: true })
    expect(await agenda()).toBe('Nothing is planned for today.')
    await saveTodayTile(db, 'dinner', false)
    expect(await agenda()).toBe('One thing today. Next is Tacos at 6 PM.')
    await createRepos(db).households.patchSettings({ meal_plan: { categories: { dinner: { hidden: true } } } })
    expect(await agenda()).toBe('Nothing is planned for today.')
  })
})

it('a device without the Today screen has no dinner tile, so the dinner is in the agenda', async () => {
  const meal = await plan(['Tacos'])
  await createRepos(db).events.upsertForMeal(meal.id)
  const said = 'One thing today. Next is Tacos at 6 PM.'
  // An iPad has it unless it is turned off.
  expect(await agenda()).toBe('Nothing is planned for today.')
  await saveTodaySettings(db, { show: false })
  expect(await agenda()).toBe(said)
  await saveTodaySettings(db, { show: true })
  // An iPhone has it only when it was turned on.
  isPad = false
  expect(await agenda()).toBe('Nothing is planned for today.')
  await saveTodaySettings(db, { show: false })
  expect(await agenda()).toBe(said)
  await kvRemove(db, KV_KEYS.todayDevice)
  expect(await agenda()).toBe(said)
})

describe('calendars that cannot be read', () => {
  const chosen = () => kvSet(db, KV_KEYS.deviceCalendarSelected, '["ek-work"]')
  const SOME = 'Some calendars could not be loaded.'
  const EMPTY = 'I found nothing for today, but some calendars could not be loaded.'
  beforeEach(() => void (ios.calendars = [{ id: 'ek-work', title: 'Work', color: '#336699', allowsModifications: true, source: { id: 's', name: 'iCloud', type: 'caldav' } }]))

  it.each<[string, () => void]>([
    ['no access', () => void (ios.status = 'denied')],
    ['no calendars', () => void (ios.calendars = [])],
    ['an error', () => void (ios.events = async () => { throw new Error('Therapy') })],
  ])('of iOS (%s): it is said, never "nothing"', async (_name, change) => {
    await chosen()
    expect(await agenda()).toBe('Nothing is planned for today.')
    change()
    expect(await agenda()).toBe(EMPTY)
    await event('Dentist', '09:00', '10:00')
    expect(await agenda()).toBe('I found nothing more for today, but some calendars could not be loaded.')
    await event('Soccer', '16:00', '17:30')
    expect(await agenda()).toBe(`One more thing today. Next is Soccer at 4 PM. ${SOME}`)
    expect(JSON.stringify([console.log, console.warn, console.error].flatMap((f) => vi.mocked(f).mock.calls))).not.toMatch(/Therapy|Soccer/)
  })

  it('no calendar of iOS was chosen: nothing is missing', async () => {
    ios.status = 'denied'
    expect(await agenda()).toBe('Nothing is planned for today.')
  })

  it('one that never answers is given up on', async () => {
    await chosen()
    const events = vi.fn(() => new Promise<object[]>(() => undefined))
    ios.events = events
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    const answer = agenda()
    await vi.waitFor(() => expect(events).toHaveBeenCalled())
    // The database is free in the meantime.
    expect(await db.tx((t) => t.get('SELECT name FROM households'))).toEqual({ name: 'Home' })
    await vi.advanceTimersByTimeAsync(EVENTS_WAIT_MS)
    expect(await answer).toBe(EMPTY)
  })

  it('a subscription without a saved copy', async () => {
    await createRepos(db).icsSubscriptions.create({ household_id: 'h1', url: 'https://example.test/a.ics', name: 'School', color: '#336699', memberIds: [] })
    expect(await agenda()).toBe(EMPTY)
  })
})

describe('what is for dinner', () => {
  it('nothing', async () => {
    expect(await ask('dinner.read')).toEqual({ outcome: { kind: 'answer', sentence: 'Nothing is planned for dinner.' }, wrote: false, queue: 'delete' })
  })

  it('a dish, and what goes with it', async () => {
    await plan(['Tacos'])
    expect(await dinner()).toBe('Tacos.')
    await plan(['Tacos', 'green salad'])
    expect(await dinner()).toBe('Tacos, with green salad.')
    await plan(['Tacos', 'green salad', 'rice', 'fruit'])
    expect(await dinner()).toBe('Tacos, with green salad, and 2 more.')
  })

  it('a repeating dinner, alone and beside a planned one, and who it is for', async () => {
    const r = createRepos(db)
    const ann = await r.members.create({ household_id: 'h1', name: 'Ann', role: 'admin', color: '#336699' })
    await r.mealSeries.create({ household_id: 'h1', meal_type: 'dinner', dishes: [{ title: 'Nuggets' }], recurrence: 'RRULE:FREQ=DAILY', start_date: TODAY, member_ids: [ann.id] })
    expect(await dinner()).toBe('Nuggets. For Ann.')
    await plan(['Tacos', 'fruit'])
    expect(await dinner()).toBe('Tacos, with fruit, also Nuggets.')
  })

  it('the name and the visibility of the category', async () => {
    const r = createRepos(db)
    await r.households.patchSettings({ meal_plan: { categories: { dinner: { name: 'Supper' } } } })
    expect(await dinner()).toBe('Nothing is planned for supper.')
    await plan(['Tacos'])
    await r.households.patchSettings({ meal_plan: { categories: { dinner: { hidden: true } } } })
    expect(await dinner()).toBe('The meal planner is set to hide supper.')
  })

  it('of the day when it was asked, around midnight', async () => {
    await plan(['Tacos'])
    expect(await dinner({ createdAt: '2026-12-30T04:59:59Z' })).toBe('Tacos.')
    expect(await dinner({ createdAt: '2026-12-30T05:00:00Z' })).toBe('Nothing is planned for dinner.')
    expect(await dinner({ createdAt: '2026-12-29T04:59:59Z' })).toBe('Nothing is planned for dinner.')
  })
})

describe('the time that is left for the calendars', () => {
  it('ends 8 seconds after the question, so that Siri, which waits for 10, still gets an answer', () => {
    expect([0, 3000, 4000, 6500].map(eventsWait)).toEqual([EVENTS_WAIT_MS, EVENTS_WAIT_MS, 4000, 1500])
    for (let since = 0; since <= 7000; since += 500) expect(since + eventsWait(since)).toBeLessThanOrEqual(8000)
  })

  it('is short but not nothing after a slow start, and a clock that went back changes nothing', () => {
    expect([7500, 60_000, -60_000].map(eventsWait)).toEqual([1000, 1000, EVENTS_WAIT_MS])
  })
})

describe('Say calendar and meals out loud', () => {
  const places: [string, Partial<Envelope>][] = [
    ['locked', { locked: true, voiceOnly: false }],
    ['locked, asked by a HomePod', { locked: true, voiceOnly: true }],
    ['a lock that is not known', { locked: null }],
  ]

  it.each(places)('off, %s: no title, no number and no dish, and iOS is not even asked', async (_name, over) => {
    await event('Therapy', '16:00', '17:00')
    await plan(['Tacos'])
    await kvSet(db, KV_KEYS.deviceCalendarSelected, '["ek-work"]')
    for (const mode of ['personal', 'shared']) {
      await kvSet(db, KV_KEYS.deviceMode, mode)
      for (const kind of ['agenda.read', 'dinner.read'] as const) {
        expect(await ask(kind, over)).toEqual({ outcome: { kind: 'refused', sentence: LOCKED }, wrote: false, queue: 'delete' })
      }
    }
    expect(ios.asked).toBe(0)
  })

  it('off, and nothing is planned: the answer is the same, so it tells nothing', async () => {
    expect([await agenda({ locked: true }), await dinner({ locked: true })]).toEqual([LOCKED, LOCKED])
  })

  it.each(places)('on, %s: they answer', async (_name, over) => {
    await event('Soccer', '16:00', '17:00')
    await saveOutLoud(db, 'locked')
    expect(await agenda(over)).toBe('One thing today. Next is Soccer at 4 PM.')
    expect(await dinner(over)).toBe('Nothing is planned for dinner.')
    await saveOutLoud(db, 'unlocked')
    expect(await agenda(over)).toBe(LOCKED)
  })

  it('an unlocked device answers without it, one of the family on the wall too', async () => {
    for (const mode of ['personal', 'shared']) {
      await kvSet(db, KV_KEYS.deviceMode, mode)
      for (const voiceOnly of [true, false, null]) expect(await agenda({ locked: false, voiceOnly })).toBe('Nothing is planned for today.')
    }
  })

  it('is off until somebody turns it on, and anything unknown is off', async () => {
    expect(await loadOutLoud(db)).toBe('unlocked')
    for (const odd of ['', '1', 'true', 'LOCKED', 'null']) {
      await kvSet(db, KV_KEYS.commandsOutLoud, odd)
      expect([await loadOutLoud(db), await agenda({ locked: true })]).toEqual(['unlocked', LOCKED])
    }
    await saveOutLoud(db, 'always' as never)
    expect(await kvGet(db, KV_KEYS.commandsOutLoud)).toBe('unlocked')
  })

  it('is about this device: in no backup, in no change log, and gone after an erase', async () => {
    await db.run('DELETE FROM change_log')
    await saveOutLoud(db, 'locked')
    expect(await db.all('SELECT * FROM change_log')).toEqual([])
    expect([...BACKUP_KV_KEYS]).not.toContain(KV_KEYS.commandsOutLoud)
    expect([...BACKUP_KV_KEYS]).not.toContain(KV_KEYS.commandsStarted)
    expect(await exportJson(db)).not.toContain(KV_KEYS.commandsOutLoud)
    await eraseAll(db)
    expect(await loadOutLoud(db)).toBe('unlocked')
  })
})
