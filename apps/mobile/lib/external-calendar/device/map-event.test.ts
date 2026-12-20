import { describe, expect, it, vi } from 'vitest'

vi.mock('expo-calendar', () => ({}))
const { mapDeviceEvent } = await import('./map-event')

const calendar = {
  id: 'cal1',
  title: 'Work',
  color: '#336699',
  sourceId: 's',
  sourceName: 'Gmail',
  sourceType: 'caldav',
  allowsModifications: true,
}
const raw = (over: Record<string, unknown>) => ({
  id: 'ev1',
  calendarId: 'cal1',
  title: 'Dentist',
  startDate: '2026-12-21T22:00:00.000Z',
  endDate: '2026-12-21T23:00:00.000Z',
  allDay: false,
  location: 'Main St',
  notes: 'Bring card',
  status: 'confirmed',
  ...over,
})

const day = (d: Date) => [d.getFullYear(), d.getMonth() + 1, d.getDate()]
const time = (d: Date) => [d.getHours(), d.getMinutes(), d.getSeconds()]

describe('mapDeviceEvent (R4)', () => {
  it('maps a timed event to the shared shape, with the source calendar as data (R4.2)', () => {
    const e = mapDeviceEvent(raw({}) as never, calendar, ['m1'])!
    expect(e).toMatchObject({
      sourceKind: 'device',
      sourceId: 'cal1',
      sourceName: 'Work',
      eventId: 'ev1',
      title: 'Dentist',
      allDay: false,
      location: 'Main St',
      notes: 'Bring card',
      color: '#336699',
      memberIds: ['m1'],
      readOnly: false,
    })
    expect(e.start.toISOString()).toBe('2026-12-21T22:00:00.000Z')
    expect(e.end.toISOString()).toBe('2026-12-21T23:00:00.000Z')
  })

  it('builds a key that is unique per occurrence of a repeating event (R4.3)', () => {
    const a = mapDeviceEvent(raw({}) as never, calendar, [])!
    const b = mapDeviceEvent(raw({ startDate: '2026-12-28T22:00:00.000Z', endDate: '2026-12-28T23:00:00.000Z' }) as never, calendar, [])!
    expect(a.key).toBe('device:cal1:ev1:2026-12-21T22:00:00.000Z')
    expect(b.key).not.toBe(a.key)
  })

  it('marks events of a calendar that cannot be changed read only (R6.2)', () => {
    expect(mapDeviceEvent(raw({}) as never, { ...calendar, allowsModifications: false }, [])!.readOnly).toBe(true)
  })

  it('hides cancelled events (R4.7)', () => {
    expect(mapDeviceEvent(raw({ status: 'canceled' }) as never, calendar, [])).toBeNull()
    // iOS reports the British spelling (expo-calendar EnumConversions.swift).
    expect(mapDeviceEvent(raw({ status: 'cancelled' }) as never, calendar, [])).toBeNull()
  })

  it('skips an event with an unusable date instead of throwing', () => {
    expect(mapDeviceEvent(raw({ startDate: 'nope' }) as never, calendar, [])).toBeNull()
  })

  it('gives an untitled event a name and empty text fields null', () => {
    const e = mapDeviceEvent(raw({ title: '  ', location: '', notes: null }) as never, calendar, [])!
    expect(e.title).toBe('Untitled event')
    expect(e.location).toBeNull()
    expect(e.notes).toBeNull()
  })

  it('never lets a timed event end before it starts', () => {
    const e = mapDeviceEvent(raw({ endDate: '2026-12-21T21:00:00.000Z' }) as never, calendar, [])!
    expect(e.end.getTime()).toBeGreaterThanOrEqual(e.start.getTime())
  })

  it('keeps a timed event that crosses midnight as one event spanning both days (R4.5)', () => {
    const e = mapDeviceEvent(raw({ startDate: '2026-12-21T05:00:00.000Z', endDate: '2026-12-22T09:00:00.000Z' }) as never, calendar, [])!
    expect(e.end.getTime() - e.start.getTime()).toBe(28 * 3600_000)
  })
})

describe('all-day events (R4.4)', () => {
  it('a single all-day event covers its own day, 00:00:00 to 23:59:59', () => {
    const e = mapDeviceEvent(
      raw({ allDay: true, startDate: new Date(2026, 11, 24).toISOString(), endDate: new Date(2026, 11, 24, 23, 59, 59).toISOString() }) as never,
      calendar,
      []
    )!
    expect(e.allDay).toBe(true)
    expect(day(e.start)).toEqual([2026, 12, 24])
    expect(time(e.start)).toEqual([0, 0, 0])
    expect(day(e.end)).toEqual([2026, 12, 24])
    expect(time(e.end)).toEqual([23, 59, 59])
  })

  it('a three day event whose end is the last day at 23:59:59 covers three days', () => {
    const e = mapDeviceEvent(
      raw({ allDay: true, startDate: new Date(2026, 11, 24).toISOString(), endDate: new Date(2026, 11, 26, 23, 59, 59).toISOString() }) as never,
      calendar,
      []
    )!
    expect(day(e.end)).toEqual([2026, 12, 26])
  })

  it('a three day event whose end is the midnight after the last day does not spill onto the next day', () => {
    const e = mapDeviceEvent(
      raw({ allDay: true, startDate: new Date(2026, 11, 24).toISOString(), endDate: new Date(2026, 11, 27, 0, 0, 0).toISOString() }) as never,
      calendar,
      []
    )!
    expect(day(e.end)).toEqual([2026, 12, 26])
    expect(time(e.end)).toEqual([23, 59, 59])
  })

  it('an all-day event whose end equals its start is one day', () => {
    const d = new Date(2026, 11, 24).toISOString()
    const e = mapDeviceEvent(raw({ allDay: true, startDate: d, endDate: d }) as never, calendar, [])!
    expect(day(e.end)).toEqual([2026, 12, 24])
  })
})

describe('an invitation organized by someone else is read only (finding 9)', () => {
  const ev = (organizer?: unknown) => mapDeviceEvent(raw({ organizer }) as never, calendar, [])!
  it('is read only when the organizer is not the current user', () => {
    expect(ev({ isCurrentUser: false, name: 'Pat' }).readOnly).toBe(true)
  })
  it('stays editable when the organizer is the user or unknown', () => {
    expect(ev({ isCurrentUser: true }).readOnly).toBe(false)
    expect(ev(undefined).readOnly).toBe(false)
    expect(ev({ name: 'Pat' }).readOnly).toBe(false)
  })
})
