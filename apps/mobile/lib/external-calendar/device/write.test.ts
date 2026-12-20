import { beforeEach, describe, expect, it, vi } from 'vitest'

const cal = vi.hoisted(() => ({
  createEventAsync: vi.fn(),
  updateEventAsync: vi.fn(),
  deleteEventAsync: vi.fn(),
}))
vi.mock('expo-calendar', () => cal)

const { createDeviceEvent, deleteDeviceEvent, updateDeviceEvent } = await import('./write')

const TZ = 'America/Denver'
const input = {
  title: 'Dentist',
  start_time: '2026-12-21T15:00:00',
  end_time: '2026-12-21T16:00:00',
  all_day: false,
  location: 'Main St',
  description: 'Bring card',
  recurrence_rule: undefined as string | undefined,
  reminder_minutes: undefined as number | undefined,
}
const ref = { eventId: 'ev1', start: '2026-12-21T22:00:00.000Z' }
const single = { recurring: false, readOnly: false, recurrence_rule: null, reminder_minutes: null }
const series = { recurring: true, readOnly: false, recurrence_rule: 'RRULE:FREQ=WEEKLY', reminder_minutes: null }

beforeEach(() => {
  for (const f of Object.values(cal)) f.mockReset()
  cal.createEventAsync.mockResolvedValue('new-id')
  cal.updateEventAsync.mockResolvedValue('ev1')
  cal.deleteEventAsync.mockResolvedValue(undefined)
})

describe('createDeviceEvent (R5.2, R5.5, R5.6)', () => {
  it('creates the event in the chosen calendar with the household time converted to instants', async () => {
    const id = await createDeviceEvent('cal1', input, TZ)
    expect(id).toBe('new-id')
    const [calendarId, details] = cal.createEventAsync.mock.calls[0]
    expect(calendarId).toBe('cal1')
    expect(details).toMatchObject({ title: 'Dentist', allDay: false, location: 'Main St', notes: 'Bring card' })
    expect(new Date(details.startDate).toISOString()).toBe('2026-12-21T22:00:00.000Z')
    expect(new Date(details.endDate).toISOString()).toBe('2026-12-21T23:00:00.000Z')
  })

  it('sends a repeat rule and a reminder', async () => {
    await createDeviceEvent('cal1', { ...input, recurrence_rule: 'RRULE:FREQ=WEEKLY', reminder_minutes: 15 }, TZ)
    const details = cal.createEventAsync.mock.calls[0][1]
    expect(details.recurrenceRule).toEqual({ frequency: 'weekly' })
    expect(details.alarms).toEqual([{ relativeOffset: -15 }])
  })

  it('creates an all-day event on local days, ending at 23:59:59 of the last day', async () => {
    await createDeviceEvent('cal1', { ...input, all_day: true, start_time: '2026-12-24T00:00:00', end_time: '2026-12-26T23:59:59' }, TZ)
    const d = cal.createEventAsync.mock.calls[0][1]
    const s = new Date(d.startDate)
    const e = new Date(d.endDate)
    expect([s.getFullYear(), s.getMonth(), s.getDate(), s.getHours()]).toEqual([2026, 11, 24, 0])
    expect([e.getFullYear(), e.getMonth(), e.getDate(), e.getHours(), e.getMinutes()]).toEqual([2026, 11, 26, 23, 59])
    expect(d.allDay).toBe(true)
  })

  it('refuses a repeat EventKit cannot express and writes nothing', async () => {
    await expect(
      createDeviceEvent('cal1', { ...input, recurrence_rule: 'RRULE:FREQ=MONTHLY;BYSETPOS=1;BYDAY=MO' }, TZ)
    ).rejects.toThrow(/repeat/i)
    expect(cal.createEventAsync).not.toHaveBeenCalled()
  })

  it('passes an EventKit failure on so the form can show it and stay open', async () => {
    cal.createEventAsync.mockRejectedValue(new Error('Calendar is read only'))
    await expect(createDeviceEvent('cal1', input, TZ)).rejects.toThrow('Calendar is read only')
  })
})

