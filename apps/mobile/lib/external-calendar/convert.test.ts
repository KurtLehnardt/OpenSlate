import { describe, expect, it } from 'vitest'
import { effectiveSelection, filterEvents } from '../calendar-filter'
import { externalToCalendarEvent, isExternalCalendarEvent, mergeCalendarEvents } from './convert'
import type { ExternalEvent } from './types'

const ev = (over: Partial<ExternalEvent> = {}): ExternalEvent => ({
  key: 'ics:s1:uid1:2026-12-01T15:00:00.000Z',
  sourceKind: 'ics',
  sourceId: 's1',
  sourceName: 'School',
  eventId: 'uid1',
  title: 'Concert',
  start: new Date('2026-12-01T15:00:00.000Z'),
  end: new Date('2026-12-01T16:30:00.000Z'),
  allDay: false,
  location: 'Hall',
  notes: 'Bring a coat',
  color: '#10B981',
  memberIds: [],
  readOnly: true,
  ...over,
})

const MEMBERS = [
  { id: 'm1', name: 'Ann', color: '#EF4444' },
  { id: 'm2', name: 'Bo', color: '#3B82F6' },
]

describe('R5.1 converting an external event to a calendar entry', () => {
  it('writes wall-clock times in the household zone', () => {
    const c = externalToCalendarEvent(ev(), { timezone: 'America/Denver', members: MEMBERS })
    expect(c).toMatchObject({
      id: 'ics:s1:uid1:2026-12-01T15:00:00.000Z',
      title: 'Concert',
      start_time: '2026-12-01T08:00:00',
      end_time: '2026-12-01T09:30:00',
      all_day: false,
      location: 'Hall',
      description: 'Bring a coat',
      color_override: '#10B981',
      isSynced: true,
    })
    expect(c.external).toEqual({ key: 'ics:s1:uid1:2026-12-01T15:00:00.000Z', sourceKind: 'ics', sourceId: 's1', sourceName: 'School' })
  })

  it('the label is the source name, in the subscription colour', () => {
    const c = externalToCalendarEvent(ev(), { timezone: 'UTC', members: MEMBERS })
    expect(c.members).toEqual({ name: 'School', color: '#10B981' })
  })

  it('a multi-day all-day event runs from midnight to 23:59:59 of its last day (the local convention)', () => {
    const c = externalToCalendarEvent(
      ev({ allDay: true, start: new Date('2026-11-23T06:00:00.000Z'), end: new Date('2026-11-28T06:00:00.000Z') }),
      { timezone: 'America/Chicago', allDayZone: 'America/Chicago', members: MEMBERS }
    )
    expect(c).toMatchObject({ all_day: true, start_time: '2026-11-23T00:00:00', end_time: '2026-11-27T23:59:59' })
  })

  it('a one-day all-day event ends on its own day', () => {
    const c = externalToCalendarEvent(
      ev({ allDay: true, start: new Date('2026-10-12T06:00:00.000Z'), end: new Date('2026-10-13T06:00:00.000Z') }),
      { timezone: 'America/Denver', allDayZone: 'America/Denver', members: MEMBERS }
    )
    expect(c).toMatchObject({ start_time: '2026-10-12T00:00:00', end_time: '2026-10-12T23:59:59' })
  })

  it('shows member avatars for assigned members and ignores removed ones', () => {
    const c = externalToCalendarEvent(ev({ memberIds: ['m2', 'gone', 'm1'] }), { timezone: 'UTC', members: MEMBERS })
    expect(c.memberIds).toEqual(['m2', 'gone', 'm1'])
    expect(c.assignees).toEqual([MEMBERS[1], MEMBERS[0]])
  })

  it('nulls become absent fields', () => {
    const c = externalToCalendarEvent(ev({ location: null, notes: null, color: null }), { timezone: 'UTC', members: [] })
    expect(c.location).toBeUndefined()
    expect(c.description).toBeUndefined()
    expect(c.color_override).toBeUndefined()
  })

  it('isExternalCalendarEvent tells them apart from local entries', () => {
    expect(isExternalCalendarEvent(externalToCalendarEvent(ev(), { timezone: 'UTC', members: [] }))).toBe(true)
    expect(isExternalCalendarEvent({ id: 'local', title: 'x' })).toBe(false)
  })
})

describe('R5.2 merging with local events', () => {
  const local = (id: string, start: string) => ({ id, title: id, start_time: start, all_day: false })

  it('sorts by start then id, and keeps every local entry untouched', () => {
    const a = local('a', '2026-12-01T08:00:00')
    const c = local('c', '2026-12-01T10:00:00')
    const x = externalToCalendarEvent(ev(), { timezone: 'America/Denver', members: [] }) // 08:00 local
    const merged = mergeCalendarEvents([c, a], [x])
    expect(merged.map((e) => e.id)).toEqual(['a', x.id, 'c'])
    expect(merged[0]).toBe(a)
  })

  it('returns the local array itself when there is nothing external', () => {
    const l = [local('a', '2026-12-01T08:00:00')]
    expect(mergeCalendarEvents(l, [])).toBe(l)
  })
})

describe('R5.3 filtering subscribed events by member', () => {
  const active = ['m1', 'm2']
  const conv = (memberIds: string[]) => externalToCalendarEvent(ev({ memberIds, key: `k-${memberIds.join('')}` }), { timezone: 'UTC', members: MEMBERS })
  const family = conv([])
  const ann = conv(['m1'])
  const bo = conv(['m2'])
  const both = conv(['m1', 'm2'])
  const gone = conv(['removed'])

  it('shows everything when no chip is selected', () => {
    expect(filterEvents([family, ann, bo], [], active)).toHaveLength(3)
  })

  it('with a chip on, Family always shows and an assigned event shows only for its members', () => {
    const shown = filterEvents([family, ann, bo, both, gone], effectiveSelection(['m1'], active), active)
    expect(shown).toEqual([family, ann, both, gone])
  })
})
