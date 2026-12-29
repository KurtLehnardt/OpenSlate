/** The demo household for the screenshots (issue #258): complete, only on an empty device, and never in iCloud. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('expo-secure-store', () => ({ getItemAsync: async () => null, deleteItemAsync: async () => undefined }))
const { KV_KEYS, kvGet } = await import('../db/kv')
const { runMigrations } = await import('../db/migrations')
const { createRepos } = await import('../db/repos')
const { openNodeDriver } = await import('../db/testing/node-driver')
const { completeOnboarding, isOnboardingComplete } = await import('../onboarding/setup')
const { addDays } = await import('../task-schedule')
const { toWallClock } = await import('../wallclock')
const { DEMO_EVENTS, DEMO_LISTS, DEMO_MEALS, DEMO_PEOPLE, DEMO_REWARDS, DEMO_TASKS } = await import('./data')
const { guardSharing, guardTransport, isDemoHousehold } = await import('./guard')
const { createDemoHousehold } = await import('./household')

const timezone = 'America/Denver'
const NOW = new Date('2026-12-28T17:00:00.000Z')
let d: ReturnType<typeof openNodeDriver>
let repos: ReturnType<typeof createRepos>
beforeEach(async () => {
  d = openNodeDriver()
  await runMigrations(d)
  repos = createRepos(d)
})
afterEach(() => d.close())

const create = (now = NOW, isPad = true) => createDemoHousehold(d, repos, { now, timezone, isPad })
const count = async (table: string) => (await d.get<{ n: number }>(`SELECT count(*) AS n FROM ${table}`))!.n

describe('the demo household', () => {
  it.each([
    ['in the morning', NOW],
    ['one minute after midnight', new Date('2026-12-28T07:01:00.000Z')],
    ['on the day after the clocks change', new Date('2026-03-09T16:00:00.000Z')],
  ])('is complete, with days counted from today: %s', async (_when, now) => {
    expect(await create(now)).toBe('created')
    const household = (await repos.households.get())!
    const today = toWallClock(now, timezone).slice(0, 10)
    const members = await repos.members.list(household.id)
    expect(members.map((m) => m.name)).toEqual(DEMO_PEOPLE.map((p) => p.name))
    expect(await count('events')).toBe(DEMO_EVENTS.length)
    expect((await repos.events.listCountdowns(household.id, `${today}T00:00:00`)).length).toBe(2)

    const tasks = await repos.tasks.listWithCompletions(household.id)
    expect(tasks).toHaveLength(DEMO_TASKS.length)
    const doneToday = tasks.flatMap((t) => t.completions).filter((c) => toWallClock(new Date(c.completed_at), timezone).startsWith(today))
    expect(doneToday).toHaveLength(DEMO_TASKS.reduce((n, t) => n + (t.doneToday?.length ?? 0), 0))
    expect(doneToday.every((c) => c.completed_at <= now.toISOString())).toBe(true)

    expect(await repos.rewards.list(household.id)).toHaveLength(DEMO_REWARDS.length)
    expect((await repos.redemptions.listForHousehold(household.id)).map((r) => r.status).sort()).toEqual(['approved', 'pending'])
    expect((await repos.balances.forHousehold(household.id)).every((b) => b.balance >= 0)).toBe(true)

    const lists = await repos.lists.listWithItems(household.id)
    expect(lists.map((l) => l.name)).toEqual(DEMO_LISTS.map((l) => l.name))
    expect(lists[0].items.filter((i) => i.checked)).toHaveLength(4)

    const meals = await repos.meals.listRange(household.id, addDays(today, -3), addDays(today, 14))
    expect(meals).toHaveLength(DEMO_MEALS.length)
    expect(meals.filter((m) => !m.recipe_id).map((m) => m.title)).toEqual(['Leftovers'])
    expect(await repos.recipes.list(household.id)).toHaveLength(16)
    expect(await count('pantry_items')).toBeGreaterThan(3)
  })

  it('finishes the setup: an iPad shows Today and is the shared display, an iPhone is personal', async () => {
    await create()
    expect(await isOnboardingComplete(d)).toBe(true)
    expect([await kvGet(d, KV_KEYS.todayDevice), await kvGet(d, KV_KEYS.deviceMode)]).toEqual(['{"show":true}', 'shared'])
    await repos.households.remove()
    await d.run('DELETE FROM kv')
    await create(NOW, false)
    expect([await kvGet(d, KV_KEYS.todayDevice), await kvGet(d, KV_KEYS.deviceMode)]).toEqual([null, 'personal'])
  })

  it('refuses when there is a household, and changes nothing', async () => {
    await completeOnboarding(repos, d, { householdName: 'Real', timezone, members: [{ name: 'A', color: '#123456', role: 'admin' }] })
    const before = [await count('events'), await count('members'), await count('kv')]
    expect(await create()).toBe('household_exists')
    expect((await repos.households.get())!.name).toBe('Real')
    expect([await count('events'), await count('members'), await count('kv')]).toEqual(before)
    expect(await isDemoHousehold(d)).toBe(false)
  })

  it('refuses a second time too', async () => {
    await create()
    expect(await create()).toBe('household_exists')
    expect(await count('households')).toBe(1)
  })

  it('has no contact details in its texts', () => {
    expect(JSON.stringify([DEMO_EVENTS, DEMO_TASKS, DEMO_LISTS, DEMO_REWARDS])).not.toMatch(/@|https?:|\d{3}[ -]\d{3,}/)
  })
})

describe('the way to iCloud', () => {
  const calls: string[] = []
  const transport = { scope: 'private', accountStatus: async () => 'available', findZones: async () => void calls.push('findZones'), modifyAtomic: async () => void calls.push('modifyAtomic') }
  const sharing = { ensureShare: async () => void calls.push('ensureShare'), takePendingInvitation: async () => 'invitation', onInvitation: () => () => undefined }
  const guards = () => ({ t: guardTransport(transport, () => isDemoHousehold(d)), s: guardSharing(sharing, () => isDemoHousehold(d)) })
  beforeEach(() => void (calls.length = 0))

  it('is closed while the demo household is here, and nothing is called', async () => {
    await create()
    const { t, s } = guards()
    expect(t.scope).toBe('private')
    expect(await t.accountStatus()).toBe('noAccount')
    await expect(t.findZones()).rejects.toThrow('never shared')
    await expect(t.modifyAtomic()).rejects.toThrow('never shared')
    await expect(s.ensureShare()).rejects.toThrow('never shared')
    expect(await s.takePendingInvitation()).toBeNull()
    expect(typeof s.onInvitation()).toBe('function')
    expect(calls).toEqual([])
  })

  it('stays closed when the household is renamed, and is open for any other household and without one', async () => {
    await create()
    await repos.households.update({ name: 'Renamed', settings: { other: 1 } })
    expect(await isDemoHousehold(d)).toBe(true)
    await repos.households.remove()
    const { t, s } = guards()
    expect(await t.accountStatus()).toBe('available')
    await t.findZones()
    await s.ensureShare()
    expect(await s.takePendingInvitation()).toBe('invitation')
    expect(calls).toEqual(['findZones', 'ensureShare'])
  })
})
