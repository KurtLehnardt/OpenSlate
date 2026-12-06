import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { subscribe } from '../db/bus'
import { KV_KEYS, kvGet, kvSet } from '../db/kv'
import { runMigrations } from '../db/migrations'
import { openNodeDriver } from '../db/testing/node-driver'

vi.mock('expo-secure-store', () => ({ deleteItemAsync: async () => undefined }))

const { createRepos } = await import('../db/repos')
const { loadHouseholdSnapshot, resolveCurrentMember, setCurrentMemberId } = await import('./current-member')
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
    expect(await loadHouseholdSnapshot(repos, db)).toEqual({ household: null, members: [], currentMember: null })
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
