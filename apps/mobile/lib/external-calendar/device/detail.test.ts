import { describe, expect, it, vi } from 'vitest'

vi.mock('expo-calendar', () => ({}))
vi.mock('../../db/client', () => ({ getDb: async () => ({}) }))
vi.mock('../../db/kv', () => ({ KV_KEYS: {}, kvGet: async () => null, kvSet: async () => {} }))
const { buildDeviceDetail, loadDeviceEventDetail } = await import('./detail')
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

describe('loadDeviceEventDetail (R6.1, R6.6)', () => {
  const ref = encodeEventRef({ eventId: 'ev1', start: '2026-12-21T22:00:00.000Z' })
  const deps = (over: Record<string, unknown> = {}) => ({
    getEvent: vi.fn(async () => raw()),
    calendars: vi.fn(async () => [calendar]),
    settings: vi.fn(async () => ({ selected: ['cal1'], members: { cal1: ['m1'] }, target: 'local' })),
    tz: TZ,
    ...over,
  })

  it('asks EventKit for that occurrence and applies the calendar members', async () => {
    const d = deps()
    const out = await loadDeviceEventDetail(ref, d as never)
    expect(d.getEvent).toHaveBeenCalledWith('ev1', { instanceStartDate: '2026-12-21T22:00:00.000Z' })
    expect(out?.memberIds).toEqual(['m1'])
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
})
