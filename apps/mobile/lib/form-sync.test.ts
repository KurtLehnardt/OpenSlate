import { describe, expect, it } from 'vitest'
import { applyServer, editLocal, initSync, isDirty, markSaved, shallowEqual } from './form-sync'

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

  it('shallowEqual compares key sets and values', () => {
    expect(shallowEqual({ a: 1 }, { a: 1 })).toBe(true)
    expect(shallowEqual({ a: 1 }, { a: 2 })).toBe(false)
    expect(shallowEqual({ a: 1 }, { a: 1, b: 2 })).toBe(false)
  })
})
