import { describe, expect, it } from 'vitest'
import { buildTaskPatch } from './taskPatch'

describe('buildTaskPatch', () => {
  it('clears a present-but-undefined field and keeps absent ones', () => {
    expect(buildTaskPatch({ title: 'A', recurrence: undefined, assigned_member_id: undefined })).toEqual({
      title: 'A',
      recurrence: null,
      assigned_member_id: null,
    })
  })

  it('passes values through and never nulls title or star_value', () => {
    expect(buildTaskPatch({ title: undefined, star_value: undefined, category: 'kitchen' })).toEqual({
      category: 'kitchen',
    })
    expect(buildTaskPatch({ star_value: 0 })).toEqual({ star_value: 0 })
  })

  it('saves a picture, clears it when it is present but undefined, and leaves it alone when absent', () => {
    expect(buildTaskPatch({ icon: '🦷' })).toEqual({ icon: '🦷' })
    expect(buildTaskPatch({ icon: undefined })).toEqual({ icon: null })
    expect(buildTaskPatch({ title: 'Teeth' })).toEqual({ title: 'Teeth' })
  })
})

describe('schedule fields (schema v9)', () => {
  it('passes the whole schedule through, nulls included; no schedule leaves the columns alone', () => {
    const schedule = {
      time_block: null,
      due_date: '2026-12-20',
      due_time: null,
      end_date: null,
      repeat_mode: 'completion' as const,
      repeat_every_days: 3,
    }
    expect(buildTaskPatch({ title: 'Sheets', schedule })).toEqual({ title: 'Sheets', ...schedule })
    expect(buildTaskPatch({ title: 'Sheets' })).toEqual({ title: 'Sheets' })
  })
})
