import { describe, expect, it, vi } from 'vitest'

vi.mock('expo-calendar', () => ({}))
vi.mock('../../db/client', () => ({ getDb: async () => ({}) }))
vi.mock('../../db/kv', () => ({ KV_KEYS: {}, kvGet: async () => null, kvSet: async () => {} }))
const { buildDeviceDetail, detailInZone, loadDeviceEventDetail } = await import('./detail')
const { encodeEventRef } = await import('./event-ref')

const TZ = 'America/Denver'
const calendar = {
  id: 'cal1',
  title: 'Work',
  color: '#336699',
  sourceId: 's',
  sourceName: 'Gmail',
  sourceType: 'caldav',
  allowsModifications: true,
}
const raw = (over: Record<string, unknown> = {}) => ({
  id: 'ev1',
  calendarId: 'cal1',
  title: 'Dentist',
  startDate: '2026-12-21T22:00:00.000Z',
  endDate: '2026-12-21T23:00:00.000Z',
  allDay: false,
  location: 'Main St',
  notes: 'Bring card',
  status: 'confirmed',
  recurrenceRule: null,
  alarms: [{ relativeOffset: -15 }],
  ...over,
})

describe('buildDeviceDetail (R6.1, R6.2, R6.5)', () => {
  it('has the shape the shared event detail screen reads, in household wall-clock time', () => {
    const d = buildDeviceDetail(raw() as never, calendar, ['m1'], TZ)!
    expect(d).toMatchObject({
      title: 'Dentist',
      start_time: '2026-12-21T15:00:00',
      end_time: '2026-12-21T16:00:00',
      all_day: false,
      location: 'Main St',
      description: 'Bring card',
      member_id: 'm1',
      memberIds: ['m1'],
      reminder_minutes: 15,
      recurrence_rule: null,
      readOnly: false,
      calendarName: 'Work',
      sourceName: 'Gmail',
      recurring: false,
    })
  })

  it('is put in another household zone without reading the event again; an all-day event stays on its days', () => {
    const d = buildDeviceDetail(raw() as never, calendar, [], TZ)!
    expect(detailInZone(d, 'America/New_York')).toEqual({ ...d, start_time: '2026-12-21T17:00:00', end_time: '2026-12-21T18:00:00' })
    expect(detailInZone(d, TZ)).toEqual(d)
    const allDay = buildDeviceDetail(raw({ allDay: true }) as never, calendar, [], TZ)!
    expect(detailInZone(allDay, 'Asia/Tokyo')).toEqual(allDay)
  })

  it('treats a detached occurrence without a rule as part of a series (finding 1)', () => {
    const d = buildDeviceDetail(raw({ isDetached: true }) as never, calendar, [], TZ)!
    expect(d.recurring).toBe(true)
    expect(d.recurrence_rule).toBeNull()
    expect(buildDeviceDetail(raw({ isDetached: false }) as never, calendar, [], TZ)!.recurring).toBe(false)
  })

  it('treats an occurrence found through its series as recurring even without a rule', () => {
    expect(buildDeviceDetail(raw() as never, calendar, [], TZ, true)!.recurring).toBe(true)
  })

  it('knows a repeating event and its rule', () => {
    const d = buildDeviceDetail(raw({ recurrenceRule: { frequency: 'weekly' } }) as never, calendar, [], TZ)!
    expect(d.recurring).toBe(true)
    expect(d.recurrence_rule).toBe('RRULE:FREQ=WEEKLY')
  })

  it('is read only when the calendar does not allow changes', () => {
    expect(buildDeviceDetail(raw() as never, { ...calendar, allowsModifications: false }, [], TZ)!.readOnly).toBe(true)
  })

  it('has no assignee for an unassigned calendar and uses the calendar colour as data', () => {
    const d = buildDeviceDetail(raw() as never, calendar, [], TZ)!
    expect(d.memberIds).toEqual([])
    expect(d.member_id).toBeNull()
    expect(d.color_override).toBe('#336699')
  })

  it('has no reminder when there is no alarm', () => {
    expect(buildDeviceDetail(raw({ alarms: [] }) as never, calendar, [], TZ)!.reminder_minutes).toBeNull()
  })
})

describe('buildDeviceDetail keeps what an edit must send back (finding 2, repeat lock)', () => {
  it('carries the original alarms and availability', () => {
    const alarms = [{ relativeOffset: -15 }, { absoluteDate: '2026-12-21T12:00:00.000Z', relativeOffset: 0 }]
    const d = buildDeviceDetail(raw({ alarms, availability: 'free' }) as never, calendar, [], TZ)!
    expect(d.alarms).toEqual(alarms)
    expect(d.availability).toBe('free')
    expect(d.calendarId).toBe('cal1')
  })

  it('locks the repeat of an event whose rule the form cannot show, and describes it', () => {
    const d = buildDeviceDetail(
      raw({ recurrenceRule: { frequency: 'monthly', daysOfTheWeek: [{ dayOfTheWeek: 3, weekNumber: 2 }] } }) as never,
      calendar,
      [],
      TZ
    )!
    expect(d.repeatLocked).toBe(true)
    expect(d.recurrence_rule).toBeNull()
    expect(d.repeatDescription).toBe('Repeats monthly on the 2nd Tuesday')
    expect(d.recurring).toBe(true)
  })

  it('does not lock a repeat the form can express', () => {
    const d = buildDeviceDetail(raw({ recurrenceRule: { frequency: 'weekly' } }) as never, calendar, [], TZ)!
    expect(d.repeatLocked).toBe(false)
    expect(d.repeatDescription).toBeNull()
  })
})