describe('updateDeviceEvent (R6.3, R6.4, R6.7)', () => {
  it('edits a single event without a span', async () => {
    await updateDeviceEvent({ ref, input: { ...input, title: 'Dentist 2' }, tz: TZ, original: single })
    const [id, details, opts] = cal.updateEventAsync.mock.calls[0]
    expect(id).toBe('ev1')
    expect(details.title).toBe('Dentist 2')
    expect(opts).toBeUndefined()
  })

  it('never edits a repeating event without a choice', async () => {
    await expect(updateDeviceEvent({ ref, input, tz: TZ, original: series })).rejects.toThrow(/This event only|All future events/)
    expect(cal.updateEventAsync).not.toHaveBeenCalled()
  })

  it('"This event only" edits one occurrence', async () => {
    await updateDeviceEvent({ ref, input, tz: TZ, original: series, editMode: 'this' })
    expect(cal.updateEventAsync.mock.calls[0][2]).toEqual({ futureEvents: false, instanceStartDate: ref.start })
  })

  it('"All future events" edits this and later occurrences', async () => {
    await updateDeviceEvent({ ref, input, tz: TZ, original: series, editMode: 'thisAndFollowing' })
    expect(cal.updateEventAsync.mock.calls[0][2]).toEqual({ futureEvents: true, instanceStartDate: ref.start })
  })

  it('does not touch the repeat rule or the reminder when they did not change', async () => {
    await updateDeviceEvent({
      ref,
      input: { ...input, recurrence_rule: 'RRULE:FREQ=WEEKLY', reminder_minutes: 15 },
      tz: TZ,
      original: { ...series, reminder_minutes: 15 },
      editMode: 'this',
    })
    const details = cal.updateEventAsync.mock.calls[0][1]
    expect('recurrenceRule' in details).toBe(false)
    expect('alarms' in details).toBe(false)
  })

  it('rewrites the reminder only when it changed, and clears it when removed', async () => {
    await updateDeviceEvent({ ref, input: { ...input, reminder_minutes: 30 }, tz: TZ, original: { ...single, reminder_minutes: 15 } })
    expect(cal.updateEventAsync.mock.calls[0][1].alarms).toEqual([{ relativeOffset: -30 }])
    await updateDeviceEvent({ ref, input: { ...input, reminder_minutes: undefined }, tz: TZ, original: { ...single, reminder_minutes: 15 } })
    expect(cal.updateEventAsync.mock.calls[1][1].alarms).toEqual([])
  })

  it('removes the repeat when it was cleared, and sets it when it was added', async () => {
    await updateDeviceEvent({ ref, input, tz: TZ, original: series, editMode: 'thisAndFollowing' })
    expect(cal.updateEventAsync.mock.calls[0][1].recurrenceRule).toBeNull()
    await updateDeviceEvent({ ref, input: { ...input, recurrence_rule: 'RRULE:FREQ=DAILY' }, tz: TZ, original: single })
    expect(cal.updateEventAsync.mock.calls[1][1].recurrenceRule).toEqual({ frequency: 'daily' })
  })

  it('does not send attendees, URLs or other fields it does not edit', async () => {
    await updateDeviceEvent({ ref, input, tz: TZ, original: single })
    const keys = Object.keys(cal.updateEventAsync.mock.calls[0][1]).sort()
    expect(keys).toEqual(['allDay', 'endDate', 'location', 'notes', 'startDate', 'title'])
  })

  it('refuses to write to a read only calendar', async () => {
    await expect(updateDeviceEvent({ ref, input, tz: TZ, original: { ...single, readOnly: true } })).rejects.toThrow(/read only/i)
    expect(cal.updateEventAsync).not.toHaveBeenCalled()
  })
})

describe('deleteDeviceEvent (R6.3, R6.4)', () => {
  it('deletes a single event', async () => {
    await deleteDeviceEvent({ ref, original: single })
    expect(cal.deleteEventAsync).toHaveBeenCalledWith('ev1', undefined)
  })

  it('asks for a choice before deleting from a series', async () => {
    await expect(deleteDeviceEvent({ ref, original: series })).rejects.toThrow(/This event only|All future events/)
    expect(cal.deleteEventAsync).not.toHaveBeenCalled()
  })

  it('maps the two choices to the EventKit span', async () => {
    await deleteDeviceEvent({ ref, original: series, editMode: 'this' })
    expect(cal.deleteEventAsync).toHaveBeenLastCalledWith('ev1', { futureEvents: false, instanceStartDate: ref.start })
    await deleteDeviceEvent({ ref, original: series, editMode: 'thisAndFollowing' })
    expect(cal.deleteEventAsync).toHaveBeenLastCalledWith('ev1', { futureEvents: true, instanceStartDate: ref.start })
  })

  it('refuses to delete from a read only calendar', async () => {
    await expect(deleteDeviceEvent({ ref, original: { ...single, readOnly: true } })).rejects.toThrow(/read only/i)
    expect(cal.deleteEventAsync).not.toHaveBeenCalled()
  })
})
