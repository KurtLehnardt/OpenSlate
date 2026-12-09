import { afterEach, describe, expect, it, vi } from 'vitest'
import { clearPendingDraft, hasPendingDraft, setPendingDraft, subscribePendingDraft, takePendingDraft } from './draft'
import { draftFromText } from './review'

afterEach(clearPendingDraft)

describe('pending draft store', () => {
  it('hands a draft over once', () => {
    const d = draftFromText('Soup\n\nIngredients\n1 cup water\n\nSteps\n1. Boil')
    setPendingDraft(d)
    expect(hasPendingDraft()).toBe(true)
    expect(takePendingDraft()).toBe(d)
    expect(takePendingDraft()).toBeNull()
    expect(hasPendingDraft()).toBe(false)
  })

  it('notifies subscribers until they unsubscribe', () => {
    const fn = vi.fn()
    const off = subscribePendingDraft(fn)
    setPendingDraft(draftFromText('x'))
    expect(fn).toHaveBeenCalledTimes(1)
    off()
    setPendingDraft(draftFromText('y'))
    expect(fn).toHaveBeenCalledTimes(1)
  })
})
