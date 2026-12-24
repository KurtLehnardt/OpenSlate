import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { runMigrations } from '../db/migrations'
import { openNodeDriver } from '../db/testing/node-driver'

// kv.ts imports expo-secure-store (native); the screensaver settings never touch it.
vi.mock('expo-secure-store', () => ({
  deleteItemAsync: async () => {},
  getItemAsync: async () => null,
}))

const { KV_KEYS, kvGet, kvSet } = await import('../db/kv')
const { BACKUP_KV_KEYS } = await import('../db/backup')
const { loadScreensaverSettings, patchScreensaverSettings, refreshLibraryAlbumTitles } = await import('./persist')
const { SCREENSAVER_DEFAULTS } = await import('./settings')

describe('screensaver settings (kv)', () => {
  let db: ReturnType<typeof openNodeDriver>
  beforeEach(async () => {
    db = openNodeDriver()
    await runMigrations(db)
  })
  afterEach(() => db.close())

  it('starts with the defaults', async () => {
    expect(await loadScreensaverSettings(db)).toEqual(SCREENSAVER_DEFAULTS)
  })

  it('saves a patch and loads it back', async () => {
    const saved = await patchScreensaverSettings(db, { enabled: true, idleMinutes: 10 })
    expect(saved).toEqual({ ...SCREENSAVER_DEFAULTS, enabled: true, idleMinutes: 10 })
    expect(await loadScreensaverSettings(db)).toEqual(saved)
  })

  it('two quick patches both land (each reads what is stored)', async () => {
    await Promise.all([patchScreensaverSettings(db, { enabled: true }), patchScreensaverSettings(db, { idleMinutes: 30 })])
    expect(await loadScreensaverSettings(db)).toMatchObject({ enabled: true, idleMinutes: 30 })
  })

  it('an invalid patch is stored as a valid value', async () => {
    await patchScreensaverSettings(db, { idleMinutes: 7 })
    expect(JSON.parse((await kvGet(db, KV_KEYS.screensaverSettings))!).idleMinutes).toBe(5)
  })

  it('corrupt stored text reads as defaults and the next save repairs it', async () => {
    await kvSet(db, KV_KEYS.screensaverSettings, '{oops')
    expect(await loadScreensaverSettings(db)).toEqual(SCREENSAVER_DEFAULTS)
    await patchScreensaverSettings(db, { enabled: true })
    expect(await loadScreensaverSettings(db)).toEqual({ ...SCREENSAVER_DEFAULTS, enabled: true })
  })

  it('saves the clock look with the other settings, in the same key, clamped', async () => {
    const saved = await patchScreensaverSettings(db, { clockPosition: 'bottom-left', clockScalePercent: 150, clockTextTransparency: 100 })
    expect(saved).toMatchObject({ clockPosition: 'bottom-left', clockScalePercent: 150, clockTextTransparency: 80 })
    expect(await loadScreensaverSettings(db)).toEqual(saved)
    expect(JSON.parse((await kvGet(db, KV_KEYS.screensaverSettings))!)).toMatchObject({ clockPosition: 'bottom-left', clockTextTransparency: 80 })
  })

  it('an install saved before the clock look existed reads with the old look', async () => {
    await kvSet(db, KV_KEYS.screensaverSettings, JSON.stringify({ enabled: true, idleMinutes: 10, source: 'photos' }))
    expect(await loadScreensaverSettings(db)).toEqual({ ...SCREENSAVER_DEFAULTS, enabled: true, idleMinutes: 10, source: 'photos' })
  })

  it('saves photo motion, transition and video sound in the same key, and an old install reads them as today', async () => {
    const saved = await patchScreensaverSettings(db, { photoMotion: 'ken-burns', photoTransition: 'cut', videosMuted: false })
    expect(saved).toMatchObject({ photoMotion: 'ken-burns', photoTransition: 'cut', videosMuted: false })
    expect(await loadScreensaverSettings(db)).toEqual(saved)
    await kvSet(db, KV_KEYS.screensaverSettings, JSON.stringify({ enabled: true, source: 'photos', clockShadow: 'off' }))
    expect(await loadScreensaverSettings(db)).toMatchObject({ photoMotion: 'none', photoTransition: 'crossfade', videosMuted: true })
  })

  it('is a device preference: not carried by backups', () => {
    expect((BACKUP_KV_KEYS as readonly string[]).includes(KV_KEYS.screensaverSettings)).toBe(false)
  })
})

describe('refreshLibraryAlbumTitles (albums renamed in Photos)', () => {
  let db: ReturnType<typeof openNodeDriver>
  const ref = (id: string, title: string) => ({ kind: 'library' as const, id, title, type: 'album' as const })
  beforeEach(async () => {
    db = openNodeDriver()
    await runMigrations(db)
  })
  afterEach(() => db.close())

  it('replaces the titles by id and keeps everything else', async () => {
    await patchScreensaverSettings(db, { enabled: true, libraryAlbums: [ref('a', 'Summer'), ref('b', 'Kids')] })
    expect(await refreshLibraryAlbumTitles(db, { a: 'Summer 2026', gone: 'x' })).toBe(true)
    expect(await loadScreensaverSettings(db)).toMatchObject({ enabled: true, libraryAlbums: [ref('a', 'Summer 2026'), ref('b', 'Kids')] })
  })

  it('writes nothing when no stored title changes (an album removed meanwhile is not brought back)', async () => {
    await patchScreensaverSettings(db, { libraryAlbums: [ref('b', 'Kids')] })
    const before = await kvGet(db, KV_KEYS.screensaverSettings)
    expect(await refreshLibraryAlbumTitles(db, { a: 'Summer 2026', b: 'Kids' })).toBe(false)
    expect(await kvGet(db, KV_KEYS.screensaverSettings)).toBe(before)
  })
})
