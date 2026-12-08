import { describe, expect, it } from 'vitest'
import { memberPickerItems } from './member-picker'

const FALLBACK = '#808080'

const m = (id: string, name: string, role: 'admin' | 'member' | 'child', extra: { color?: string; deleted_at?: string | null } = {}) => ({
  id,
  name,
  role,
  color: extra.color ?? '#4F46E5',
  deleted_at: extra.deleted_at ?? null,
})

describe('memberPickerItems', () => {
  it('keeps list order, marks the current member and labels roles', () => {
    const items = memberPickerItems([m('a', 'Kid', 'child'), m('b', 'Mum', 'admin'), m('c', 'Gran', 'member')], 'b', FALLBACK)
    expect(items.map((i) => [i.id, i.roleLabel, i.isCurrent])).toEqual([
      ['a', 'Child', false],
      ['b', 'Admin', true],
      ['c', 'Member', false],
    ])
  })

  it('drops soft-deleted members and builds initials', () => {
    const items = memberPickerItems([m('a', ' zoe ', 'child'), m('b', 'Gone', 'admin', { deleted_at: '2026-01-01T00:00:00.000Z' })], null, FALLBACK)
    expect(items).toHaveLength(1)
    expect(items[0]).toMatchObject({ name: 'zoe', initial: 'Z', isCurrent: false })
  })

  it('falls back to a neutral colour and a "?" initial', () => {
    const [item] = memberPickerItems([m('a', '', 'member', { color: '' })], undefined, FALLBACK)
    expect(item.initial).toBe('?')
    expect(item.color).toBe(FALLBACK)
  })

  it('returns nothing for no members', () => {
    expect(memberPickerItems([], 'x', FALLBACK)).toEqual([])
  })
})
