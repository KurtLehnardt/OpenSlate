import { describe, it, expect } from 'vitest'
import { canPerformAction } from '@/lib/permissions'

describe('permissions: admin role', () => {
  it('can create events', () => {
    expect(canPerformAction('admin', 'create_event')).toBe(true)
  })

  it('can edit events', () => {
    expect(canPerformAction('admin', 'edit_event')).toBe(true)
  })

  it('can delete events', () => {
    expect(canPerformAction('admin', 'delete_event')).toBe(true)
  })

  it('can manage members', () => {
    expect(canPerformAction('admin', 'manage_members')).toBe(true)
  })

  it('can manage settings', () => {
    expect(canPerformAction('admin', 'manage_settings')).toBe(true)
  })

  it('can create and edit lists', () => {
    expect(canPerformAction('admin', 'create_list')).toBe(true)
    expect(canPerformAction('admin', 'edit_list')).toBe(true)
  })

  it('can do all task operations', () => {
    expect(canPerformAction('admin', 'create_task')).toBe(true)
    expect(canPerformAction('admin', 'edit_task')).toBe(true)
    expect(canPerformAction('admin', 'delete_task')).toBe(true)
    expect(canPerformAction('admin', 'complete_task')).toBe(true)
  })
})

describe('permissions: member role', () => {
  it('can create and edit events', () => {
    expect(canPerformAction('member', 'create_event')).toBe(true)
    expect(canPerformAction('member', 'edit_event')).toBe(true)
  })

  it('cannot delete events', () => {
    expect(canPerformAction('member', 'delete_event')).toBe(false)
  })

  it('cannot manage members or settings', () => {
    expect(canPerformAction('member', 'manage_members')).toBe(false)
    expect(canPerformAction('member', 'manage_settings')).toBe(false)
  })

  it('can create and edit tasks but not delete', () => {
    expect(canPerformAction('member', 'create_task')).toBe(true)
    expect(canPerformAction('member', 'edit_task')).toBe(true)
    expect(canPerformAction('member', 'delete_task')).toBe(false)
  })

  it('can complete tasks', () => {
    expect(canPerformAction('member', 'complete_task')).toBe(true)
  })

  it('can create and edit lists', () => {
    expect(canPerformAction('member', 'create_list')).toBe(true)
    expect(canPerformAction('member', 'edit_list')).toBe(true)
  })
})

describe('permissions: child role', () => {
  it('can only complete tasks', () => {
    expect(canPerformAction('child', 'complete_task')).toBe(true)
  })

  it('cannot create events', () => {
    expect(canPerformAction('child', 'create_event')).toBe(false)
  })

  it('cannot edit or delete events', () => {
    expect(canPerformAction('child', 'edit_event')).toBe(false)
    expect(canPerformAction('child', 'delete_event')).toBe(false)
  })

  it('cannot manage members or settings', () => {
    expect(canPerformAction('child', 'manage_members')).toBe(false)
    expect(canPerformAction('child', 'manage_settings')).toBe(false)
  })

  it('cannot create or edit tasks', () => {
    expect(canPerformAction('child', 'create_task')).toBe(false)
    expect(canPerformAction('child', 'edit_task')).toBe(false)
  })

  it('cannot create or edit lists', () => {
    expect(canPerformAction('child', 'create_list')).toBe(false)
    expect(canPerformAction('child', 'edit_list')).toBe(false)
  })
})

describe('permissions: edge cases', () => {
  it('returns false for unknown action', () => {
    expect(canPerformAction('admin', 'fly_to_moon')).toBe(false)
  })

  it('returns false for unknown role', () => {
    expect(canPerformAction('superuser' as any, 'create_event')).toBe(false)
  })
})
