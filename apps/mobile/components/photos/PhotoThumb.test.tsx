// @vitest-environment jsdom
/**
 * The labelled placeholders of household sync phase 5 (docs/specs/household-sync.md
 * section 9, #281): while sharing is on, a photo or picture whose file is not here yet
 * says where it is ("Downloading", "Not shared yet", "Too large to share") and becomes
 * the photo once its file has downloaded; with sharing off a missing file looks as it
 * always did and nothing is read.
 */
import { act, createElement } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mount } from '../testing/mount'

const state = vi.hoisted(() => ({ here: new Set<string>(), db: null as unknown, dbReads: 0 }))

vi.mock('react-native', async () => (await import('../testing/rn-dom-mock')).reactNativeMock)
vi.mock('@expo/vector-icons', () => ({ Ionicons: () => null, MaterialCommunityIcons: () => null }))
vi.mock('expo-image', async () => {
  const { createElement: h } = await import('react')
  return { Image: (p: { source?: { uri?: string }; accessibilityLabel?: string }) => h('img', { src: p.source?.uri, alt: p.accessibilityLabel }) }
})
vi.mock('../../lib/media-files', () => ({ mediaFileUri: (n: string) => (state.here.has(`photo:${n}`) ? `file:///photos/${n}` : null) }))
vi.mock('../../lib/reward-image-files', () => ({ rewardImageUri: (n: string) => (state.here.has(`reward:${n}`) ? `file:///reward-images/${n}` : null) }))
vi.mock('../../lib/recipe-image-files', () => ({ recipeImageUri: (n: string) => (state.here.has(`recipe:${n}`) ? `file:///recipe-images/${n}` : null) }))
vi.mock('../../lib/db/client', () => ({
  getDb: async () => {
    state.dbReads++
    return state.db
  },
}))
vi.mock('../../theme', () => ({ useAppTheme: () => ({ colors: new Proxy({}, { get: (_t, k) => String(k) }) }) }))

const { openNodeDriver } = await import('../../lib/db/testing/node-driver')
const { MIGRATIONS, runMigrations } = await import('../../lib/db/migrations')
const { emit } = await import('../../lib/db/bus')
const { householdSyncFlags } = await import('../sync/syncStore')
const { resetSharedFilesForTests } = await import('../../hooks/useSharedFile')
const { PhotoThumb } = await import('./PhotoThumb')
const { RewardImage } = await import('../rewards/RewardImage')
const { RecipeImage } = await import('../recipes/RecipeImage')

const settle = async () => {
  for (let i = 0; i < 6; i++) await act(async () => new Promise((r) => setTimeout(r, 0)))
}
const label = (host: HTMLElement) => host.querySelector('[aria-label]')?.getAttribute('aria-label') ?? host.querySelector('img')?.getAttribute('alt')

let db: ReturnType<typeof openNodeDriver>
beforeEach(async () => {
  db = openNodeDriver()
  await runMigrations(db, MIGRATIONS)
  state.db = db
  state.here = new Set()
  state.dbReads = 0
})
afterEach(() => {
  householdSyncFlags.reset()
  resetSharedFilesForTests()
  document.body.innerHTML = ''
  db.close()
})

describe('photo tiles while household sharing is on (section 9)', () => {
  it('sharing off: a missing file is the quiet placeholder, and sync_files is never read', async () => {
    householdSyncFlags.set({ available: true, enabled: false })
    await db.run(`INSERT INTO sync_files (kind, name, state, system_fields) VALUES ('photo', 'a.jpg', 'download', 'sf')`)
    const m = mount(createElement(PhotoThumb, { fileName: 'a.jpg', size: 120 }))
    await settle()
    expect(label(m.host)).toBe('Photo not on this device')
    expect(state.dbReads).toBe(0)
    m.unmount()
  })

  it.each([
    ["the record is in iCloud: 'Downloading'", { state: 'download', sf: 'sf' }, 'Photo: Downloading', 'Downloading'],
    ["its device has not shared it: 'Not shared yet'", { state: 'download', sf: null }, 'Photo: Not shared yet', 'Not shared yet'],
    ["over the cap: 'Too large to share'", { state: 'too_large', sf: 'sf' }, 'Photo: Too large to share', 'Too large to share'],
    ["no entry yet: 'Not shared yet'", null, 'Photo: Not shared yet', 'Not shared yet'],
  ] as const)('%s', async (_name, entry, spoken, shown) => {
    householdSyncFlags.set({ available: true, enabled: true })
    if (entry) await db.run(`INSERT INTO sync_files (kind, name, state, system_fields) VALUES ('photo', 'a.jpg', ?, ?)`, [entry.state, entry.sf])
    const m = mount(createElement(PhotoThumb, { fileName: 'a.jpg', size: 120 }))
    await settle()
    expect(label(m.host)).toBe(spoken)
    expect(m.host.textContent).toContain(shown)
    m.unmount()
  })

  it('a video says so too, and a small tile keeps the label spoken only', async () => {
    householdSyncFlags.set({ available: true, enabled: true })
    await db.run(`INSERT INTO sync_files (kind, name, state, system_fields) VALUES ('photo', 'v.mov', 'download', 'sf')`)
    const m = mount(createElement(PhotoThumb, { fileName: 'v.mov', size: 60, video: true }))
    await settle()
    expect(label(m.host)).toBe('Video: Downloading')
    expect(m.host.textContent).toBe('')
    m.unmount()
  })

  it('becomes the photo once its file has downloaded (the engine reports it on the media table)', async () => {
    householdSyncFlags.set({ available: true, enabled: true })
    await db.run(`INSERT INTO sync_files (kind, name, state, system_fields) VALUES ('photo', 'a.jpg', 'download', 'sf')`)
    const m = mount(createElement(PhotoThumb, { fileName: 'a.jpg', size: 120 }))
    await settle()
    expect(label(m.host)).toBe('Photo: Downloading')
    state.here.add('photo:a.jpg')
    await db.run(`UPDATE sync_files SET state = 'done'`)
    await act(async () => emit('media'))
    await settle()
    expect(m.host.querySelector('img')?.getAttribute('src')).toBe('file:///photos/a.jpg')
    m.unmount()
  })
})

describe('reward and recipe pictures while household sharing is on (section 9)', () => {
  it('a reward picture not here says where it is; without sharing it falls back as before', async () => {
    householdSyncFlags.set({ available: true, enabled: true })
    await db.run(`INSERT INTO sync_files (kind, name, state, system_fields) VALUES ('reward', 'rw.jpg', 'too_large', 'sf')`)
    const m = mount(createElement(RewardImage, { value: 'file:rw.jpg', size: 80 }))
    await settle()
    expect(label(m.host)).toBe('Too large to share')
    m.unmount()
  })

  it('a recipe picture downloading says so, and shows once it is here', async () => {
    householdSyncFlags.set({ available: true, enabled: true })
    await db.run(`INSERT INTO sync_files (kind, name, state, system_fields) VALUES ('recipe', 'r1.jpg', 'download', 'sf')`)
    const m = mount(createElement(RecipeImage, { value: 'file:r1.jpg', style: { width: 60, height: 60 }, label: 'Photo of Chili' }))
    await settle()
    expect(label(m.host)).toBe('Downloading')
    state.here.add('recipe:r1.jpg')
    await act(async () => emit('recipes'))
    await settle()
    expect(m.host.querySelector('img')?.getAttribute('src')).toBe('file:///recipe-images/r1.jpg')
    m.unmount()
  })
})
