import { describe, expect, it, vi } from 'vitest'
import type { ExternalEvent } from './types'

vi.mock('expo-calendar', () => ({}))
const { externalToCalendarEvent, isExternalCalendarEvent } = await import('./to-calendar-event')
const { eventMatchesFilter } = await import('../calendar-filter')
const { resolveEventColor } = await import('../event-colors')

const TZ = 'America/Denver'
const members = [
  { id: 'ann', name: 'Ann', color: '#E11D48' },
  { id: 'bo', name: 'Bo', color: '#0EA5E9' },
]
const ev = (over: Partial<ExternalEvent> = {}): ExternalEvent => ({
  key: 'device:cal1:ev1:2026-12-21T22:00:00.000Z',
  sourceKind: 'device',
  sourceId: 'cal1',
  sourceName: 'Work, Gmail',
  eventId: 'ev1',
  title: 'Dentist',
  start: new Date('2026-12-21T22:00:00.000Z'),
  end: new Date('2026-12-21T23:00:00.000Z'),
  allDay: false,
  location: 'Main St',
  notes: 'Bring card',
  color: '#336699',
  memberIds: [],
  readOnly: false,
  ...over,
})

describe('externalToCalendarEvent (R4.1, R4.4, R4.6)', () => {
  it('turns instants into the household wall-clock strings the views read', () => {
    const e = externalToCalendarEvent(ev(), { tz: TZ, members })
    expect(e.start_time).toBe('2026-12-21T15:00:00')
    expect(e.end_time).toBe('2026-12-21T16:00:00')
    expect(e.all_day).toBe(false)
    expect(e.id).toBe('device:cal1:ev1:2026-12-21T22:00:00.000Z')
    expect(e.title).toBe('Dentist')
    expect(e.location).toBe('Main St')
    expect(e.description).toBe('Bring card')
    expect(e.isSynced).toBe(false)
  })

  it('keeps an all-day event on its own calendar day whatever the household zone is', () => {
    const e = externalToCalendarEvent(
      ev({ allDay: true, start: new Date(2026, 11, 24, 0, 0, 0), end: new Date(2026, 11, 26, 23, 59, 59) }),
      { tz: 'Pacific/Auckland', members }
    )
    expect(e.start_time).toBe('2026-12-24T00:00:00')
    expect(e.end_time).toBe('2026-12-26T23:59:59')
    expect(e.all_day).toBe(true)
  })

  it('carries the source so a view can name the calendar (R10.3)', () => {
    const e = externalToCalendarEvent(ev(), { tz: TZ, members })
    expect(e.sourceName).toBe('Work, Gmail')
    expect(isExternalCalendarEvent(e)).toBe(true)
    expect(isExternalCalendarEvent({ id: 'x' } as never)).toBe(false)
  })

  it('is read only when the source is', () => {
    expect(externalToCalendarEvent(ev({ readOnly: true }), { tz: TZ, members }).readOnly).toBe(true)
  })
})

describe('members and colour (R3)', () => {
  it('takes the members of its calendar and the colour of the first (R3.2, R3.4)', () => {
    const e = externalToCalendarEvent(ev({ memberIds: ['bo', 'ann'] }), { tz: TZ, members })
    expect(e.memberIds).toEqual(['bo', 'ann'])
    expect(e.assignees?.map((m) => m.id)).toEqual(['bo', 'ann'])
    expect(e.members).toEqual({ name: 'Bo and Ann', color: '#0EA5E9' })
    expect(resolveEventColor(e as never, '#000000')).toBe('#0EA5E9')
  })

  it('uses the calendar colour, as data, when nobody is assigned (R3.4)', () => {
    const e = externalToCalendarEvent(ev(), { tz: TZ, members })
    expect(resolveEventColor(e as never, '#000000')).toBe('#336699')
  })

  it('falls back to the theme colour when the calendar has none', () => {
    const e = externalToCalendarEvent(ev({ color: null }), { tz: TZ, members })
    expect(resolveEventColor(e as never, '#ABCDEF')).toBe('#ABCDEF')
  })

  it('labels an unassigned calendar "Family" and ties it to nobody (R3.3)', () => {
    const e = externalToCalendarEvent(ev(), { tz: TZ, members })
    expect(e.members?.name).toBe('Family')
    expect(e.memberIds).toEqual([])
    expect(e.assignees).toEqual([])
  })

  it('ignores a removed member (R3.5)', () => {
    const e = externalToCalendarEvent(ev({ memberIds: ['gone', 'ann'] }), { tz: TZ, members })
    expect(e.memberIds).toEqual(['ann'])
  })

  it('works with the member filter: assigned events follow it, unassigned always show (R3.2, R3.3)', () => {
    const active = members.map((m) => m.id)
    const ann = externalToCalendarEvent(ev({ memberIds: ['ann'] }), { tz: TZ, members })
    const nobody = externalToCalendarEvent(ev(), { tz: TZ, members })
    expect(eventMatchesFilter(ann, ['ann'], active)).toBe(true)
    expect(eventMatchesFilter(ann, ['bo'], active)).toBe(false)
    expect(eventMatchesFilter(nobody, ['bo'], active)).toBe(true)
  })
})
