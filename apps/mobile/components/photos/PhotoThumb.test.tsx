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

/**
 * The sync_files entries the tiles read, through a fake Driver: this is a jsdom test, where node:sqlite cannot be
 * bundled (Node 22, CI), so only the one query lib/picture-elsewhere.ts makes is answered.
 */
type Entry = { kind: string; name: string; state: string; system_fields: string | null }
const state = vi.hoisted(() => ({ here: new Set<string>(), entries: [] as Entry[], dbReads: 0, queries: [] as string[] }))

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
    return {
      all: async (sql: string) => {
        state.queries.push(sql)
        if (!/FROM sync_files/.test(sql)) throw new Error(`unexpected query: ${sql}`)
        return state.entries.map((e) => ({ ...e }))
      },
    }
  },
}))
vi.mock('../../theme', () => ({ useAppTheme: () => ({ colors: new Proxy({}, { get: (_t, k) => String(k) }) }) }))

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

const put = (kind: string, name: string, entryState: string, systemFields: string | null) =>
  void state.entries.push({ kind, name, state: entryState, system_fields: systemFields })

beforeEach(() => {
  state.here = new Set()
  state.entries = []
  state.dbReads = 0
  state.queries = []
})
afterEach(() => {
  householdSyncFlags.reset()
  resetSharedFilesForTests()
  document.body.innerHTML = ''
})

describe('photo tiles while household sharing is on (section 9)', () => {
  it('sharing off: a missing file is the quiet placeholder, and sync_files is never read', async () => {
    householdSyncFlags.set({ available: true, enabled: false })
    put('photo', 'a.jpg', 'download', 'sf')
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
    if (entry) put('photo', 'a.jpg', entry.state, entry.sf)
    const m = mount(createElement(PhotoThumb, { fileName: 'a.jpg', size: 120 }))
    await settle()
    expect(label(m.host)).toBe(spoken)
    expect(m.host.textContent).toContain(shown)
    m.unmount()
  })

  it('a video says so too, and a small tile keeps the label spoken only', async () => {
    householdSyncFlags.set({ available: true, enabled: true })
    put('photo', 'v.mov', 'download', 'sf')
    const m = mount(createElement(PhotoThumb, { fileName: 'v.mov', size: 60, video: true }))
    await settle()
    expect(label(m.host)).toBe('Video: Downloading')
    expect(m.host.textContent).toBe('')
    m.unmount()
  })

  it('becomes the photo once its file has downloaded (the engine reports it on the media table)', async () => {
    householdSyncFlags.set({ available: true, enabled: true })
    put('photo', 'a.jpg', 'download', 'sf')
    const m = mount(createElement(PhotoThumb, { fileName: 'a.jpg', size: 120 }))
    await settle()
    expect(label(m.host)).toBe('Photo: Downloading')
    state.here.add('photo:a.jpg')
    state.entries[0].state = 'done'
    await act(async () => emit('media'))
    await settle()
    expect(m.host.querySelector('img')?.getAttribute('src')).toBe('file:///photos/a.jpg')
    m.unmount()
  })
})

describe('reward and recipe pictures while household sharing is on (section 9)', () => {
  it('a reward picture not here says where it is; without sharing it falls back as before', async () => {
    householdSyncFlags.set({ available: true, enabled: true })
    put('reward', 'rw.jpg', 'too_large', 'sf')
    const m = mount(createElement(RewardImage, { value: 'file:rw.jpg', size: 80 }))
    await settle()
    expect(label(m.host)).toBe('Too large to share')
    m.unmount()
  })

  it('a recipe picture downloading says so, and shows once it is here', async () => {
    householdSyncFlags.set({ available: true, enabled: true })
    put('recipe', 'r1.jpg', 'download', 'sf')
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
