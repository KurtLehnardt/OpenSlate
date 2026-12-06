import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { subscribe } from '../db/bus'
import { KV_KEYS, kvGet, kvSet } from '../db/kv'
import { runMigrations } from '../db/migrations'
import { openNodeDriver } from '../db/testing/node-driver'

vi.mock('expo-secure-store', () => ({ deleteItemAsync: async () => undefined }))

const { createRepos } = await import('../db/repos')
const { createMemberSwitcher, loadHouseholdSnapshot, resolveCurrentMember, sameVersion, sameVersions, setCurrentMemberId } =
  await import('./current-member')
type MemberRecord = Awaited<ReturnType<typeof repos.members.create>>
const { nextMemberColor, MEMBER_COLORS } = await import('../member-colors')

let db: ReturnType<typeof openNodeDriver>
let repos: ReturnType<typeof createRepos>
let emitted: string[]
let unsubscribe: () => void

const flush = () => new Promise<void>((r) => setTimeout(r, 0))

beforeEach(async () => {
  db = openNodeDriver()
  await runMigrations(db)
  repos = createRepos(db)
  await flush()
  emitted = []
  unsubscribe = subscribe((t) => emitted.push(t))
})
afterEach(() => {
  unsubscribe()
  db.close()
})

async function seed() {
  const h = await repos.households.create({ name: 'Home' })
  const add = (name: string, role: 'admin' | 'member' | 'child') =>
    repos.members.create({ household_id: h.id, name, role, color: '#000000' })
  const kid = await add('Kid', 'child')
  const mum = await add('Mum', 'admin')
  const dad = await add('Dad', 'admin')
  return { h, kid, mum, dad }
}

describe('current member', () => {
  it('defaults to the first admin in list order when nothing is stored', async () => {
    const { mum } = await seed()
    const snap = await loadHouseholdSnapshot(repos, db)
    expect(snap.members.map((m) => m.name)).toEqual(['Kid', 'Mum', 'Dad'])
    expect(snap.currentMember?.id).toBe(mum.id)
  })

  it('follows reorder: the first admin is by sort_order, not creation', async () => {
    const { kid, mum, dad } = await seed()
    await repos.members.reorder([dad.id, kid.id, mum.id])
    expect((await loadHouseholdSnapshot(repos, db)).currentMember?.id).toBe(dad.id)
  })

  it('uses the stored member, and falls back to the first admin once it is soft-deleted', async () => {
    const { kid, mum } = await seed()
    await kvSet(db, KV_KEYS.currentMemberId, kid.id)
    expect((await loadHouseholdSnapshot(repos, db)).currentMember?.id).toBe(kid.id)
    await repos.members.softDelete(kid.id)
    expect((await loadHouseholdSnapshot(repos, db)).currentMember?.id).toBe(mum.id)
  })

  it('falls back to the first member when there is no admin, null when empty', () => {
    const m = (id: string, role: 'admin' | 'member' | 'child') => ({ id, role })
    expect(resolveCurrentMember([m('a', 'child'), m('b', 'member')], 'gone')?.id).toBe('a')
    expect(resolveCurrentMember([], null)).toBeNull()
  })

  it('snapshot before onboarding is empty', async () => {
    expect(await loadHouseholdSnapshot(repos, db)).toEqual({
      household: null,
      members: [],
      currentMember: null,
      onboardingComplete: false,
    })
  })

  it('snapshot reports kv onboarding_complete', async () => {
    await seed()
    expect((await loadHouseholdSnapshot(repos, db)).onboardingComplete).toBe(false)
    await kvSet(db, KV_KEYS.onboardingComplete, '1')
    expect((await loadHouseholdSnapshot(repos, db)).onboardingComplete).toBe(true)
  })

  it('loading a snapshot never writes (no emit), so refetch-on-bus cannot loop', async () => {
    await seed()
    await flush()
    emitted.length = 0
    await loadHouseholdSnapshot(repos, db)
    await flush()
    expect(emitted).toEqual([])
  })

  it('setCurrentMemberId is idempotent: writes and emits kv only when the id changes', async () => {
    const { kid, mum } = await seed()
    await flush()
    emitted.length = 0

    expect(await setCurrentMemberId(db, kid.id)).toBe(true)
    await flush()
    expect(emitted).toEqual(['kv'])
    expect(await kvGet(db, KV_KEYS.currentMemberId)).toBe(kid.id)

    emitted.length = 0
    expect(await setCurrentMemberId(db, kid.id)).toBe(false)
    await flush()
    expect(emitted).toEqual([])

    expect(await setCurrentMemberId(db, mum.id)).toBe(true)
    await flush()
    expect(emitted).toEqual(['kv'])
    expect((await loadHouseholdSnapshot(repos, db)).currentMember?.id).toBe(mum.id)
  })
})

