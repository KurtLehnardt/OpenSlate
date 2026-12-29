import { describe, expect, it, vi } from 'vitest'
import { nameWords } from '../ingredients/normalize'
import { lazyList, lazyMap, lazySet, once } from '../meal-planner/lazy'

// Counts the names of foods that are read. Use `vi.mock` here, not `vi.doMock` with `vi.doUnmock`:
// vitest 4.1.0 carries out the waiting ones in the order in which their file lookups end, so an
// earlier `doUnmock` can remove a later `doMock`, and then nothing is counted.
const counted = vi.hoisted(() => ({ read: 0 }))
vi.mock('../ingredients/normalize', async (original) => {
  const real = await original<typeof import('../ingredients/normalize')>()
  return { ...real, nameWords: (name: string) => (counted.read++, real.nameWords(name)) }
})

describe('tables that are made at the first use', () => {
  it('makes the value once, and tries again after an error', () => {
    let calls = 0
    const value = once(() => {
      calls++
      if (calls === 1) throw new Error('first')
      return undefined
    })
    expect(value).toThrow('first')
    expect([value(), value(), calls]).toEqual([undefined, undefined, 2])
  })

  it('answers like a set, a map and a list', () => {
    let made = 0
    const made1 = <T>(v: T): T => (made++, v)
    const set = lazySet(() => made1(['a', 'b', 'a']))
    const map = lazyMap(() => made1([['a', 1] as const]))
    const list = lazyList(() => made1([1, 2]))
    expect(made).toBe(0)
    expect([set.has('a'), set.has('c'), [...set], [...set]]).toEqual([true, false, ['a', 'b'], ['a', 'b']])
    expect([map.has('a'), map.get('a'), map.get('b'), [...map]]).toEqual([true, 1, undefined, [['a', 1]]])
    expect([[...list], [...list]]).toEqual([[1, 2], [1, 2]])
    expect(made).toBe(3)
  })

  // Loading the package once took 0.2 s in the app, because every list was prepared then.
  it('prepares no list of foods when the package is loaded', async () => {
    vi.resetModules()
    counted.read = 0
    const planner = await import('../meal-planner')
    expect(counted.read).toBeLessThan(10)
    expect(planner.unknownFoods(['mushrooms', 'blorf'])).toEqual(['blorf'])
    // Also shows that the counter is in place: without it, the line above the call passes for nothing.
    expect(counted.read).toBeGreaterThan(500)
  })
})

describe('reading plain words quickly', () => {
  it('gives the same words as reading letter by letter', () => {
    const texts = ['', ' ', 'milk', '  soy  milk ', '7up', 'eggs 2', 'a b c', 'x'.repeat(990), 'ab '.repeat(330)]
    // One word with an accent makes the whole text go through the slow way.
    for (const text of texts) expect(nameWords(text)).toEqual(nameWords(`é ${text}`).slice(1))
    // Both ways read the first 1000 letters only.
    expect(nameWords('x'.repeat(1001))).toEqual(['x'.repeat(1000)])
  })
})
