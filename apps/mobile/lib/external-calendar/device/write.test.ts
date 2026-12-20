import { beforeEach, describe, expect, it, vi } from 'vitest'

const cal = vi.hoisted(() => ({
  createEventAsync: vi.fn(),
  updateEventAsync: vi.fn(),
  deleteEventAsync: vi.fn(),
  getEventAsync: vi.fn(),
  getEventsAsync: vi.fn(),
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
const base = {
  calendarId: 'cal1',
  all_day: false,
  // Differs from the form's times (15:00 to 16:00), so an edit sends the times unless a test says otherwise.
  start_time: '2026-12-21T09:00:00',
  end_time: '2026-12-21T10:00:00',
  repeatLocked: false,
  alarms: [] as { relativeOffset?: number; absoluteDate?: string }[],
  availability: null as string | null,
}
const single = { ...base, recurring: false, readOnly: false, recurrence_rule: null, reminder_minutes: null }
const seriesInput = { ...input, recurrence_rule: 'RRULE:FREQ=WEEKLY' }
const series = { ...base, recurring: true, readOnly: false, recurrence_rule: 'RRULE:FREQ=WEEKLY', reminder_minutes: null }

beforeEach(() => {
  for (const f of Object.values(cal)) f.mockReset()
  cal.createEventAsync.mockResolvedValue('new-id')
  cal.updateEventAsync.mockResolvedValue('ev1')
  cal.deleteEventAsync.mockResolvedValue(undefined)
  // The native lookup finds the occurrence that was asked for; after a write the calendar shows the new title and no deleted event.
  cal.getEventAsync.mockImplementation(async (_id: string, o?: { instanceStartDate?: string }) => ({ id: 'ev1', startDate: o?.instanceStartDate ?? ref.start }))
  cal.getEventsAsync.mockImplementation(async (_ids: string[], start: Date) => [{ id: 'ev1-new', title: input.title, startDate: start.toISOString() }])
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
    await expect(updateDeviceEvent({ ref, input: seriesInput, tz: TZ, original: series })).rejects.toThrow(/This event only|All future events/)
    expect(cal.updateEventAsync).not.toHaveBeenCalled()
  })

  it('"This event only" edits one occurrence', async () => {
    await updateDeviceEvent({ ref, input: seriesInput, tz: TZ, original: series, editMode: 'this' })
    expect(cal.updateEventAsync.mock.calls[0][2]).toEqual({ futureEvents: false, instanceStartDate: ref.start })
  })

  it('"All future events" edits this and later occurrences', async () => {
    await updateDeviceEvent({ ref, input: seriesInput, tz: TZ, original: series, editMode: 'thisAndFollowing' })
    expect(cal.updateEventAsync.mock.calls[0][2]).toEqual({ futureEvents: true, instanceStartDate: ref.start })
  })

  it('does not touch the repeat rule or the reminder when they did not change', async () => {
    await updateDeviceEvent({
      ref,
      input: { ...input, recurrence_rule: 'RRULE:FREQ=WEEKLY', reminder_minutes: 15 },
      tz: TZ,
      original: { ...series, reminder_minutes: 15, alarms: [{ relativeOffset: -15 }] },
      editMode: 'this',
    })
    const details = cal.updateEventAsync.mock.calls[0][1]
    expect('recurrenceRule' in details).toBe(false)
    expect('clearRecurrenceRule' in details).toBe(false)
    expect(details.alarms).toEqual([{ relativeOffset: -15 }])
  })

  it('rewrites the reminder only when it changed, and clears it when removed', async () => {
    const fifteen = { ...single, reminder_minutes: 15, alarms: [{ relativeOffset: -15 }] }
    await updateDeviceEvent({ ref, input: { ...input, reminder_minutes: 30 }, tz: TZ, original: fifteen })
    expect(cal.updateEventAsync.mock.calls[0][1].alarms).toEqual([{ relativeOffset: -30 }])
    await updateDeviceEvent({ ref, input: { ...input, reminder_minutes: undefined }, tz: TZ, original: fifteen })
    expect(cal.updateEventAsync.mock.calls[1][1].alarms).toEqual([])
  })

  it('removes the repeat when it was cleared, and sets it when it was added', async () => {
    await updateDeviceEvent({ ref, input, tz: TZ, original: series, editMode: 'thisAndFollowing' })
    const cleared = cal.updateEventAsync.mock.calls[0][1]
    expect('recurrenceRule' in cleared).toBe(false)
    expect(cleared.clearRecurrenceRule).toBe(true)
    await updateDeviceEvent({ ref, input: { ...input, recurrence_rule: 'RRULE:FREQ=DAILY' }, tz: TZ, original: single })
    expect(cal.updateEventAsync.mock.calls[1][1].recurrenceRule).toEqual({ frequency: 'daily' })
  })

  it('does not send attendees, URLs or other fields it does not edit', async () => {
    await updateDeviceEvent({ ref, input, tz: TZ, original: single })
    const keys = Object.keys(cal.updateEventAsync.mock.calls[0][1]).sort()
    expect(keys).toEqual(['alarms', 'allDay', 'endDate', 'location', 'notes', 'startDate', 'title'])
  })

  it('refuses to write to a read only calendar', async () => {
    await expect(updateDeviceEvent({ ref, input, tz: TZ, original: { ...single, readOnly: true } })).rejects.toThrow(/read only/i)
    expect(cal.updateEventAsync).not.toHaveBeenCalled()
  })
})

describe('updateDeviceEvent keeps what the form does not edit (finding 2)', () => {
  const original = {
    ...single,
    alarms: [{ relativeOffset: -15 }, { relativeOffset: -1440 }, { absoluteDate: '2026-12-21T12:00:00.000Z' }],
    availability: 'free',
    reminder_minutes: 15,
  }

  it('sends the original alarms and availability back on every edit', async () => {
    await updateDeviceEvent({ ref, input: { ...input, title: 'Renamed', reminder_minutes: 15 }, tz: TZ, original })
    const details = cal.updateEventAsync.mock.calls[0][1]
    expect(details.alarms).toEqual(original.alarms)
    expect(details.availability).toBe('free')
  })

  it('replaces only the matching relative alarm when the reminder changed', async () => {
    await updateDeviceEvent({ ref, input: { ...input, reminder_minutes: 30 }, tz: TZ, original })
    expect(cal.updateEventAsync.mock.calls[0][1].alarms).toEqual([
      { relativeOffset: -30 },
      { relativeOffset: -1440 },
      { absoluteDate: '2026-12-21T12:00:00.000Z' },
    ])
  })

  it('removes only the matching alarm when the reminder was cleared', async () => {
    await updateDeviceEvent({ ref, input: { ...input, reminder_minutes: undefined }, tz: TZ, original })
    expect(cal.updateEventAsync.mock.calls[0][1].alarms).toEqual([
      { relativeOffset: -1440 },
      { absoluteDate: '2026-12-21T12:00:00.000Z' },
    ])
  })

  it('adds a reminder to an event that had none, keeping its other alarms', async () => {
    await updateDeviceEvent({
      ref,
      input: { ...input, reminder_minutes: 10 },
      tz: TZ,
      original: { ...single, alarms: [{ absoluteDate: '2026-12-21T12:00:00.000Z' }] },
    })
    expect(cal.updateEventAsync.mock.calls[0][1].alarms).toEqual([{ absoluteDate: '2026-12-21T12:00:00.000Z' }, { relativeOffset: -10 }])
  })

  it('does not send an availability the event did not report', async () => {
    await updateDeviceEvent({ ref, input, tz: TZ, original: single })
    expect('availability' in cal.updateEventAsync.mock.calls[0][1]).toBe(false)
  })
})

describe('updateDeviceEvent repeat handling (finding 5 and the repeat read-only rule)', () => {
  it('"Never" on a repeating event removes the repeat through the explicit flag, not a null rule', async () => {
    await updateDeviceEvent({ ref, input: { ...input, recurrence_rule: undefined }, tz: TZ, original: series, editMode: 'thisAndFollowing' })
    const details = cal.updateEventAsync.mock.calls[0][1]
    expect(details.clearRecurrenceRule).toBe(true)
    expect('recurrenceRule' in details).toBe(false)
  })

  it('refuses to stop a repeat for "This event only" instead of doing nothing', async () => {
    await expect(
      updateDeviceEvent({ ref, input: { ...input, recurrence_rule: undefined }, tz: TZ, original: series, editMode: 'this' })
    ).rejects.toThrow(/All future events/)
    expect(cal.updateEventAsync).not.toHaveBeenCalled()
  })

  it('refuses to change a repeat for "This event only", as it does a stop (finding 4)', async () => {
    await expect(
      updateDeviceEvent({ ref, input: { ...input, recurrence_rule: 'RRULE:FREQ=DAILY' }, tz: TZ, original: series, editMode: 'this' })
    ).rejects.toThrow(/All future events/)
    expect(cal.updateEventAsync).not.toHaveBeenCalled()
    await updateDeviceEvent({ ref, input: { ...input, recurrence_rule: 'RRULE:FREQ=DAILY' }, tz: TZ, original: series, editMode: 'thisAndFollowing' })
    expect(cal.updateEventAsync.mock.calls[0][1].recurrenceRule).toEqual({ frequency: 'daily' })
  })

  it('never writes the repeat of an event whose rule the form cannot show', async () => {
    const locked = { ...series, recurrence_rule: null, repeatLocked: true }
    await updateDeviceEvent({ ref, input: { ...input, recurrence_rule: 'RRULE:FREQ=DAILY' }, tz: TZ, original: locked, editMode: 'this' })
    const details = cal.updateEventAsync.mock.calls[0][1]
    expect('recurrenceRule' in details).toBe(false)
    expect('clearRecurrenceRule' in details).toBe(false)
  })
})

describe('an edit leaves the times alone unless they changed (finding 2)', () => {
  // A 14:52 event: the form shows 14:52, so the title is the only change.
  const odd = { ...single, start_time: '2026-12-21T14:52:00', end_time: '2026-12-21T15:52:00' }
  const oddInput = { ...input, start_time: '2026-12-21T14:52:00', end_time: '2026-12-21T15:52:00' }

  it('sends no dates when only the title changed on an event that is not on a 5 minute mark', async () => {
    await updateDeviceEvent({ ref, input: { ...oddInput, title: 'Dentist 2' }, tz: TZ, original: odd })
    const details = cal.updateEventAsync.mock.calls[0][1]
    expect(details.title).toBe('Dentist 2')
    expect('startDate' in details).toBe(false)
    expect('endDate' in details).toBe(false)
  })

  it('keeps an event at 23:58 on its day: no dates are sent', async () => {
    const late = { ...single, start_time: '2026-12-21T23:58:00', end_time: '2026-12-22T00:28:00' }
    await updateDeviceEvent({ ref, input: { ...input, title: 'Late', start_time: late.start_time, end_time: late.end_time }, tz: TZ, original: late })
    const details = cal.updateEventAsync.mock.calls[0][1]
    expect('startDate' in details).toBe(false)
    expect('endDate' in details).toBe(false)
  })

  it('sends no dates for "All future events" when the times did not change', async () => {
    await updateDeviceEvent({ ref, input: { ...oddInput, recurrence_rule: 'RRULE:FREQ=WEEKLY' }, tz: TZ, original: { ...series, start_time: odd.start_time, end_time: odd.end_time }, editMode: 'thisAndFollowing' })
    expect('startDate' in cal.updateEventAsync.mock.calls[0][1]).toBe(false)
  })

  it('sends both dates when either one changed', async () => {
    await updateDeviceEvent({ ref, input: { ...oddInput, end_time: '2026-12-21T16:30:00' }, tz: TZ, original: odd })
    const details = cal.updateEventAsync.mock.calls[0][1]
    expect(new Date(details.startDate).toISOString()).toBe('2026-12-21T21:52:00.000Z')
    expect(new Date(details.endDate).toISOString()).toBe('2026-12-21T23:30:00.000Z')
  })

  it('sends the dates when the event becomes all-day', async () => {
    await updateDeviceEvent({ ref, input: { ...oddInput, all_day: true }, tz: TZ, original: odd })
    expect('startDate' in cal.updateEventAsync.mock.calls[0][1]).toBe(true)
  })

  it('checks a repeating edit on the calendar at the unchanged start', async () => {
    await updateDeviceEvent({ ref, input: { ...oddInput, recurrence_rule: 'RRULE:FREQ=WEEKLY' }, tz: TZ, original: { ...series, start_time: odd.start_time, end_time: odd.end_time }, editMode: 'this' })
    expect(cal.getEventsAsync.mock.calls[0][1].toISOString()).toBe(ref.start)
  })
})

describe('updateDeviceEvent time zone and spans', () => {
  it('sets the time zone explicitly when an all-day event becomes timed', async () => {
    await updateDeviceEvent({ ref, input, tz: TZ, original: { ...single, all_day: true } })
    expect(typeof cal.updateEventAsync.mock.calls[0][1].timeZone).toBe('string')
    await updateDeviceEvent({ ref, input, tz: TZ, original: single })
    expect('timeZone' in cal.updateEventAsync.mock.calls[1][1]).toBe(false)
  })

  it('throws on "all" instead of treating it as "this and future"', async () => {
    await expect(updateDeviceEvent({ ref, input: seriesInput, tz: TZ, original: series, editMode: 'all' })).rejects.toThrow(/All events/)
    await expect(updateDeviceEvent({ ref, input, tz: TZ, original: single, editMode: 'all' })).rejects.toThrow(/All events/)
    await expect(deleteDeviceEvent({ ref, original: series, editMode: 'all' })).rejects.toThrow(/All events/)
    expect(cal.updateEventAsync).not.toHaveBeenCalled()
    expect(cal.deleteEventAsync).not.toHaveBeenCalled()
  })
})

describe('a write never lands on the wrong occurrence (finding 1)', () => {
  const dec20 = { eventId: 'ev1', start: '2026-12-20T22:00:00.000Z' }
  // What the unpatched native module did: asked for Dec 20, it answered with the series' first event.
  const masterAnswer = async () => ({ id: 'ev1', startDate: '2026-12-06T22:00:00.000Z' })

  it('refuses to edit when the native lookup answers with another occurrence', async () => {
    cal.getEventAsync.mockImplementation(masterAnswer)
    await expect(updateDeviceEvent({ ref: dec20, input: seriesInput, tz: TZ, original: series, editMode: 'this' })).rejects.toThrow(/could not find this occurrence/)
    expect(cal.updateEventAsync).not.toHaveBeenCalled()
  })

  it('refuses to delete when the native lookup answers with another occurrence', async () => {
    cal.getEventAsync.mockImplementation(masterAnswer)
    await expect(deleteDeviceEvent({ ref: dec20, original: series, editMode: 'this' })).rejects.toThrow(/could not find this occurrence/)
    expect(cal.deleteEventAsync).not.toHaveBeenCalled()
  })

  it('refuses when the native lookup cannot find the occurrence at all', async () => {
    cal.getEventAsync.mockRejectedValue(new Error('not found'))
    await expect(deleteDeviceEvent({ ref: dec20, original: series, editMode: 'this' })).rejects.toThrow(/could not find this occurrence/)
    expect(cal.deleteEventAsync).not.toHaveBeenCalled()
  })

  it('asks the native lookup for the tapped occurrence of a repeating event', async () => {
    await deleteDeviceEvent({ ref: dec20, original: series, editMode: 'this' })
    expect(cal.getEventAsync).toHaveBeenCalledWith('ev1', { instanceStartDate: dec20.start })
  })

  it('asks the native lookup for a plain event by id alone and writes when it starts where the form says', async () => {
    await deleteDeviceEvent({ ref, original: single })
    expect(cal.getEventAsync).toHaveBeenCalledWith('ev1')
    expect(cal.deleteEventAsync).toHaveBeenCalledWith('ev1', undefined)
  })

  it('probes a plain event before every edit and delete, and refuses when it starts somewhere else (finding 1)', async () => {
    cal.getEventAsync.mockResolvedValue({ id: 'ev1', startDate: '2026-12-06T22:00:00.000Z' })
    await expect(deleteDeviceEvent({ ref, original: single })).rejects.toThrow(/could not find this occurrence/)
    await expect(updateDeviceEvent({ ref, input, tz: TZ, original: single })).rejects.toThrow(/could not find this occurrence/)
    expect(cal.deleteEventAsync).not.toHaveBeenCalled()
    expect(cal.updateEventAsync).not.toHaveBeenCalled()
  })

  it('refuses a plain event the native lookup cannot find', async () => {
    cal.getEventAsync.mockRejectedValue(new Error('not found'))
    await expect(updateDeviceEvent({ ref, input, tz: TZ, original: single })).rejects.toThrow(/could not find this occurrence/)
    expect(cal.updateEventAsync).not.toHaveBeenCalled()
  })

  // A moved occurrence that EventKit reports with no rule is flagged recurring by the detail (detail.test.ts),
  // so its write asks for the instance and a master answer is refused.
  it('refuses to edit or delete a detached occurrence when the native lookup answers with the series first event', async () => {
    const detached = { ...series, recurrence_rule: null }
    cal.getEventAsync.mockImplementation(async () => ({ id: 'ev1', startDate: '2026-12-06T22:00:00.000Z' }))
    await expect(updateDeviceEvent({ ref: dec20, input, tz: TZ, original: detached, editMode: 'this' })).rejects.toThrow(/could not find this occurrence/)
    await expect(deleteDeviceEvent({ ref: dec20, original: detached, editMode: 'this' })).rejects.toThrow(/could not find this occurrence/)
    expect(cal.updateEventAsync).not.toHaveBeenCalled()
    expect(cal.deleteEventAsync).not.toHaveBeenCalled()
  })

  it('targets a detached occurrence by its own start when the native lookup finds it', async () => {
    const detached = { ...series, recurrence_rule: null }
    await deleteDeviceEvent({ ref: dec20, original: detached, editMode: 'this' })
    expect(cal.getEventAsync).toHaveBeenCalledWith('ev1', { instanceStartDate: dec20.start })
    expect(cal.deleteEventAsync).toHaveBeenCalledWith('ev1', { futureEvents: false, instanceStartDate: dec20.start })
  })

  it('reports a delete that left the occurrence on the calendar', async () => {
    cal.getEventsAsync.mockResolvedValue([{ id: 'ev1', title: 'Dentist', startDate: dec20.start }])
    await expect(deleteDeviceEvent({ ref: dec20, original: series, editMode: 'this' })).rejects.toThrow(/still on the calendar/)
  })

  it('reports an edit it cannot find on the calendar afterwards', async () => {
    cal.getEventsAsync.mockResolvedValue([])
    await expect(updateDeviceEvent({ ref: dec20, input: seriesInput, tz: TZ, original: series, editMode: 'this' })).rejects.toThrow(/may not have reached/)
  })

  it('passes a native failure (the patched module rejects a missing event) on to the screen', async () => {
    cal.deleteEventAsync.mockRejectedValue(new Error('Event with id ev1 could not be found'))
    await expect(deleteDeviceEvent({ ref, original: single })).rejects.toThrow(/could not be found/)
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
