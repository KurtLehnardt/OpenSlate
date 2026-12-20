import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { runMigrations } from './db/migrations'
import { openNodeDriver } from './db/testing/node-driver'
import { DEFAULT_TIME_BLOCK_BOUNDS } from './time-blocks'

vi.mock('react-native-get-random-values', () => ({}))
vi.mock('expo-secure-store', () => ({
  deleteItemAsync: async () => undefined,
  getItemAsync: async () => null,
  setItemAsync: async () => undefined,
}))

const { loadTimeBlockBounds, saveTimeBlockBounds } = await import('./time-block-store')
const { KV_KEYS, kvGet, kvSet } = await import('./db/kv')

let db: ReturnType<typeof openNodeDriver>
beforeEach(async () => {
  db = openNodeDriver()
  await runMigrations(db)
})
afterEach(() => db.close())

describe('time block store', () => {
  it('reads the defaults until something is saved, then what was saved', async () => {
    expect(await loadTimeBlockBounds(db)).toEqual(DEFAULT_TIME_BLOCK_BOUNDS)
    expect(await saveTimeBlockBounds(db, { afternoon: '11:30', evening: '18:00' })).toEqual({ afternoon: '11:30', evening: '18:00' })
    expect(await loadTimeBlockBounds(db)).toEqual({ afternoon: '11:30', evening: '18:00' })
    expect(await kvGet(db, KV_KEYS.taskTimeBlocks)).toBe('{"afternoon":"11:30","evening":"18:00"}')
  })

  it('never stores or returns junk', async () => {
    expect(await saveTimeBlockBounds(db, { afternoon: '19:00', evening: '18:00' })).toEqual(DEFAULT_TIME_BLOCK_BOUNDS)
    await kvSet(db, KV_KEYS.taskTimeBlocks, '{oops')
    expect(await loadTimeBlockBounds(db)).toEqual(DEFAULT_TIME_BLOCK_BOUNDS)
  })
})
