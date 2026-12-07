import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { runMigrations } from '../lib/db/migrations'
import { openNodeDriver } from '../lib/db/testing/node-driver'

// kv.ts imports expo-secure-store (native); the theme code never touches it.
vi.mock('expo-secure-store', () => ({
  deleteItemAsync: async () => {},
  getItemAsync: async () => null,
}))

const { KV_KEYS, kvGet, kvSet } = await import('../lib/db/kv')
const { loadThemeMode, parseThemeMode, saveThemeMode, serializeThemeMode } = await import('./persistence')
const { DEFAULT_THEME_MODE, THEME_MODES } = await import('./themes')

describe('theme mode persistence (pure)', () => {
  it('round-trips every mode through serialize and parse', () => {
    for (const mode of THEME_MODES) expect(parseThemeMode(serializeThemeMode(mode))).toBe(mode)
  })

  it('falls back to the default for missing or unknown values', () => {
    for (const raw of [null, undefined, '', 'Dark', 'solarized', 'system', '{"mode":"dark"}']) {
      expect(parseThemeMode(raw)).toBe(DEFAULT_THEME_MODE)
    }
  })
})

describe('theme mode persistence (kv)', () => {
  let db: ReturnType<typeof openNodeDriver>
  beforeEach(async () => {
    db = openNodeDriver()
    await runMigrations(db)
  })
  afterEach(() => db.close())

  it('loads the default on a fresh database', async () => {
    expect(await loadThemeMode(db)).toBe(DEFAULT_THEME_MODE)
  })

  it('saves and loads every mode, overwriting the previous one', async () => {
    for (const mode of THEME_MODES) {
      await saveThemeMode(db, mode)
      expect(await kvGet(db, KV_KEYS.themeMode)).toBe(mode)
      expect(await loadThemeMode(db)).toBe(mode)
    }
    expect(await db.get(`SELECT count(*) AS n FROM kv WHERE key = 'theme_mode'`)).toEqual({ n: 1 })
  })

  it('ignores a corrupt stored value', async () => {
    await kvSet(db, KV_KEYS.themeMode, 'not-a-theme')
    expect(await loadThemeMode(db)).toBe(DEFAULT_THEME_MODE)
  })
})
