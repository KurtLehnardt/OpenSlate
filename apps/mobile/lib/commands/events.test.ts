/** "Add an event" from the envelope to the calendar (docs/specs/smart-home.md 4.4, 5.3), on a real database. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { subscribe } from '../db/bus'
import { createDriver, type Driver } from '../db/driver'
import { runMigrations } from '../db/migrations'
import { createRepos } from '../db/repos'
import { openNodeConnection } from '../db/testing/node-driver'
import type { CommandDeps } from './run'
import type { Command, CommandResult, Envelope } from './types'

vi.mock('expo-secure-store', () => ({ deleteItemAsync: async () => undefined, getItemAsync: async () => null, setItemAsync: async () => undefined }))
const ios = vi.hoisted(() => ({
  status: 'granted',
  calendars: [] as object[],
  create: (_calendar: string, _event: object): Promise<string> => Promise.resolve('ek-1'),
  created: [] as { calendar: string; event: Record<string, unknown> }[],
}))
vi.mock('expo-calendar', () => ({
  getCalendarPermissionsAsync: async () => ({ status: ios.status, granted: ios.status === 'granted', canAskAgain: false }),
  getCalendarsAsync: async () => ios.calendars,
  createEventAsync: (calendar: string, event: Record<string, unknown>) => {
    ios.created.push({ calendar, event })
    return ios.create(calendar, event)
  },
}))

const { KV_KEYS, kvGet, kvSet } = await import('../db/kv')
const { OUTSIDE_WAIT_MS, runCommand } = await import('./run')
const { CALENDAR_WAIT_MS } = await import('./events')

/** Tuesday, 29 December 2026, 10:00 in New York. */
const NOW = Date.parse('2026-12-29T15:00:00Z')
const DAY = 86_400_000
const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`

let conn: ReturnType<typeof openNodeConnection>
let db: Driver
let failAt: string | null
const claim = vi.fn<(id: string) => boolean>()

beforeEach(async () => {
  vi.stubGlobal('__DEV__', true)
  for (const level of ['log', 'warn', 'error'] as const) vi.spyOn(console, level).mockImplementation(() => undefined)
  Object.assign(ios, { status: 'granted', calendars: [], created: [], create: async () => 'ek-1' })
  claim.mockReset().mockReturnValue(true)
  conn = openNodeConnection()
  failAt = null
  db = createDriver(
    {
      ...conn,
      run: async (sql, params) => {
        if (failAt && `${sql} ${params.join(' ')}`.includes(failAt)) throw new Error(`no room for ${params.join(' ')}`)
        return conn.run(sql, params)
      },
    },
    { watchdogMs: false }
  )
  await runMigrations(db)
  await db.exec("INSERT INTO households (id, name, timezone) VALUES ('h1', 'Home', 'America/New_York')")
  await db.run('DELETE FROM change_log')
})
afterEach(() => {
  conn.close()
  vi.useRealTimers()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

type Said = string | Omit<Extract<Command, { kind: 'event.add'; title: string }>, 'kind'>
interface Around extends Partial<Omit<Envelope, 'command'>> {
  confirmed?: string
  deps?: Partial<CommandDeps>
}
const say = (said: Said, { confirmed, deps, ...over }: Around = {}): Promise<CommandResult> =>
  runCommand(
    {
      version: 1, id: id(1), createdAt: new Date(NOW - 1000).toISOString(), timeZone: 'America/New_York', source: 'siri', locked: false, voiceOnly: null, ...over,
      command: { kind: 'event.add', ...(typeof said === 'string' ? { text: said } : said), ...(confirmed && { confirmed }) },
    },
    { db: async () => db, claim, isPad: false, now: () => NOW, ...deps }
  )
const sentence = async (said: Said, around?: Around) => (await say(said, around)).outcome.sentence
const tokenOf = ({ outcome }: CommandResult): string => {
  if (outcome.kind !== 'confirm') throw new Error(`not a confirmation: ${outcome.kind}`)
  return outcome.token
}
/** Asks, and says yes to what was read out. */
const agree = async (said: Said, around: Around = {}) => say(said, { ...around, confirmed: tokenOf(await say(said, around)) })
const events = () => db.all<Record<string, unknown>>('SELECT title, start_time, end_time, all_day FROM events ORDER BY start_time')
const zone = (tz: string) => db.run('UPDATE households SET timezone = ?', [tz])

describe('what is read out', () => {
  it.each<[Said, string]>([
    ['Dentist tomorrow at three', 'Dentist, tomorrow, Wednesday, December 30, at 3 PM. Shall I add it?'],
    ['soccer on Friday from four to five', 'Soccer, Friday, January 1, 2027, from 4 to 5 PM. Shall I add it?'],
    ["Grandma's birthday on May 3", "Grandma's birthday, Monday, May 3, 2027, all day. Shall I add it?"],
    ['Dentist at three', 'Dentist, today, Tuesday, December 29, at 3 PM. Shall I add it?'],
    ['Party on Thursday from 10 PM to 1 AM', 'Party, Thursday, December 31, from 10 PM to 1 AM. Shall I add it?'],
    ['Lunch with Sam tomorrow at noon', 'Lunch with Sam, tomorrow, Wednesday, December 30, at noon. Shall I add it?'],
    ['Flight tomorrow at midnight', 'Flight, tomorrow, Wednesday, December 30, at midnight, when the day begins. Shall I add it?'],
    ['Camp from July 6 to July 10', 'Camp, from Tuesday, July 6, 2027, to Saturday, July 10, 2027, all day. Shall I add it?'],
    ['Dentist on Sunday, December 20', 'Dentist, Sunday, December 20, all day. That has already passed. Shall I add it?'],
    ['Dentist today at 9 AM', 'Dentist, today, Tuesday, December 29, at 9 AM. That has already passed. Shall I add it?'],
    [{ title: 'Dentist', start: '2026-12-30T15:00' }, 'Dentist, tomorrow, Wednesday, December 30, at 3 PM. Shall I add it?'],
    [{ title: 'Fair', start: '2026-12-31T10:00', end: '2027-01-02T12:00' }, 'Fair, Thursday, December 31, from 10 AM to Saturday, January 2, 2027, noon. Shall I add it?'],
  ])('%j', async (said, words) => {
    const result = await say(said)
    expect(result).toEqual({
      outcome: { kind: 'confirm', sentence: words, token: expect.stringMatching(/^[0-9a-f]{32}$/), event: expect.any(Object), ...(words.includes('already passed') && { warns: true }) },
      wrote: false,
      queue: 'ask',
    })
    expect(await events()).toEqual([])
    expect(claim).not.toHaveBeenCalled()
  })

  it('the times follow the time format of the device', async () => {
    await kvSet(db, KV_KEYS.timeFormat, '24h')
    expect(await sentence('soccer tomorrow from four to five')).toBe('Soccer, tomorrow, Wednesday, December 30, from 16:00 to 17:00. Shall I add it?')
  })

  it('gives the values for the form', async () => {
    expect((await say('Dentist tomorrow at three')).outcome).toMatchObject({
      event: { title: 'Dentist', start: '2026-12-30T15:00:00', end: '2026-12-30T16:00:00', allDay: false },
    })
  })
})

describe('what has to be asked', () => {
  it.each([
    ['Dentist', 'day', "I didn't hear a day for Dentist. What day is it?"],
    ['Party tomorrow evening', 'time', "I didn't hear a time for Party. What time is it?"],
    ['tomorrow at three', 'title', "I didn't hear what the event is called. What is it?"],
    [`${'very '.repeat(20)}long party tomorrow at three`, 'again', 'That name is too long to read back. Please say it shorter.'],
    ['Dentist tomorrow or Friday', 'again', "I'm not sure which day and time you mean. Please say the event again with one day and one time."],
  ])('%s', async (said, what, words) => {
    expect(await say(said)).toEqual({ outcome: { kind: 'missing', sentence: words, what }, wrote: false, queue: 'ask' })
    expect(await events()).toEqual([])
  })

  it('the answer goes behind the text, with the same id', async () => {
    await say('Dentist')
    expect(await agree('Dentist, tomorrow at three')).toMatchObject({ outcome: { kind: 'done' }, wrote: true })
    expect(await events()).toHaveLength(1)
  })

  it('a name of 80 letters is read back whole, and a longer one from separate values has to be shorter too', async () => {
    const title = 'x'.repeat(80)
    expect(await sentence({ title, start: '2026-12-30T15:00' })).toContain(`${title}, tomorrow`)
    expect(await say({ title: `${title}x`, start: '2026-12-30T15:00' })).toMatchObject({ outcome: { kind: 'missing', what: 'title' }, queue: 'ask' })
  })

  it.each<[Said, string]>([
    ['Soccer every Friday at four', "I can't add events that repeat. Please add it in OpenSlate."],
    [{ title: 'Dentist', start: '2026-12-30T15:00', end: '2026-12-30T14:00' }, 'The event has to end after it starts. Nothing was added.'],
    [{ title: 'Camp', start: '2026-12-30', end: '2026-12-29' }, 'The event has to end after it starts. Nothing was added.'],
    ['', "I didn't hear what to add."],
    ['x'.repeat(501), 'That was too much at once. Nothing was added.'],
    [{ title: 'x'.repeat(201), start: '2026-12-30' }, 'That was too much at once. Nothing was added.'],
    [`Dentist${String.fromCharCode(0)} tomorrow`, "I couldn't read that. Nothing was changed."],
    [{ title: 'Dentist', start: 'tomorrow' }, "I couldn't read that. Nothing was changed."],
    [{ title: 'Dentist', start: '2026-02-30' }, "I couldn't read that. Nothing was changed."],
    [{ title: 'Dentist', start: '2026-12-30T25:00' }, "I couldn't read that. Nothing was changed."],
    [{ title: 'Dentist', start: '2026-12-30', end: 'later' }, "I couldn't read that. Nothing was changed."],
    [{ title: 'Dentist', start: '2026-12-30', allDay: 'yes' as never }, "I couldn't read that. Nothing was changed."],
    [{ title: 'Dentist' } as never, "I couldn't read that. Nothing was changed."],
  ])('%j cannot be added and is set aside', async (said, words) => {
    expect(await say(said)).toEqual({ outcome: { kind: 'failed', sentence: words }, wrote: false, queue: 'aside' })
  })
})

describe('the yes', () => {
  it('adds the event, once', async () => {
    const done = await agree('Dentist tomorrow at three')
    expect(done).toEqual({ outcome: { kind: 'done', sentence: 'Added.' }, wrote: true, queue: 'delete' })
    expect(await events()).toEqual([{ title: 'Dentist', start_time: '2026-12-30T15:00:00', end_time: '2026-12-30T16:00:00', all_day: 0 }])
    expect(claim).toHaveBeenCalledTimes(1)
    // The same yes again, and the same command without it.
    const again = { outcome: { kind: 'done', sentence: 'That was already done.' }, wrote: false, queue: 'delete' }
    expect(await say('Dentist tomorrow at three', { confirmed: 'x' })).toEqual(again)
    expect(await say('Dentist tomorrow at three')).toEqual(again)
    expect(await events()).toHaveLength(1)
  })

  it('two of them at the same time add one event', async () => {
    const confirmed = tokenOf(await say('Dentist tomorrow at three'))
    const both = await Promise.all([say('Dentist tomorrow at three', { confirmed }), say('Dentist tomorrow at three', { confirmed })])
    expect(both.map((r) => r.wrote).sort()).toEqual([false, true])
    expect(await events()).toHaveLength(1)
  })

  const other: [string, Said, Around][] = [
    ['another title', 'Doctor tomorrow at three', {}],
    ['another day', 'Dentist on Friday at three', {}],
    ['another start', 'Dentist tomorrow at four', {}],
    ['another end', 'Dentist tomorrow from three to five', {}],
    ['the whole day', 'Dentist tomorrow', {}],
    ['another command', 'Dentist tomorrow at three', { id: id(2) }],
    ['the same words of another day', 'Dentist tomorrow at three', { createdAt: new Date(NOW - DAY).toISOString() }],
  ]
  it.each(other)('to one event does not add %s', async (_name, said, around) => {
    const confirmed = tokenOf(await say('Dentist tomorrow at three'))
    const result = await say(said, { ...around, confirmed })
    expect(result).toMatchObject({ outcome: { kind: 'confirm' }, wrote: false, queue: 'ask' })
    expect(tokenOf(result)).not.toBe(confirmed)
    expect(await events()).toEqual([])
    expect(claim).not.toHaveBeenCalled()
  })

  it('is asked for again when the household has moved to another time zone or the calendar for new events has changed', async () => {
    const instant = { title: 'Call', start: '2026-12-30T20:00:00Z' }
    const before = tokenOf(await say(instant))
    await zone('America/Denver')
    expect(await sentence(instant, { confirmed: before })).toBe('Call, tomorrow, Wednesday, December 30, at 1 PM, Mountain Time. Shall I add it?')
    const spoken = tokenOf(await say('Dentist tomorrow at three'))
    await useIos()
    expect(await say('Dentist tomorrow at three', { confirmed: spoken })).toMatchObject({ outcome: { kind: 'confirm' }, wrote: false })
    expect([await events(), ios.created]).toEqual([[], []])
  })

  it.each([['true', true], ['a number', 1], ['nothing', ''], ['a word', 'yes']])('%s is no yes', async (_name, confirmed) => {
    expect(await say('Dentist tomorrow at three', { confirmed: confirmed as string })).toMatchObject({ outcome: { kind: 'confirm' }, wrote: false })
  })

  it('null for the yes and for the text is the same as nothing', async () => {
    const values = { title: 'Dentist', start: '2026-12-30T15:00', text: null } as never
    expect(await say(values)).toMatchObject({ outcome: { kind: 'confirm', event: { title: 'Dentist' } } })
    const command = { kind: 'event.add', text: 'Dentist tomorrow at three', confirmed: null }
    const envelope = { version: 1, id: id(1), createdAt: new Date(NOW).toISOString(), timeZone: 'America/New_York', source: 'siri', locked: false, voiceOnly: null, command }
    const closed = { db: () => Promise.reject(new Error('closed')), claim, isPad: false, now: () => NOW }
    // It was not confirmed, so a person is asked when the app opens.
    expect((await runCommand(envelope, closed)).outcome.sentence).toBe('I saved that. OpenSlate will ask you about it when it opens next.')
  })

  it('nothing that was said is in the token', async () => {
    const result = await say('Dentist tomorrow at three')
    expect(tokenOf(result)).toMatch(/^[0-9a-f]{32}$/)
  })

  it('is needed on every device, locked or not', async () => {
    for (const mode of ['personal', 'shared']) {
      await kvSet(db, KV_KEYS.deviceMode, mode)
      for (const [locked, voiceOnly] of [[false, false], [true, false], [true, true], [null, null]]) {
        expect(await say('Dentist tomorrow at three', { locked, voiceOnly })).toMatchObject({ outcome: { kind: 'confirm' }, wrote: false })
      }
    }
  })
})

describe('the time zone of the household', () => {
  it('decides what "tomorrow" and "at three" are, wherever the device is', async () => {
    // 22:30 on the 29th in New York is already the 30th in London, where the device is.
    const around = { createdAt: '2026-12-30T03:30:00Z', timeZone: 'Europe/London', deps: { now: () => Date.parse('2026-12-30T03:30:01Z') } }
    await agree('Dentist tomorrow at three', around)
    expect((await events())[0]).toMatchObject({ start_time: '2026-12-30T15:00:00' })
  })

  it('is named when the device is in another one, for times and not for whole days', async () => {
    const away = { timeZone: 'America/Los_Angeles' }
    expect(await sentence('Dentist tomorrow at three', away)).toBe('Dentist, tomorrow, Wednesday, December 30, at 3 PM, Eastern Time. Shall I add it?')
    expect(await sentence('Dentist tomorrow from three to four', away)).toBe('Dentist, tomorrow, Wednesday, December 30, from 3 to 4 PM, Eastern Time. Shall I add it?')
    expect(await sentence('Dentist tomorrow', away)).toBe('Dentist, tomorrow, Wednesday, December 30, all day. Shall I add it?')
    // Another name for the same clock.
    expect(await sentence('Dentist tomorrow at three', { timeZone: 'America/Detroit' })).not.toContain('Eastern')
  })

  it.each([
    ['2026-12-30T04:59:59Z', '2026-12-30', 'before midnight'],
    ['2026-12-30T05:00:01Z', '2026-12-31', 'after midnight'],
  ])('%s: tomorrow is %s (%s)', async (createdAt, day) => {
    // It is run two minutes later, in the new day.
    const now = () => Date.parse('2026-12-30T05:02:00Z')
    await agree('Dentist tomorrow at three', { createdAt, deps: { now } })
    expect((await events())[0]).toMatchObject({ start_time: `${day}T15:00:00` })
  })

  it('a command that waited for days keeps the day that was meant, and says that it is over', async () => {
    const later = { deps: { now: () => NOW + 3 * DAY } }
    expect(await sentence('Dentist tomorrow at three', later)).toBe('Dentist, Wednesday, December 30, 2026, at 3 PM. That has already passed. Shall I add it?')
    await agree('Dentist tomorrow at three', later)
    expect((await events())[0]).toMatchObject({ start_time: '2026-12-30T15:00:00' })
  })

  it('a yes that waited is added without another question', async () => {
    const confirmed = tokenOf(await say('Dentist on Friday at three'))
    expect(await say('Dentist on Friday at three', { confirmed, deps: { now: () => NOW + 2 * DAY } })).toMatchObject({ outcome: { kind: 'done' }, wrote: true })
    expect((await events())[0]).toMatchObject({ start_time: '2027-01-01T15:00:00' })
  })

  it('one that is older than a week is left to a person', async () => {
    const old = { createdAt: new Date(NOW - 8 * DAY).toISOString() }
    expect(await say('Dentist tomorrow at three', old)).toMatchObject({ outcome: { kind: 'failed' }, queue: 'ask' })
    expect(await agree('Dentist tomorrow at three', { ...old, deps: { allowOld: true } })).toMatchObject({ wrote: true })
    expect((await events())[0]).toMatchObject({ start_time: '2026-12-22T15:00:00' })
  })

  it('the day before the clock changes, and the day itself', async () => {
    // Summer time begins on 14 March 2027 and ends on 7 November 2027 in New York.
    const spring = { createdAt: '2027-03-13T20:00:00Z', deps: { now: () => Date.parse('2027-03-13T20:00:01Z') } }
    await agree('Dentist tomorrow at three', { ...spring, id: id(10) })
    const autumn = { createdAt: '2027-11-06T20:00:00Z', deps: { now: () => Date.parse('2027-11-06T20:00:01Z') } }
    await agree('Dentist tomorrow at three', { ...autumn, id: id(11) })
    // Half an hour before midnight, on the day of 23 hours.
    const night = { createdAt: '2027-03-15T03:30:00Z', deps: { now: () => Date.parse('2027-03-15T03:30:01Z') } }
    await agree('Dentist tomorrow at three', { ...night, id: id(12) })
    expect((await events()).map((e) => e.start_time)).toEqual(['2027-03-14T15:00:00', '2027-03-15T15:00:00', '2027-11-07T15:00:00'])
  })

  it('a time that the clock skips is read out and stored as the one that it shows', async () => {
    expect(await sentence('Feed the cat on March 14 at 2:30 AM')).toBe('Feed the cat, Sunday, March 14, 2027, at 3:30 AM. Shall I add it?')
    await agree('Feed the cat on March 14 at 2:30 AM')
    expect((await events())[0]).toMatchObject({ start_time: '2027-03-14T03:30:00', end_time: '2027-03-14T04:30:00' })
  })

  it('a time that comes twice in autumn is one event of an hour', async () => {
    await agree('Feed the cat on November 7 at 1:30 AM')
    expect((await events())[0]).toMatchObject({ start_time: '2027-11-07T01:30:00', end_time: '2027-11-07T02:30:00' })
  })

  it('separate values: a time is on the clock of the household, an instant is turned into it, a whole day is the one of the device', async () => {
    await agree({ title: 'A', start: '2026-12-30T09:00', end: '2026-12-30T10:30:00' }, { id: id(20) })
    await agree({ title: 'B', start: '2026-12-30T15:00:00Z', end: '2026-12-30T16:00:00Z' }, { id: id(21) })
    // Midnight in Tokyo is still the day before in New York.
    await agree({ title: 'C', start: '2027-01-02T00:00:00+09:00', allDay: true }, { id: id(22), timeZone: 'Asia/Tokyo' })
    await agree({ title: 'D', start: '2027-01-05', end: '2027-01-07' }, { id: id(23) })
    expect(await events()).toEqual([
      { title: 'A', start_time: '2026-12-30T09:00:00', end_time: '2026-12-30T10:30:00', all_day: 0 },
      { title: 'B', start_time: '2026-12-30T10:00:00', end_time: '2026-12-30T11:00:00', all_day: 0 },
      { title: 'C', start_time: '2027-01-02T00:00:00', end_time: '2027-01-02T23:59:59', all_day: 1 },
      { title: 'D', start_time: '2027-01-05T00:00:00', end_time: '2027-01-07T23:59:59', all_day: 1 },
    ])
  })
})

describe('the write', () => {
  it('tells the open calendar, and the other devices by the change log', async () => {
    const confirmed = tokenOf(await say('Dentist tomorrow at three'))
    await new Promise((done) => setTimeout(done, 5))
    const heard: string[] = []
    const stop = subscribe((table) => void heard.push(table))
    await say('Dentist tomorrow at three', { confirmed })
    await new Promise((done) => setTimeout(done, 5))
    stop()
    expect(heard).toContain('events')
    expect(heard).not.toContain('kv')
    expect(await db.all('SELECT table_name, op FROM change_log')).toEqual([{ table_name: 'events', op: 'I' }])
  })

  it('has the reminder of the settings, and none when event reminders are off', async () => {
    const reminder = async (n: number) => {
      await agree('Dentist tomorrow at three', { id: id(n) })
      return (await db.get<{ m: number | null }>('SELECT reminder_minutes m FROM events ORDER BY rowid DESC LIMIT 1'))?.m
    }
    await createRepos(db).notificationPrefs.update({ event_reminders: true, event_reminder_minutes: 25 })
    expect(await reminder(1)).toBe(25)
    await createRepos(db).notificationPrefs.update({ event_reminders: false })
    expect(await reminder(2)).toBeNull()
  })

  it.each([['the event', 'INSERT INTO events'], ['the note', 'commands.applied']])('an error at %s leaves nothing, and the yes is kept', async (_name, at) => {
    const confirmed = tokenOf(await say('Dentist tomorrow at three'))
    failAt = at
    expect(await say('Dentist tomorrow at three', { confirmed })).toEqual({
      outcome: { kind: 'failed', sentence: 'I saved that. OpenSlate will add it when it opens next.' }, wrote: false, queue: 'keep',
    })
    failAt = null
    expect(await events()).toEqual([])
    expect(await say('Dentist tomorrow at three', { confirmed })).toMatchObject({ wrote: true })
  })

  it('what was not confirmed yet does not promise to be added', async () => {
    const closed = { deps: { db: () => Promise.reject(new Error('closed')) } }
    expect(await say('Dentist tomorrow at three', closed)).toEqual({
      outcome: { kind: 'failed', sentence: 'I saved that. OpenSlate will ask you about it when it opens next.' }, wrote: false, queue: 'keep',
    })
  })

  it('a claim that is refused writes nothing', async () => {
    const confirmed = tokenOf(await say('Dentist tomorrow at three'))
    claim.mockReturnValue(false)
    expect(await say('Dentist tomorrow at three', { confirmed })).toMatchObject({ outcome: { kind: 'failed' }, wrote: false, queue: 'keep' })
    expect(await events()).toEqual([])
  })
})

const WORK = { id: 'ek-work', title: 'Work', color: '#336699', allowsModifications: true, source: { id: 's', name: 'iCloud', type: 'caldav' } }
/** A calendar of iOS is chosen for new events on this device. */
async function useIos(calendar: object = WORK) {
  ios.calendars = [calendar]
  await kvSet(db, KV_KEYS.deviceCalendarSelected, JSON.stringify(['ek-work']))
  await kvSet(db, KV_KEYS.deviceCalendarTarget, 'ek-work')
}

describe('a calendar of iOS for new events', () => {
  const said = 'Dentist tomorrow at three'
  const started = () => kvGet(db, KV_KEYS.commandsStarted)
  const UNSURE = { outcome: { kind: 'failed', sentence: "I'm not sure that worked. Please check in OpenSlate." }, wrote: false, queue: 'ask', unsure: true }

  beforeEach(() => useIos())

  it('gets the event as from the form, and OpenSlate gets none', async () => {
    await createRepos(db).notificationPrefs.update({ event_reminders: true, event_reminder_minutes: 10 })
    expect(await agree(said)).toEqual({ outcome: { kind: 'done', sentence: 'Added.' }, wrote: true, queue: 'delete' })
    expect(ios.created).toEqual([
      {
        calendar: 'ek-work',
        event: {
          title: 'Dentist', startDate: new Date('2026-12-30T20:00:00Z'), endDate: new Date('2026-12-30T21:00:00Z'), allDay: false, timeZone: 'America/New_York', alarms: [{ relativeOffset: -10 }],
        },
      },
    ])
    expect(await events()).toEqual([])
    expect(await say(said)).toMatchObject({ outcome: { kind: 'done' }, wrote: false, queue: 'delete' })
    expect(ios.created).toHaveLength(1)
  })

  it('is marked as started before the write, and the claim comes before the mark', async () => {
    const seen: unknown[] = []
    claim.mockImplementation(() => (seen.push('claim'), true))
    ios.create = async () => {
      seen.push(await started(), await kvGet(db, KV_KEYS.commandsApplied))
      return 'ek-1'
    }
    await agree(said)
    expect(seen).toEqual(['claim', JSON.stringify([id(1)]), null])
  })

  it('the write does not hold up the database', async () => {
    let inside: unknown = null
    ios.create = async () => {
      inside = await db.tx((t) => t.get('SELECT name FROM households'))
      return 'ek-1'
    }
    expect(await agree(said)).toMatchObject({ wrote: true })
    expect(inside).toEqual({ name: 'Home' })
  })

  it('one that was started and not finished is never repeated by itself', async () => {
    const confirmed = tokenOf(await say(said))
    ios.create = async () => { throw new Error('Dentist') }
    expect(await say(said, { confirmed })).toEqual(UNSURE)
    ios.create = async () => 'ek-1'
    expect(await say(said, { confirmed })).toEqual(UNSURE)
    expect(await say(said, { confirmed, deps: { allowOld: true } })).toEqual(UNSURE)
    // Also not into OpenSlate, when the choice has changed since.
    await kvSet(db, KV_KEYS.deviceCalendarTarget, 'local')
    expect(await say(said, { confirmed })).toEqual(UNSURE)
    expect([ios.created.length, await events()]).toEqual([1, []])
    expect(JSON.stringify(vi.mocked(console.warn).mock.calls)).not.toContain('Dentist')
  })

  it('it is, after a person said that it was not added', async () => {
    const confirmed = tokenOf(await say(said))
    ios.create = async () => { throw new Error('no') }
    await say(said, { confirmed })
    ios.create = async () => 'ek-1'
    expect(await say(said, { confirmed, deps: { allowStarted: true } })).toMatchObject({ outcome: { kind: 'done' }, wrote: true })
    expect(await say(said, { confirmed, deps: { allowStarted: true } })).toMatchObject({ wrote: false, queue: 'delete' })
    expect(ios.created).toHaveLength(2)
  })

  it('an answer that never comes is not waited for', async () => {
    // An id of its own: this one stays open until the app ends.
    const own = { id: id(50) }
    const confirmed = tokenOf(await say(said, own))
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    ios.create = () => new Promise(() => undefined)
    const result = say(said, { ...own, confirmed })
    await vi.waitFor(() => expect(ios.created).toHaveLength(1))
    await vi.advanceTimersByTimeAsync(OUTSIDE_WAIT_MS)
    expect(await result).toEqual(UNSURE)
  })

  it('a save that ends after the time limit is noted, so that nobody can make a second event', async () => {
    const confirmed = tokenOf(await say(said))
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    let save: (id: string) => void = () => undefined
    ios.create = () => new Promise((resolve) => void (save = resolve))
    const result = say(said, { confirmed })
    await vi.waitFor(() => expect(ios.created).toHaveLength(1))
    await vi.advanceTimersByTimeAsync(OUTSIDE_WAIT_MS)
    expect(await result).toEqual(UNSURE)
    // It is still open. A person cannot know that it was not done.
    const notDone = { confirmed, deps: { allowStarted: true } }
    expect(await say(said, notDone)).toEqual(UNSURE)
    save('ek-1')
    await vi.waitFor(async () => expect(await kvGet(db, KV_KEYS.commandsApplied)).toBe(JSON.stringify([id(1)])))
    expect(await say(said, notDone)).toMatchObject({ outcome: { kind: 'done' }, wrote: false, queue: 'delete' })
    // The news for the open screens is sent with a timer.
    await vi.advanceTimersByTimeAsync(10)
    expect(ios.created).toHaveLength(1)
  })

  it('a save that fails after the time limit can be tried again by a person', async () => {
    const confirmed = tokenOf(await say(said))
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    let fail: (err: Error) => void = () => undefined
    ios.create = () => new Promise((_, reject) => void (fail = reject))
    const result = say(said, { confirmed })
    await vi.waitFor(() => expect(ios.created).toHaveLength(1))
    await vi.advanceTimersByTimeAsync(OUTSIDE_WAIT_MS)
    expect(await result).toEqual(UNSURE)
    fail(new Error('no'))
    ios.create = async () => 'ek-1'
    await vi.waitFor(async () => expect(await say(said, { confirmed, deps: { allowStarted: true } })).toMatchObject({ outcome: { kind: 'done' }, wrote: true }))
    await vi.advanceTimersByTimeAsync(10)
    expect(ios.created).toHaveLength(2)
  })

  it('a note that fails after the write: it is done, and it is not repeated', async () => {
    const confirmed = tokenOf(await say(said))
    failAt = 'commands.applied'
    expect(await say(said, { confirmed })).toMatchObject({ outcome: { kind: 'done' }, wrote: true, queue: 'delete' })
    failAt = null
    expect(await say(said, { confirmed })).toEqual(UNSURE)
    expect(ios.created).toHaveLength(1)
  })

  it('a mark that fails: nothing is written, and it can come again', async () => {
    const confirmed = tokenOf(await say(said))
    failAt = 'commands.started'
    expect(await say(said, { confirmed })).toMatchObject({ outcome: { kind: 'failed' }, wrote: false, queue: 'keep' })
    failAt = null
    expect(ios.created).toEqual([])
    expect(await say(said, { confirmed })).toMatchObject({ wrote: true })
  })

  it('two at the same time write once', async () => {
    const confirmed = tokenOf(await say(said))
    const both = await Promise.all([say(said, { confirmed }), say(said, { confirmed })])
    expect(both.map((r) => r.wrote).sort()).toEqual([false, true])
    expect(ios.created).toHaveLength(1)
  })

  it('the open screens read the calendars of iOS again', async () => {
    const confirmed = tokenOf(await say(said))
    await new Promise((done) => setTimeout(done, 5))
    const heard: string[] = []
    const stop = subscribe((table) => void heard.push(table))
    await say(said, { confirmed })
    await new Promise((done) => setTimeout(done, 5))
    stop()
    // The key ['external-events'] hangs on this table (hooks/useLocalInvalidation.ts).
    expect(heard).toEqual(['kv'])
  })

  const OPENSLATE = 'Dentist, tomorrow, Wednesday, December 30, at 3 PM. It goes into OpenSlate, because your other calendar cannot be reached. Shall I add it?'
  it.each<[string, () => void]>([
    ['iOS gives no access', () => void (ios.status = 'denied')],
    ['iOS gives no calendars', () => void (ios.calendars = [])],
  ])('%s: that it goes into OpenSlate is said first', async (_name, change) => {
    change()
    expect(await sentence(said)).toBe(OPENSLATE)
    await agree(said)
    expect([ios.created.length, (await events()).length]).toEqual([0, 1])
  })

  it('iOS does not answer: the same', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    const never = vi.spyOn(await import('expo-calendar'), 'getCalendarsAsync').mockImplementation(() => new Promise(() => undefined))
    const result = sentence(said)
    await vi.waitFor(() => expect(never).toHaveBeenCalled())
    await vi.advanceTimersByTimeAsync(CALENDAR_WAIT_MS)
    expect(await result).toBe(OPENSLATE)
  })

  it.each<[string, () => Promise<void>]>([
    ['is not shown in OpenSlate any more', () => kvSet(db, KV_KEYS.deviceCalendarSelected, '["ek-other"]')],
    ['is gone', async () => void (ios.calendars = [{ ...WORK, id: 'ek-other' }])],
    ['is read only', () => useIos({ ...WORK, allowsModifications: false })],
  ])('a calendar that %s: OpenSlate, as in the form', async (_name, change) => {
    await change()
    expect(await sentence(said)).toBe('Dentist, tomorrow, Wednesday, December 30, at 3 PM. Shall I add it?')
    await agree(said)
    expect([ios.created.length, (await events()).length]).toEqual([0, 1])
  })
})

it('nothing that was said is in the log, whatever happens', async () => {
  await agree('Butter party tomorrow at three')
  await say('Butter')
  await say('Butter every Friday')
  failAt = 'INSERT INTO events'
  await agree('Butter dinner tomorrow at three', { id: id(2) })
  failAt = null
  await useIos()
  ios.create = async () => { throw new Error('Butter lunch') }
  await agree('Butter lunch tomorrow at three', { id: id(3) })
  const logged = JSON.stringify([console.log, console.warn, console.error].flatMap((f) => vi.mocked(f).mock.calls))
  expect(logged).toContain('event.add')
  expect(logged).not.toMatch(/butter|party|lunch|dinner/i)
})