describe('nextMemberColor', () => {
  it('picks the first unused palette colour, case-insensitively', () => {
    expect(nextMemberColor([])).toBe(MEMBER_COLORS[0])
    expect(nextMemberColor([MEMBER_COLORS[0].toLowerCase(), null])).toBe(MEMBER_COLORS[1])
    expect(nextMemberColor([...MEMBER_COLORS])).toBe(MEMBER_COLORS[0])
  })
})

describe('createMemberSwitcher (setCurrentMember)', () => {
  async function setup(guard?: (to: MemberRecord, from: MemberRecord | null) => boolean | Promise<boolean>) {
    const { kid, mum } = await seed()
    const snap = await loadHouseholdSnapshot(repos, db)
    const state = { members: snap.members, currentMember: snap.currentMember }
    const applied: string[] = []
    const errors: unknown[] = []
    const switchTo = createMemberSwitcher({
      getState: () => state,
      getGuard: () => guard,
      persist: (id) => setCurrentMemberId(db, id),
      apply: (m) => {
        applied.push(m.id)
        state.currentMember = m
      },
      onError: (err) => errors.push(err),
    })
    return { kid, mum, state, applied, errors, switchTo }
  }

  it('switches, persists and applies the new member before resolving true', async () => {
    const { kid, state, switchTo } = await setup(() => true)
    const result = switchTo(kid.id)
    expect(await result).toBe(true)
    expect(state.currentMember?.id).toBe(kid.id)
    expect(await kvGet(db, KV_KEYS.currentMemberId)).toBe(kid.id)
  })

  it('a denying guard keeps the current member and writes nothing', async () => {
    const { kid, mum, state, applied, switchTo } = await setup(async () => false)
    expect(await switchTo(kid.id)).toBe(false)
    expect(state.currentMember?.id).toBe(mum.id)
    expect(applied).toEqual([])
    expect(await kvGet(db, KV_KEYS.currentMemberId)).toBeNull()
  })

  it('a throwing guard resolves false (reported, not thrown) and writes nothing', async () => {
    const { kid, applied, errors, switchTo } = await setup(async () => {
      throw new Error('PIN sheet crashed')
    })
    await expect(switchTo(kid.id)).resolves.toBe(false)
    expect(errors).toHaveLength(1)
    expect(applied).toEqual([])
    expect(await kvGet(db, KV_KEYS.currentMemberId)).toBeNull()
  })

  it('a second call while the first is in flight resolves false without prompting again', async () => {
    let release!: (ok: boolean) => void
    const guard = vi.fn(async (): Promise<boolean> => true)
    guard.mockImplementationOnce(() => new Promise<boolean>((r) => (release = r)))
    const { kid, mum, applied, switchTo } = await setup(guard)
    const first = switchTo(kid.id)
    expect(await switchTo(kid.id)).toBe(false)
    expect(await switchTo(mum.id)).toBe(false)
    expect(guard).toHaveBeenCalledTimes(1)
    release(true)
    expect(await first).toBe(true)
    expect(applied).toEqual([kid.id])
    // Free again once settled.
    expect(await switchTo(mum.id)).toBe(true)
    expect(guard).toHaveBeenCalledTimes(2)
  })

  it('skips the guard for the member already current, and rejects unknown ids', async () => {
    const guard = vi.fn(() => false)
    const { mum, switchTo } = await setup(guard)
    expect(await switchTo(mum.id)).toBe(true)
    expect(guard).not.toHaveBeenCalled()
    expect(await switchTo('nope')).toBe(false)
  })
})

describe('sameVersion / sameVersions', () => {
  const r = (id: string, updated_at: string) => ({ id, updated_at })
  it('compares id and updated_at only', () => {
    expect(sameVersion(r('a', '1'), r('a', '1'))).toBe(true)
    expect(sameVersion(r('a', '1'), r('a', '2'))).toBe(false)
    expect(sameVersion(r('a', '1'), r('b', '1'))).toBe(false)
    expect(sameVersion(null, null)).toBe(true)
    expect(sameVersion(null, r('a', '1'))).toBe(false)
  })
  it('lists must match element by element, in order', () => {
    expect(sameVersions([r('a', '1'), r('b', '1')], [r('a', '1'), r('b', '1')])).toBe(true)
    expect(sameVersions([r('a', '1'), r('b', '1')], [r('b', '1'), r('a', '1')])).toBe(false)
    expect(sameVersions([r('a', '1')], [r('a', '1'), r('b', '1')])).toBe(false)
  })
  it('a refetch with nothing changed compares equal; an update does not', async () => {
    const { kid } = await seed()
    const a = await loadHouseholdSnapshot(repos, db)
    const b = await loadHouseholdSnapshot(repos, db)
    expect(sameVersion(a.household, b.household) && sameVersions(a.members, b.members)).toBe(true)
    await new Promise((r) => setTimeout(r, 2)) // updated_at has millisecond resolution
    await repos.members.update(kid.id, { name: 'Kiddo' })
    const c = await loadHouseholdSnapshot(repos, db)
    expect(sameVersions(a.members, c.members)).toBe(false)
  })
})
