import { promisify } from 'node:util'
import { describe, expect, it } from 'vitest'

// The guard (a setup file, lib/testing/leak-guard.ts) wraps the global timers. These are the things it must not break.
describe('leak guard timer wrappers', () => {
  it('keeps util.promisify(setTimeout) working', async () => {
    expect(typeof promisify(setTimeout)).toBe('function')
    await promisify(setTimeout)(1)
  })

  it('lets a timer be cleared by its number', () => {
    const t = setTimeout(() => {}, 1000)
    clearTimeout(Number(t))
  })

  it('lets an interval be cleared by its handle', () => {
    const t = setInterval(() => {}, 1000)
    clearInterval(t)
  })

  it('lets a 0 ms one-shot fire after the test (the db bus flush)', () => {
    setTimeout(() => {}, 0)
  })
})
