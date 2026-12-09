import { describe, expect, it, vi } from 'vitest'

// The hook's module pulls in the app's React context and db client; only the
// pure mapper is under test.
vi.mock('../../contexts/HouseholdContext', () => ({ useHousehold: () => ({}) }))
vi.mock('../../lib/db/client', () => ({ getRepos: async () => ({}) }))
const { toCalendarEvent } = await import('./useEventsQuery')

const base = {
  id: 'e1',
  household_id: 'h1',
  member_id: 'bo',
  title: 'Soccer',
  description: null,
  start_time: '2026-12-01T17:00:00',
  end_time: null,
  all_day: false,
  location: null,
  color_override: null,
  reminder_minutes: null,
  recurrence_rule: null,
  recurrence_parent_id: null,
  exdates: [],
  original_start: null,
  meal_id: null,
  created_at: '2026-01-01T00:00:00.000Z',
  updated_at: '2026-01-01T00:00:00.000Z',
}

describe('toCalendarEvent with several members (schema v4)', () => {
  it('names every member, colors by the primary, and carries the full list', () => {
    const bo = { id: 'bo', name: 'Bo', color: '#0f0' }
    const ann = { id: 'ann', name: 'Ann', color: '#f00' }
    const out = toCalendarEvent({ ...base, member: bo, memberIds: ['bo', 'ann'], members: [bo, ann] } as never)
    expect(out.members).toEqual({ name: 'Bo and Ann', color: '#0f0' })
    expect(out.memberIds).toEqual(['bo', 'ann'])
    expect(out.assignees).toEqual([bo, ann])
  })

  it('has no members label for an unassigned event', () => {
    const out = toCalendarEvent({ ...base, member_id: null, member: null, memberIds: [], members: [] } as never)
    expect(out.members).toBeNull()
    expect(out.assignees).toEqual([])
  })
})
