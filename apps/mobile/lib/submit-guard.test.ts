import { describe, expect, it, vi } from 'vitest'
import { createSubmitGuard } from './submit-guard'

describe('createSubmitGuard', () => {
  it('a second submit while the first is awaiting (e.g. the PIN-window check) does nothing', async () => {
    const g = createSubmitGuard()
    let release!: () => void
    const save = vi.fn(() => new Promise<void>((r) => (release = r)))
    const first = g.run(save)
    expect(g.busy).toBe(true) // taken synchronously, before any await
    expect(await g.run(save)).toBeUndefined()
    expect(save).toHaveBeenCalledTimes(1)
    release()
    await first
    expect(g.busy).toBe(false)
  })

  it('is released after an early return, a failure and a success', async () => {
    const g = createSubmitGuard()
    expect(await g.run(async () => undefined)).toBeUndefined() // early return
    expect(g.busy).toBe(false)
    await expect(g.run(async () => Promise.reject(new Error('save failed')))).rejects.toThrow('save failed')
    expect(g.busy).toBe(false)
    expect(await g.run(async () => 42)).toBe(42)
    expect(g.busy).toBe(false)
  })
})
