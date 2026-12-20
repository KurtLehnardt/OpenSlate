import { describe, expect, it, vi } from 'vitest'
import { guardRemove } from './discard-guard'

function run(state: { imported: boolean; saved: boolean }, answer?: 'discard' | 'keep') {
  const event = { preventDefault: vi.fn() }
  const discard = vi.fn()
  const confirm = vi.fn((go: () => void) => {
    if (answer === 'discard') go()
  })
  const held = guardRemove(state, event, confirm, discard)
  return { event, discard, confirm, held }
}

describe('guardRemove', () => {
  it('holds back leaving an unsaved import and asks', () => {
    const r = run({ imported: true, saved: false })
    expect(r.held).toBe(true)
    expect(r.event.preventDefault).toHaveBeenCalledTimes(1)
    expect(r.confirm).toHaveBeenCalledTimes(1)
    expect(r.discard).not.toHaveBeenCalled()
  })

  it('leaves only after the user confirms the discard', () => {
    expect(run({ imported: true, saved: false }, 'discard').discard).toHaveBeenCalledTimes(1)
    expect(run({ imported: true, saved: false }, 'keep').discard).not.toHaveBeenCalled()
  })

  it('does not interfere after Save or on a manual form', () => {
    for (const state of [
      { imported: true, saved: true },
      { imported: false, saved: false },
    ]) {
      const r = run(state)
      expect(r.held).toBe(false)
      expect(r.event.preventDefault).not.toHaveBeenCalled()
      expect(r.confirm).not.toHaveBeenCalled()
    }
  })
})
