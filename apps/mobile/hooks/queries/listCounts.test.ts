import { describe, expect, it } from 'vitest'
import { withCounts } from './listCounts'
import type { ListRecord } from '../../lib/db/rows'

const list: ListRecord = {
  id: 'l1',
  household_id: 'h1',
  name: 'Chores',
  is_default: false,
  sort_order: 0,
  created_at: '2026-12-01T00:00:00.000Z',
  updated_at: '2026-12-01T00:00:00.000Z',
  list_type: 'todo',
  color: null,
}

describe('withCounts', () => {
  it('counts checked and total items and keeps list_type', () => {
    const items = [
      { id: 'a', list_id: 'l1', text: 'A', checked: true, sort_order: 0, created_at: '', updated_at: '' },
      { id: 'b', list_id: 'l1', text: 'B', checked: false, sort_order: 1, created_at: '', updated_at: '' },
    ]
    expect(withCounts({ ...list, items })).toMatchObject({ list_type: 'todo', checkedCount: 1, totalCount: 2 })
    expect(withCounts({ ...list, items: [] })).toMatchObject({ checkedCount: 0, totalCount: 0 })
  })
})
