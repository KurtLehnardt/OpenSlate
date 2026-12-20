import { describe, expect, it } from 'vitest'
import {
  DEFAULT_SCHEDULE_FORM,
  repeatChoicesFor,
  scheduleFields,
  scheduleFormFrom,
  scheduleNote,
  scheduleProblem,
  toggleWeekday,
  weeklyOn,
  withType,
  type ScheduleForm,
  type StoredSchedule,
} from './task-form-schedule'

const TODAY = '2026-12-19'
const form = (over: Partial<ScheduleForm> = {}): ScheduleForm => ({ ...DEFAULT_SCHEDULE_FORM, weekdays: ['MO', 'TU', 'WE', 'TH', 'FR'], ...over })
const stored = (over: Partial<StoredSchedule> = {}): StoredSchedule => ({
  recurrence: null,
  time_block: null,
  due_date: null,
  due_time: null,
  end_date: null,
  repeat_mode: 'schedule',
  repeat_every_days: null,
  ...over,
})

describe('task form schedule fields', () => {
  it('a new task defaults to a chore with no date that does not repeat (the pre-v9 board behaviour)', () => {
    expect(scheduleFields(form(), null, TODAY)).toEqual(stored())
  })

  it('a legacy task opens and saves unchanged when its repeat is not touched', () => {
    for (const recurrence of [null, 'daily', 'weekly', 'monthly']) {
      const s = stored({ recurrence })
      expect(scheduleFields(scheduleFormFrom(s), s, TODAY), String(recurrence)).toEqual(s)
    }
  })

  it('a routine stores its block, never a due time, and repeats daily or on days', () => {
    const f = withType(form({ dueTime: '07:00', repeat: 'weekly' }), 'routine')
    expect(f).toMatchObject({ type: 'routine', dueTime: '', repeat: 'daily' })
    expect(scheduleFields({ ...f, block: 'evening' }, null, TODAY)).toEqual(stored({ time_block: 'evening', recurrence: 'daily' }))
    const days = scheduleFields({ ...f, repeat: 'weekdays', weekdays: ['MO', 'WE'] }, null, TODAY)
    expect(days.recurrence).toBe('RRULE:FREQ=WEEKLY;BYDAY=MO,WE')
    expect(scheduleFormFrom(days)).toMatchObject({ type: 'routine', repeat: 'weekdays', weekdays: ['MO', 'WE'] })
    // back to a chore: the block is cleared
    expect(scheduleFields(withType({ ...f, block: 'evening' }, 'chore'), null, TODAY).time_block).toBeNull()
  })

  it('a chore with a date and time; a weekly or monthly repeat without a date is anchored on today', () => {
    expect(scheduleFields(form({ dueDate: '2026-12-24', dueTime: '15:30' }), null, TODAY)).toEqual(
      stored({ due_date: '2026-12-24', due_time: '15:30' })
    )
    expect(scheduleFields(form({ repeat: 'weekly' }), null, TODAY)).toMatchObject({ recurrence: 'weekly', due_date: TODAY })
    expect(scheduleFields(form({ repeat: 'monthly' }), stored({ recurrence: 'daily' }), TODAY).due_date).toBe(TODAY)
    // daily needs no anchor (it shows every day either way)
    expect(scheduleFields(form({ repeat: 'daily' }), null, TODAY).due_date).toBeNull()
  })

  it('repeat after completion stores the mode and N, and no recurrence', () => {
    const f = form({ repeat: 'after', everyDays: 14, endDate: '2027-06-30' })
    expect(scheduleFields(f, null, TODAY)).toEqual(
      // no date: anchored on today, never on the day the task was created
      stored({ repeat_mode: 'completion', repeat_every_days: 14, end_date: '2027-06-30', due_date: TODAY })
    )
    expect(scheduleFormFrom(scheduleFields(f, null, TODAY))).toMatchObject({ repeat: 'after', everyDays: 14, endDate: '2027-06-30' })
    // N is clamped
    expect(scheduleFields(form({ repeat: 'after', everyDays: 9999 }), null, TODAY).repeat_every_days).toBe(365)
  })

  it('an end date is dropped when the task does not repeat', () => {
    expect(scheduleFields(form({ endDate: '2027-01-01' }), null, TODAY).end_date).toBeNull()
  })

  it('a rule the form cannot show is kept as stored', () => {
    const s = stored({ recurrence: 'RRULE:FREQ=WEEKLY;INTERVAL=2;BYDAY=SA;WKST=SU', due_date: '2026-12-05' })
    const f = scheduleFormFrom(s)
    expect(f.repeat).toBe('keep')
    expect(repeatChoicesFor(f).map((c) => c.value)).toContain('keep')
    expect(scheduleFields(f, s, TODAY)).toEqual(s)
  })

  it('a weekday rule keeps its stored spelling when the days are the same', () => {
    const s = stored({ recurrence: 'RRULE:FREQ=WEEKLY;BYDAY=FR,MO', due_date: '2026-12-04' })
    expect(scheduleFields(scheduleFormFrom(s), s, TODAY).recurrence).toBe('RRULE:FREQ=WEEKLY;BYDAY=FR,MO')
  })
})

describe('problems and notes', () => {
  it('refuses what cannot be saved', () => {
    expect(scheduleProblem(form())).toBeNull()
    expect(scheduleProblem(form({ dueDate: '2026-02-30' }))).toMatch(/valid date/)
    expect(scheduleProblem(form({ dueTime: '25:00' }))).toMatch(/valid time/)
    expect(scheduleProblem(form({ repeat: 'weekdays', weekdays: [] }))).toMatch(/at least one day/)
    expect(scheduleProblem(form({ repeat: 'after', everyDays: 0 }))).toMatch(/1 to 365/)
    expect(scheduleProblem(form({ repeat: 'daily', dueDate: '2026-12-20', endDate: '2026-12-19' }))).toMatch(/cannot end before/)
    expect(scheduleProblem(form({ repeat: 'daily', dueDate: '2026-12-20', endDate: '2026-12-20' }))).toBeNull()
  })

  it('refuses an end date before today when the repeat has no date (review L8)', () => {
    const weekly = form({ repeat: 'weekly', endDate: '2026-12-10' })
    expect(scheduleProblem(weekly, TODAY)).toMatch(/cannot end before/)
    // Without today the check has nothing to compare with.
    expect(scheduleProblem(weekly)).toBeNull()
    expect(scheduleProblem(form({ repeat: 'daily', endDate: TODAY }), TODAY)).toBeNull()
    // A date still wins over today.
    expect(scheduleProblem(form({ repeat: 'weekly', dueDate: '2026-12-01', endDate: '2026-12-10' }), TODAY)).toBeNull()
  })

  it('notes a monthly repeat on a day some months lack, and names the weekly day', () => {
    expect(scheduleNote(form({ repeat: 'monthly', dueDate: '2027-01-31' }), TODAY)).toMatch(/day 31/)
    expect(scheduleNote(form({ repeat: 'monthly', dueDate: '2027-01-15' }), TODAY)).toBeNull()
    expect(weeklyOn(form({ dueDate: '2026-12-21' }), TODAY)).toBe('MO')
    expect(weeklyOn(form(), TODAY)).toBe('SA')
  })

  it('toggleWeekday keeps Sunday-first order', () => {
    expect(toggleWeekday(['MO', 'FR'], 'SU')).toEqual(['SU', 'MO', 'FR'])
    expect(toggleWeekday(['MO', 'FR'], 'MO')).toEqual(['FR'])
  })
})
