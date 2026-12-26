import { afterEach, describe, expect, it, vi } from 'vitest'
import { Family } from './testing/family/family'

vi.mock('expo-secure-store', () => import('./testing/family/keychain'))
vi.mock('../db/expo-driver', () => ({
  openExpoDriver: async () => {
    throw new Error('a simulated device opens its own database')
  },
}))

let family: Family | null = null
afterEach(() => {
  family?.dispose()
  family = null
})
const setDate = (ms: number | null) => void (ms === null ? vi.useRealTimers() : vi.setSystemTime(ms))

describe('setup', () => {
  it('three devices share one household', async () => {
    const t0 = performance.now()
    const f = (family = await Family.sharing({ setDate }))
    process.stdout.write(f.story()+"\n"); console.log(performance.now() - t0, f.house.ck.calls.length)
    await f.everybodyBack()
    expect(await f.faults()).toEqual([])
    console.log(performance.now() - t0)
  })
})
