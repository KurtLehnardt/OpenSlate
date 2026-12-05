import { describe, expect, it } from 'vitest'
import { applyServer, changedFields, editLocal, initSync, isDirty, markSaved, shallowEqual } from './form-sync'

const v = (name: string, color = 'red') => ({ name, color })

describe('form-sync', () => {
  it('starts clean', () => {
    expect(isDirty(initSync(v('a')))).toBe(false)
  })

  it('detects edits and reverting them', () => {
    let s = editLocal(initSync(v('a')), { name: 'b' })
    expect(isDirty(s)).toBe(true)
    s = editLocal(s, { name: 'a' })
    expect(isDirty(s)).toBe(false)
  })

  it('adopts a new server snapshot while clean', () => {
    const s = applyServer(initSync(v('a')), v('renamed'))
    expect(s.local).toEqual(v('renamed'))
    expect(isDirty(s)).toBe(false)
  })

  it('keeps user edits when dirty, but moves the base', () => {
    let s = editLocal(initSync(v('a')), { name: 'mine' })
    s = applyServer(s, v('theirs'))
    expect(s.local.name).toBe('mine')
    expect(s.base.name).toBe('theirs')
    expect(isDirty(s)).toBe(true)
  })

  it('is clean when the edit equals the new server value', () => {
    let s = editLocal(initSync(v('a')), { name: 'same' })
    s = applyServer(s, v('same'))
    expect(isDirty(s)).toBe(false)
  })

  it('returns the same state for an equal snapshot', () => {
    const s = initSync(v('a'))
    expect(applyServer(s, v('a'))).toBe(s)
  })

  it('markSaved cleans the form without needing the server echo', () => {
    let s = editLocal(initSync(v('a')), { name: 'b' })
    s = markSaved(s)
    expect(isDirty(s)).toBe(false)
    // stale refetch (same snapshot as before) must not revert the saved values
    s = applyServer(s, v('a'))
    expect(s.local.name).toBe('b')
  })

  it('markSaved with a snapshot keeps later edits dirty', () => {
    let s = editLocal(initSync(v('a')), { name: 'b' })
    const sent = s.local
    s = editLocal(s, { name: 'c' })
    s = markSaved(s, sent)
    expect(s.local.name).toBe('c')
    expect(isDirty(s)).toBe(true)
  })

  describe('per-field rebase', () => {
    const h = (name: string, timezone = 'America/New_York', duration = 60) => ({ name, timezone, duration })

    it("adopts another admin's change to a different field while keeping the user's edit", () => {
      let s = editLocal(initSync(h('Home')), { name: 'Our Home' })
      s = applyServer(s, h('Home', 'America/Chicago'))
      expect(s.local).toEqual(h('Our Home', 'America/Chicago'))
      expect(s.base).toEqual(h('Home', 'America/Chicago'))
      expect(isDirty(s)).toBe(true)
    })

    it('is clean again after reverting an edit following a rebase (Save disabled)', () => {
      let s = editLocal(initSync(h('Home')), { name: 'Our Home' })
      s = applyServer(s, h('Home', 'America/Chicago'))
      s = editLocal(s, { name: 'Home' })
      expect(isDirty(s)).toBe(false)
      expect(changedFields(s.base, s.local)).toEqual({})
    })

    it('payload contains only the changed keys', () => {
      let s = editLocal(initSync(h('Home')), { name: 'Our Home' })
      s = applyServer(s, h('Home', 'America/Chicago', 90))
      expect(changedFields(s.base, s.local)).toEqual({ name: 'Our Home' })
      s = editLocal(s, { duration: 30 })
      expect(changedFields(s.base, s.local)).toEqual({ name: 'Our Home', duration: 30 })
    })

    it("keeps the user's value and stays dirty when the same field changed concurrently", () => {
      let s = editLocal(initSync(h('Home')), { name: 'Mine' })
      s = applyServer(s, h('Theirs'))
      expect(s.local.name).toBe('Mine')
      expect(s.base.name).toBe('Theirs')
      expect(isDirty(s)).toBe(true)
      expect(changedFields(s.base, s.local)).toEqual({ name: 'Mine' })
    })

    it('markSaved with the sent fields keeps a mid-save server change in the base', () => {
      let s = editLocal(initSync(h('Home')), { name: 'Mine' })
      const sent = changedFields(s.base, s.local)
      s = applyServer(s, h('Home', 'America/Chicago'))
      s = markSaved(s, sent)
      expect(s.base).toEqual(h('Mine', 'America/Chicago'))
      expect(isDirty(s)).toBe(false)
    })
  })

  it('shallowEqual compares key sets and values', () => {
    expect(shallowEqual({ a: 1 }, { a: 1 })).toBe(true)
    expect(shallowEqual({ a: 1 }, { a: 2 })).toBe(false)
    expect(shallowEqual({ a: 1 }, { a: 1, b: 2 })).toBe(false)
  })
})
