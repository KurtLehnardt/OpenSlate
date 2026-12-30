/** What "Plan it" says on Meals and on Today (docs/specs/recipe-ideas.md 5.1). */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { MealRecord } from '../db/rows'
import { planAndTell, type PlanAndTell } from './plan-toast'

vi.mock('../logger', () => ({ logError: () => {} }))

const meal = { id: 'm' } as MealRecord
let toasts: Parameters<PlanAndTell['showToast']>[0][] = []
let closed = 0

const tell = (more: Partial<PlanAndTell> = {}) =>
  planAndTell({
    idea: { recipeId: 'r', title: 'Beef stew' },
    when: 'today',
    dinnerName: 'Dinner',
    plan: async () => ({ outcome: 'planned', meal }),
    undo: async () => true,
    showToast: (t) => void toasts.push(t),
    done: () => void closed++,
    ...more,
  })
const settled = () => new Promise((r) => setTimeout(r, 0))

beforeEach(() => {
  toasts = []
  closed = 0
})

describe('planAndTell', () => {
  it('says what was planned, and Undo takes back that meal', async () => {
    const undone: MealRecord[] = []
    await tell({ undo: async (m) => (undone.push(m), true) })
    expect([closed, toasts.map((t) => t.text)]).toEqual([1, ['Beef stew is planned for tonight.']])
    toasts[0]!.undo!()
    await settled()
    expect(undone).toEqual([meal])
    expect(toasts[1]!.text).toBe('Beef stew is not planned any more.')
  })

  it('takes back once for a double tap on Undo', async () => {
    let undone = 0
    await tell({ undo: async () => ++undone === 1 })
    toasts[0]!.undo!()
    toasts[0]!.undo!()
    await settled()
    expect([undone, toasts.map((t) => t.text).slice(1)]).toEqual([1, ['Beef stew is not planned any more.']])
  })

  it.each([
    ['a dinner changed since stays', async () => false, 'This dinner was changed since, so it stays.'],
    ['a failed undo is said', async () => Promise.reject(new Error('no')), 'Could not undo. Please try again.'],
  ])('%s', async (_, undo, text) => {
    await tell({ undo })
    toasts[0]!.undo!()
    await settled()
    expect(toasts[1]!.text).toBe(text)
  })

  it('says why nothing was planned, without Undo', async () => {
    await tell({ plan: async () => ({ outcome: 'taken' }) })
    expect(toasts).toEqual([{ text: 'Dinner for tonight is planned already.' }])
    expect(closed).toBe(1)
  })

  it('says when it could not be saved', async () => {
    await tell({ plan: async () => Promise.reject(new Error('disk')) })
    expect([closed, toasts]).toEqual([1, [{ text: 'Could not save the meal. Please try again.' }]])
  })

  it('says nothing for a second tap while the first is at work', async () => {
    await tell({ plan: async () => ({ outcome: 'busy' }) })
    expect([closed, toasts]).toEqual([0, []])
  })
})
