import { describe, expect, it, vi } from 'vitest'
import { customPlanInput, planAndClose, recipePlanInput } from './meal-picker'

const slot = { date: '2026-12-07', mealType: 'dinner' as const }

describe('recipePlanInput / customPlanInput', () => {
  it('plans the tapped recipe for the picked date and slot', () => {
    expect(recipePlanInput(slot, { id: 'r1', title: 'Pasta' })).toEqual({
      date: '2026-12-07', mealType: 'dinner', title: 'Pasta', recipeId: 'r1',
    })
  })

  it('trims a custom title and rejects a blank one', () => {
    expect(customPlanInput(slot, '  Takeout ')).toEqual({ date: '2026-12-07', mealType: 'dinner', title: 'Takeout' })
    expect(customPlanInput(slot, '   ')).toBeNull()
  })
})

describe('planAndClose', () => {
  it('plans once, then closes the picker', async () => {
    const order: string[] = []
    const out = await planAndClose({ current: false }, async () => { order.push('plan') }, () => order.push('close'))
    expect(out).toBe('planned')
    expect(order).toEqual(['plan', 'close'])
  })

  it('keeps the picker open when saving fails, and allows a retry', async () => {
    const guard = { current: false }
    const close = vi.fn()
    expect(await planAndClose(guard, async () => { throw new Error('db') }, close)).toBe('failed')
    expect(close).not.toHaveBeenCalled()
    expect(guard.current).toBe(false)
    expect(await planAndClose(guard, async () => undefined, close)).toBe('planned')
    expect(close).toHaveBeenCalledTimes(1)
  })

  it('ignores a second tap while the first save is in flight', async () => {
    const guard = { current: false }
    const close = vi.fn()
    let release!: () => void
    const plan = vi.fn(() => new Promise<void>((r) => { release = r }))
    const first = planAndClose(guard, plan, close)
    expect(await planAndClose(guard, plan, close)).toBe('busy')
    release()
    expect(await first).toBe('planned')
    expect(plan).toHaveBeenCalledTimes(1)
    expect(close).toHaveBeenCalledTimes(1)
  })
})
