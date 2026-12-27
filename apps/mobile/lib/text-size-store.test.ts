/** Text size and spacing in kv: saved, read back, and carried by a backup to another device. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { runMigrations } from './db/migrations'
import { openNodeDriver } from './db/testing/node-driver'
import { createRepos } from './db/repos'
import { completeOnboarding } from './onboarding/setup'
import { DEFAULT_TEXT_DISPLAY, type TextDisplay } from './text-size'

// kv.ts imports expo-secure-store (native); these settings never touch it.
vi.mock('expo-secure-store', () => ({
  deleteItemAsync: async () => {},
  getItemAsync: async () => null,
}))

const { KV_KEYS, kvGet, kvSet } = await import('./db/kv')
const { exportJson, importBackup } = await import('./db/backup')
const { loadTextDisplay, saveTextDisplay } = await import('./text-size-store')

const input = { householdName: 'Home', timezone: 'America/New_York', members: [{ name: 'Robin', color: '#4F46E5', role: 'admin' as const }] }
const chosen: TextDisplay = { textSize: 'xlarge', spacing: 'roomy' }

let db: ReturnType<typeof openNodeDriver>
beforeEach(async () => {
  db = openNodeDriver()
  await runMigrations(db)
  await completeOnboarding(createRepos(db), db, input)
})
afterEach(() => db.close())

describe('text size and spacing (kv)', () => {
  it('is normal and compact until something is saved', async () => {
    expect(await loadTextDisplay(db)).toEqual(DEFAULT_TEXT_DISPLAY)
  })

  it('saves and loads it back', async () => {
    await saveTextDisplay(db, chosen)
    expect(await loadTextDisplay(db)).toEqual(chosen)
    await saveTextDisplay(db, { ...chosen, textSize: 'large' })
    expect(await loadTextDisplay(db)).toEqual({ textSize: 'large', spacing: 'roomy' })
  })

  it('a junk stored value reads as the default, and junk is never stored', async () => {
    await kvSet(db, KV_KEYS.textDisplay, 'banana')
    expect(await loadTextDisplay(db)).toEqual(DEFAULT_TEXT_DISPLAY)
    await saveTextDisplay(db, { textSize: 'huge', spacing: 'roomy', extra: 1 } as never)
    expect(await kvGet(db, KV_KEYS.textDisplay)).toBe('{"textSize":"normal","spacing":"roomy"}')
  })

  it('travels with a backup: a restore on another device brings the choice', async () => {
    await saveTextDisplay(db, chosen)
    const backup = await exportJson(db)
    const other = openNodeDriver()
    try {
      await runMigrations(other)
      await saveTextDisplay(other, { textSize: 'large', spacing: 'compact' })
      await importBackup(other, backup)
      expect(await loadTextDisplay(other)).toEqual(chosen)
    } finally {
      other.close()
    }
  })

  it('a restore of a backup without the choice goes back to the default', async () => {
    const before = await exportJson(db)
    await saveTextDisplay(db, chosen)
    await importBackup(db, before)
    expect(await loadTextDisplay(db)).toEqual(DEFAULT_TEXT_DISPLAY)
  })
})
