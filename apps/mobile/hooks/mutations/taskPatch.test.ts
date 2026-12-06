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
})
