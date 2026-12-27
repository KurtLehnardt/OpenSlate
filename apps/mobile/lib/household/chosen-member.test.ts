/**
 * Which profile a person tapped on this device (issue #498). current_member_id is also written by the onboarding
 * wizard and travels in a backup, so a shared display counts a member as "yourself" only when a person tapped them
 * here: kv tapped_member_id, this device's own, never in a backup.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { runMigrations } from '../db/migrations'
import { openNodeDriver } from '../db/testing/node-driver'

const secure = vi.hoisted(() => new Map<string, string>())
vi.mock('expo-secure-store', () => ({
  getItemAsync: async (key: string) => secure.get(key) ?? null,
  setItemAsync: async (key: string, value: string) => void secure.set(key, value),
  deleteItemAsync: async (key: string) => void secure.delete(key),
}))

const { createRepos } = await import('../db/repos')
const { KV_KEYS, kvGet } = await import('../db/kv')
const { eraseAll, exportJson, importBackup } = await import('../db/backup')
const { saveDeviceMode } = await import('../device-mode-store')
const { completeOnboarding } = await import('../onboarding/setup')
const { createUnlockWindow } = await import('../pin-guard')
const { MEMBER_COLORS } = await import('../member-colors')
const { readSelfMemberId, selfMemberId, setCurrentMemberId } = await import('./current-member')
const { editProfile } = await import('./edit-profile')

type Device = { db: ReturnType<typeof openNodeDriver>; repos: ReturnType<typeof createRepos> }
const open: Device[] = []

async function device(): Promise<Device> {
  const db = openNodeDriver()
  await runMigrations(db)
  const d = { db, repos: createRepos(db) }
  open.push(d)
  return d
}

/** A device that went through the wizard: Mom (admin) and Bo, nobody ever tapped. */
async function fromWizard(mode: 'shared' | 'personal' = 'shared') {
  const d = await device()
  const saved = await completeOnboarding(
    d.repos,
    d.db,
    { householdName: 'Home', timezone: 'America/New_York', members: [{ name: 'Mom', role: 'admin', color: MEMBER_COLORS[0]! }, { name: 'Bo', role: 'child', color: MEMBER_COLORS[2]! }] },
    mode
  )
  const [mom, bo] = saved.members
  return { ...d, mom: mom!.id, bo: bo!.id }
}

const self = async (d: Device, current: string) => readSelfMemberId(d.db, current, { isPad: true })
const tapped = (d: Device) => kvGet(d.db, KV_KEYS.tappedMemberId)

beforeEach(() => secure.clear())
afterEach(() => {
  for (const d of open.splice(0)) d.db.close()
})

describe('the wizard', () => {
  it('stores a current member, and nobody as tapped: on a shared display that is nobody', async () => {
    const w = await fromWizard()
    expect(await kvGet(w.db, KV_KEYS.currentMemberId)).toBe(w.mom)
    expect(await tapped(w)).toBeNull()
    expect(await self(w, w.mom)).toBeNull()
    await expect(editProfile(w.repos, w.db, { id: w.mom, name: 'Hacked' }, { isPad: true, isPinSet: async () => true, window: createUnlockWindow() })).rejects.toMatchObject({ code: 'denied' })
  })

  it('on a personal device the current member stays yourself', async () => {
    const w = await fromWizard('personal')
    expect(await self(w, w.mom)).toBe(w.mom)
  })
})

describe('a tap', () => {
  it('on the member who is already current makes them yourself', async () => {
    const w = await fromWizard()
    expect(await setCurrentMemberId(w.db, w.mom)).toBe(true)
    expect(await tapped(w)).toBe(w.mom)
    expect(await self(w, w.mom)).toBe(w.mom)
  })

  it('counts only while that member is the current one: removed, the fallback is nobody', async () => {
    const w = await fromWizard()
    await setCurrentMemberId(w.db, w.bo)
    await w.repos.members.softDelete(w.bo)
    expect(await self(w, w.mom)).toBeNull()
  })

  it('selfMemberId', () => {
    expect(selfMemberId('mom', 'mom', 'shared')).toBe('mom')
    expect(selfMemberId('mom', 'bo', 'shared')).toBeNull()
    expect(selfMemberId('mom', null, 'shared')).toBeNull()
    expect(selfMemberId('mom', null, 'personal')).toBe('mom')
    expect(selfMemberId(undefined, null, 'personal')).toBeNull()
  })
})

describe('switching the device to shared display', () => {
  it('forgets who was tapped; saving the same mode again, or personal, keeps it', async () => {
    const w = await fromWizard('personal')
    await setCurrentMemberId(w.db, w.mom)
    await saveDeviceMode(w.db, 'personal')
    expect(await tapped(w)).toBe(w.mom)
    await saveDeviceMode(w.db, 'shared')
    expect(await tapped(w)).toBeNull()
    expect(await self(w, w.mom)).toBeNull()

    await setCurrentMemberId(w.db, w.mom)
    await saveDeviceMode(w.db, 'shared')
    expect(await tapped(w)).toBe(w.mom)
  })
})

describe('backup, restore and erase', () => {
  it('a backup does not carry who was tapped', async () => {
    const w = await fromWizard()
    await setCurrentMemberId(w.db, w.mom)
    const file = await exportJson(w.db)
    expect(file.tables.kv!.map((r) => r.key)).toContain(KV_KEYS.currentMemberId)
    expect(file.tables.kv!.map((r) => r.key)).not.toContain(KV_KEYS.tappedMemberId)
  })

  it("a phone's backup restored on a wall iPad makes nobody yourself, also for the member tapped there before", async () => {
    const wall = await fromWizard()
    await setCurrentMemberId(wall.db, wall.mom)
    // The phone holds the same household (it was restored from this iPad once), with Mom current.
    const phone = await device()
    await importBackup(phone.db, await exportJson(wall.db))
    await saveDeviceMode(phone.db, 'personal')
    await setCurrentMemberId(phone.db, wall.mom)

    await importBackup(wall.db, await exportJson(phone.db))
    expect(await kvGet(wall.db, KV_KEYS.currentMemberId)).toBe(wall.mom)
    expect(await tapped(wall)).toBeNull()
    expect(await self(wall, wall.mom)).toBeNull()
  })

  it('erase forgets it', async () => {
    const w = await fromWizard()
    await setCurrentMemberId(w.db, w.mom)
    await eraseAll(w.db)
    expect(await tapped(w)).toBeNull()
  })
})
