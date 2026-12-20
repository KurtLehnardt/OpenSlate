import { beforeEach, describe, expect, it, vi } from 'vitest'

const cal = vi.hoisted(() => ({
  createEventAsync: vi.fn(),
  updateEventAsync: vi.fn(),
  deleteEventAsync: vi.fn(),
  getEventAsync: vi.fn(),
  getEventsAsync: vi.fn(),
}))
vi.mock('expo-calendar', () => cal)
vi.mock('../../db/client', () => ({ getDb: async () => ({}) }))
vi.mock('../../db/kv', () => ({ KV_KEYS: {}, kvGet: async () => null, kvSet: async () => {} }))

const { CHANGED, GONE, removeDeviceEvent, saveDeviceEdit } = await import('./actions')
const { buildDeviceDetail } = await import('./detail')

const TZ = 'America/Denver'
const calendar = { id: 'cal1', title: 'Work', color: '#336699', sourceId: 's', sourceName: 'Gmail', sourceType: 'caldav', allowsModifications: true }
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
  availability: 'busy',
  ...over,
})
const base = buildDeviceDetail(raw() as never, calendar, [], TZ)!
const input = {
  title: 'Dentist 2',
  start_time: '2026-12-21T15:00:00',
  end_time: '2026-12-21T16:00:00',
  all_day: false,
  location: 'Main St',
  description: 'Bring card',
  reminder_minutes: 15,
}
const deps = (current: Record<string, unknown>) => ({
  getEvent: vi.fn(async () => current),
  getEvents: vi.fn(async () => []),
  calendars: vi.fn(async () => [calendar]),
  settings: vi.fn(async () => ({ selected: ['cal1'], members: {}, target: 'local' })),
  activeMemberIds: () => [],
  tz: TZ,
})

beforeEach(() => {
  for (const f of Object.values(cal)) f.mockReset()
  cal.updateEventAsync.mockResolvedValue('ev1')
  cal.deleteEventAsync.mockResolvedValue(undefined)
  // The native lookup finds the event at its own start, so the probe before every write passes.
  cal.getEventAsync.mockImplementation(async () => ({ id: 'ev1', startDate: '2026-12-21T22:00:00.000Z' }))
  cal.getEventsAsync.mockResolvedValue([{ id: 'ev1', title: 'Dentist 2', startDate: '2026-12-21T22:00:00.000Z' }])
})

describe('saveDeviceEdit (finding 6: a stale form must not revert an earlier edit)', () => {
  it('saves when the event is as the form opened it', async () => {
    await saveDeviceEdit({ base, input, deps: deps(raw()) as never, tz: TZ })
    expect(cal.updateEventAsync).toHaveBeenCalledTimes(1)
    expect(cal.updateEventAsync.mock.calls[0][1].title).toBe('Dentist 2')
  })

  it('refuses to save over a change made since the form was opened, and writes nothing', async () => {
    const changedElsewhere = raw({ title: 'Dentist (moved)', alarms: [{ relativeOffset: -30 }] })
    await expect(saveDeviceEdit({ base, input, deps: deps(changedElsewhere) as never, tz: TZ })).rejects.toThrow(CHANGED)
    expect(cal.updateEventAsync).not.toHaveBeenCalled()
  })

  it('compares the alarms and availability too, not only the visible fields', async () => {
    await expect(saveDeviceEdit({ base, input, deps: deps(raw({ availability: 'free' })) as never, tz: TZ })).rejects.toThrow(CHANGED)
    await expect(saveDeviceEdit({ base, input, deps: deps(raw({ alarms: [] })) as never, tz: TZ })).rejects.toThrow(CHANGED)
  })

  // The screen passes the detail captured when Edit was pressed (not the live one, which the foreground
  // refetch replaces while the form still holds the old values).
  it('checks a save against the detail the form was opened with, not a refreshed one', async () => {
    const changedElsewhere = raw({ title: 'Dentist (moved)' })
    const refreshed = buildDeviceDetail(changedElsewhere as never, calendar, [], TZ)!
    await expect(saveDeviceEdit({ base: refreshed, input, deps: deps(changedElsewhere) as never, tz: TZ })).resolves.toBeDefined()
    cal.updateEventAsync.mockClear()
    await expect(saveDeviceEdit({ base, input, deps: deps(changedElsewhere) as never, tz: TZ })).rejects.toThrow(CHANGED)
    expect(cal.updateEventAsync).not.toHaveBeenCalled()
  })

  it('says so when the event was deleted meanwhile', async () => {
    const d = deps(raw())
    d.getEvent.mockRejectedValue(new Error('not found'))
    await expect(saveDeviceEdit({ base, input, deps: d as never, tz: TZ })).rejects.toThrow(GONE)
    expect(cal.updateEventAsync).not.toHaveBeenCalled()
  })

  it('loads the event by the reference of the form, without an instance start for a plain event', async () => {
    const d = deps(raw())
    await saveDeviceEdit({ base, input, deps: d as never, tz: TZ })
    expect(d.getEvent).toHaveBeenCalledWith('ev1')
  })
})

describe('removeDeviceEvent', () => {
  it('deletes the event', async () => {
    await removeDeviceEvent({ base, deps: deps(raw()) as never })
    expect(cal.deleteEventAsync).toHaveBeenCalledWith('ev1', undefined)
  })

  it('reports an event that is already gone instead of calling delete', async () => {
    const d = deps(raw())
    d.getEvent.mockRejectedValue(new Error('not found'))
    await expect(removeDeviceEvent({ base, deps: d as never })).rejects.toThrow(GONE)
    expect(cal.deleteEventAsync).not.toHaveBeenCalled()
  })
})
