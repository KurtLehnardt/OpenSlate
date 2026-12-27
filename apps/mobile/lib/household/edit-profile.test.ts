/**
 * Settings > Profile and "yourself" on a shared display (issue #498). The profile screen shows the current member,
 * which is the first member while nobody is chosen; the write itself decides whether that is free.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { runMigrations } from '../db/migrations'
import { openNodeDriver } from '../db/testing/node-driver'

vi.mock('expo-secure-store', () => ({ getItemAsync: async () => null, deleteItemAsync: async () => undefined }))

const { createRepos } = await import('../db/repos')
const { MEMBER_COLORS } = await import('../member-colors')
const { createUnlockWindow } = await import('../pin-guard')
const { saveDeviceMode } = await import('../device-mode-store')
const { selfMemberId, setCurrentMemberId } = await import('./current-member')
const { editProfile, profileNeedsAdmin } = await import('./edit-profile')

let db: ReturnType<typeof openNodeDriver>
let repos: ReturnType<typeof createRepos>
let hid: string
let mom: string
let bo: string
const [C0, C1, C2] = MEMBER_COLORS

beforeEach(async () => {
  db = openNodeDriver()
  await runMigrations(db)
  repos = createRepos(db)
  hid = (await repos.households.create({ name: 'Home' })).id
  mom = (await repos.members.create({ household_id: hid, name: 'Mom', color: C0, role: 'admin' })).id
  bo = (await repos.members.create({ household_id: hid, name: 'Bo', color: C2, role: 'child' })).id
})
afterEach(() => db.close())

const stored = (id: string) => repos.members.get(id)
const pinClosed = () => ({ isPad: false, isPinSet: async () => true, window: createUnlockWindow() })
const pinOpen = () => {
  const window = createUnlockWindow()
  window.grant()
  return { isPad: false, isPinSet: async () => true, window }
}
const noPin = () => ({ isPad: false, isPinSet: async () => false, window: createUnlockWindow() })
const all = { name: 'Mother', color: C1, avatar: '🦊' }
const changed = { name: 'Mother', color: C1, avatar_url: 'emoji:🦊' }
const untouched = { name: 'Mom', color: C0, avatar_url: null }

describe('a shared display with nobody chosen', () => {
  beforeEach(() => saveDeviceMode(db, 'shared'))

  it('with a PIN and the unlock window closed, the write is refused: name, colour and picture stay', async () => {
    for (const change of [{ name: 'Mother' }, { color: C1 }, { avatar: '🦊' }, { avatar: null }, all]) {
      await expect(editProfile(repos, db, { id: mom, ...change }, pinClosed())).rejects.toMatchObject({ code: 'denied' })
    }
    expect(await stored(mom)).toMatchObject(untouched)
  })

  it('with the unlock window open the write goes through', async () => {
    await editProfile(repos, db, { id: mom, ...all }, pinOpen())
    expect(await stored(mom)).toMatchObject(changed)
  })

  it('with no PIN the write goes through, as before', async () => {
    await editProfile(repos, db, { id: mom, ...all }, noPin())
    expect(await stored(mom)).toMatchObject(changed)
  })

  it('a chosen member who was removed counts as nobody', async () => {
    const gone = (await repos.members.create({ household_id: hid, name: 'Old', color: C0, role: 'member' })).id
    await setCurrentMemberId(db, gone)
    await repos.members.softDelete(gone)
    expect(await profileNeedsAdmin(repos, db, mom, false)).toBe(true)
    await expect(editProfile(repos, db, { id: mom, color: C1 }, pinClosed())).rejects.toMatchObject({ code: 'denied' })
  })

  it('profileNeedsAdmin says so, for the screen to ask first', async () => {
    expect(await profileNeedsAdmin(repos, db, mom, false)).toBe(true)
  })
})

describe('an existing install with no stored device mode', () => {
  beforeEach(() => db.run(`INSERT INTO kv (key, value) VALUES ('onboarding_complete', '1')`))

  it('an iPad counts as a shared display, before anything has migrated it', async () => {
    expect(await profileNeedsAdmin(repos, db, mom, true)).toBe(true)
    await expect(editProfile(repos, db, { id: mom, color: C1 }, { ...pinClosed(), isPad: true })).rejects.toMatchObject({ code: 'denied' })
    // Read only: the migration and its notice stay with the screens that show it.
    expect(await db.all(`SELECT key FROM kv WHERE key LIKE 'device.%'`)).toEqual([])
  })

  it('an iPhone counts as personal', async () => {
    expect(await profileNeedsAdmin(repos, db, mom, false)).toBe(false)
  })
})

describe('when the profile screen stays free', () => {
  it('a shared display where the member chose themselves (#96)', async () => {
    await saveDeviceMode(db, 'shared')
    await setCurrentMemberId(db, bo)
    expect(await profileNeedsAdmin(repos, db, bo, false)).toBe(false)
    await editProfile(repos, db, { id: bo, color: C1 }, pinClosed())
    expect((await stored(bo))!.color).toBe(C1)
  })

  it('on a personal device the profile of someone else than the chosen member takes admin access', async () => {
    await saveDeviceMode(db, 'personal')
    await setCurrentMemberId(db, bo)
    await expect(editProfile(repos, db, { id: mom, color: C1 }, pinClosed())).rejects.toMatchObject({ code: 'denied' })
    expect((await stored(mom))!.color).toBe(C0)
  })

  it('a personal device with nobody chosen, as before', async () => {
    await saveDeviceMode(db, 'personal')
    expect(await profileNeedsAdmin(repos, db, mom, false)).toBe(false)
    await editProfile(repos, db, { id: mom, ...all }, pinClosed())
    expect(await stored(mom)).toMatchObject(changed)
  })

  it('the name is checked like in the member sheet', async () => {
    await setCurrentMemberId(db, mom)
    await expect(editProfile(repos, db, { id: mom, name: 'a'.repeat(41) }, pinClosed())).rejects.toMatchObject({ code: 'invalid' })
    expect((await stored(mom))!.name).toBe('Mom')
  })
})

describe('selfMemberId: who "yourself" is', () => {
  it('the first-member fallback is nobody on a shared display only', () => {
    expect(selfMemberId('mom', false, 'shared')).toBeNull()
    expect(selfMemberId('mom', false, 'personal')).toBe('mom')
    expect(selfMemberId('mom', true, 'shared')).toBe('mom')
    expect(selfMemberId(undefined, true, 'personal')).toBeNull()
  })
})