describe('loadDeviceEventDetail (R6.1, R6.6)', () => {
  const ref = encodeEventRef({ eventId: 'ev1', start: '2026-12-21T22:00:00.000Z' })
  const deps = (over: Record<string, unknown> = {}) => ({
    getEvent: vi.fn(async (..._args: unknown[]) => raw()),
    getEvents: vi.fn(async (..._args: unknown[]) => [] as unknown[]),
    calendars: vi.fn(async () => [calendar]),
    settings: vi.fn(async () => ({ selected: ['cal1'], members: { cal1: ['m1'] }, target: 'local' })),
    activeMemberIds: () => ['m1'],
    tz: TZ,
    ...over,
  })

  it('applies the calendar members', async () => {
    const out = await loadDeviceEventDetail(ref, deps() as never)
    expect(out?.memberIds).toEqual(['m1'])
  })

  it('loads a plain event without an instance start, so a stale or shifted start never loses it (finding 3)', async () => {
    const d = deps({ getEvent: vi.fn(async () => raw({ startDate: '2026-12-22T22:00:00.000Z' })) })
    const out = await loadDeviceEventDetail(ref, d as never)
    expect(d.getEvent).toHaveBeenCalledTimes(1)
    expect(d.getEvent).toHaveBeenCalledWith('ev1')
    expect(out).not.toBeNull()
    expect(d.getEvents).not.toHaveBeenCalled()
  })

  it('returns a repeating event as is when its first start is the tapped one', async () => {
    const d = deps({ getEvent: vi.fn(async () => raw({ recurrenceRule: { frequency: 'weekly' } })) })
    const out = await loadDeviceEventDetail(ref, d as never)
    expect(out?.title).toBe('Dentist')
    expect(d.getEvents).not.toHaveBeenCalled()
  })

  it('finds the tapped occurrence of a repeating event in the calendar, not the series first event (finding 1)', async () => {
    const dec20 = encodeEventRef({ eventId: 'ev1', start: '2026-12-20T22:00:00.000Z' })
    const master = raw({ startDate: '2026-12-06T22:00:00.000Z', endDate: '2026-12-06T23:00:00.000Z', recurrenceRule: { frequency: 'weekly' } })
    const occurrence = raw({ title: 'Dentist (Dec 20)', startDate: '2026-12-20T22:00:00.000Z', endDate: '2026-12-20T23:00:00.000Z', recurrenceRule: { frequency: 'weekly' } })
    const other = raw({ id: 'someone-else', startDate: '2026-12-20T22:00:00.000Z' })
    const d = deps({
      getEvent: vi.fn(async () => master),
      getEvents: vi.fn(async () => [other, occurrence]),
    })
    const out = await loadDeviceEventDetail(dec20, d as never)
    expect(out?.title).toBe('Dentist (Dec 20)')
    expect(out?.start_time).toBe('2026-12-20T15:00:00')
    const [calendarIds, start, end] = d.getEvents.mock.calls[0] as [string[], Date, Date]
    expect(calendarIds).toEqual(['cal1'])
    expect(start.toISOString()).toBe('2026-12-20T22:00:00.000Z')
    expect(end.getTime() - start.getTime()).toBe(1000)
  })

  it('flags an occurrence found through its series as recurring, so a write always probes it (finding 1)', async () => {
    const dec20 = encodeEventRef({ eventId: 'ev1', start: '2026-12-20T22:00:00.000Z' })
    const master = raw({ startDate: '2026-12-06T22:00:00.000Z', recurrenceRule: { frequency: 'weekly' } })
    const moved = raw({ startDate: '2026-12-20T22:00:00.000Z', recurrenceRule: null, isDetached: true })
    const d = deps({ getEvent: vi.fn(async () => master), getEvents: vi.fn(async () => [moved]) })
    const out = await loadDeviceEventDetail(dec20, d as never)
    expect(out?.recurring).toBe(true)
    expect(out?.recurrence_rule).toBeNull()
  })

  it('is gone when the repeating event has no occurrence at that start any more', async () => {
    const dec20 = encodeEventRef({ eventId: 'ev1', start: '2026-12-20T22:00:00.000Z' })
    const master = raw({ startDate: '2026-12-06T22:00:00.000Z', recurrenceRule: { frequency: 'weekly' } })
    const d = deps({ getEvent: vi.fn(async () => master), getEvents: vi.fn(async () => []) })
    expect(await loadDeviceEventDetail(dec20, d as never)).toBeNull()
  })

  it('returns null when the event is gone, so the screen can say so', async () => {
    const d = deps({ getEvent: vi.fn(async () => { throw new Error('not found') }) })
    expect(await loadDeviceEventDetail(ref, d as never)).toBeNull()
  })

  it('returns null for a damaged reference', async () => {
    expect(await loadDeviceEventDetail('ek:{oops', deps() as never)).toBeNull()
  })

  it('treats an event whose calendar disappeared as read only', async () => {
    const out = await loadDeviceEventDetail(ref, deps({ calendars: vi.fn(async () => []) }) as never)
    expect(out?.readOnly).toBe(true)
  })

  it('uses only members who are still active, so the colour matches the list (finding: detail colour)', async () => {
    const d = deps({
      settings: vi.fn(async () => ({ selected: ['cal1'], members: { cal1: ['removed'] }, target: 'local' })),
      activeMemberIds: () => ['m1'],
    })
    const out = await loadDeviceEventDetail(ref, d as never)
    expect(out?.memberIds).toEqual([])
    expect(out?.color_override).toBe('#336699')
  })
})
