import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { runMigrations } from '../migrations'
import { createRepos } from './index'
import { openNodeDriver } from '../testing/node-driver'
import type { Repos } from './types'

let db: ReturnType<typeof openNodeDriver>
let repos: Repos

async function stars(memberId: string) {
  return (await repos.balances.forMember(memberId)).balance
}

beforeEach(async () => {
  db = openNodeDriver()
  await runMigrations(db)
  repos = createRepos(db)
  await db.exec(`
    INSERT INTO households (id, name) VALUES ('h1', 'Home');
    INSERT INTO members (id, household_id, name, color, sort_order) VALUES ('ann', 'h1', 'Ann', '#f00', 0);
    INSERT INTO members (id, household_id, name, color, sort_order) VALUES ('dad', 'h1', 'Dad', '#0f0', 1);
    INSERT INTO tasks (id, household_id, title, star_value) VALUES ('t1', 'h1', 'Dishes', 10);
    INSERT INTO task_completions (id, task_id, member_id, stars_earned) VALUES ('c1', 't1', 'ann', 10);
  `)
})
afterEach(() => db.close())

describe('rewards crud', () => {
  it('creates, reads, updates and lists by star_cost asc', async () => {
    const big = await repos.rewards.create({ household_id: 'h1', title: 'Big', star_cost: 20 })
    const small = await repos.rewards.create({ household_id: 'h1', title: 'Small', star_cost: 3, description: 'x' })
    expect(big.is_active).toBe(true)
    expect(small.description).toBe('x')
    expect((await repos.rewards.list('h1')).map((r) => r.title)).toEqual(['Small', 'Big'])

    const upd = await repos.rewards.update(big.id, { title: 'Bigger', is_active: false })
    expect(upd).toMatchObject({ title: 'Bigger', is_active: false, star_cost: 20 })
    expect((await repos.rewards.list('h1', { activeOnly: true })).map((r) => r.title)).toEqual(['Small'])
    expect(await repos.rewards.update('nope', { title: 'x' })).toBeNull()
    expect(await repos.rewards.get('nope')).toBeNull()
  })
})

describe('redeem', () => {
  it('fails with too few stars and writes no row', async () => {
    const r = await repos.rewards.create({ household_id: 'h1', title: 'TV', star_cost: 11 })
    expect(await repos.rewards.redeem(r.id, 'ann')).toEqual({ ok: false, reason: 'insufficient_stars' })
    expect(await repos.redemptions.listForHousehold('h1')).toEqual([])
    expect(await stars('ann')).toBe(10)
  })

  it('reports inactive and unknown rewards without a row', async () => {
    const r = await repos.rewards.create({ household_id: 'h1', title: 'Off', star_cost: 1, is_active: false })
    expect(await repos.rewards.redeem(r.id, 'ann')).toEqual({ ok: false, reason: 'inactive' })
    expect(await repos.rewards.redeem('nope', 'ann')).toEqual({ ok: false, reason: 'not_found' })
    expect(await repos.redemptions.listForHousehold('h1')).toEqual([])
  })

  it('creates a pending redemption that reserves the stars', async () => {
    const r = await repos.rewards.create({ household_id: 'h1', title: 'Toy', star_cost: 4 })
    const res = await repos.rewards.redeem(r.id, 'ann')
    expect(res.ok).toBe(true)
    if (!res.ok) return
    expect(res.redemption).toMatchObject({ reward_id: r.id, member_id: 'ann', stars_spent: 4, status: 'pending' })
    expect(await stars('ann')).toBe(6)
  })

  it('keeps the price snapshot when the reward price is edited later', async () => {
    const r = await repos.rewards.create({ household_id: 'h1', title: 'Toy', star_cost: 4 })
    await repos.rewards.redeem(r.id, 'ann')
    await repos.rewards.update(r.id, { star_cost: 9 })
    const [red] = await repos.redemptions.listForMember('ann')
    expect(red.stars_spent).toBe(4)
    expect(await stars('ann')).toBe(6)
  })

  it('concurrent double redeem cannot overspend', async () => {
    const r = await repos.rewards.create({ household_id: 'h1', title: 'Bike', star_cost: 6 })
    const results = await Promise.all([repos.rewards.redeem(r.id, 'ann'), repos.rewards.redeem(r.id, 'ann')])
    expect(results.filter((x) => x.ok)).toHaveLength(1)
    expect(results.filter((x) => !x.ok)).toEqual([{ ok: false, reason: 'insufficient_stars' }])
    expect(await repos.redemptions.listForMember('ann')).toHaveLength(1)
    expect(await stars('ann')).toBe(4)
  })

  it('redeem inside repos.tx uses the tx-bound repos', async () => {
    const r = await repos.rewards.create({ household_id: 'h1', title: 'Toy', star_cost: 4 })
    const res = await repos.tx((t) => t.rewards.redeem(r.id, 'ann'))
    expect(res.ok).toBe(true)
    expect(await stars('ann')).toBe(6)
  })
})

describe('remove', () => {
  it('rejects pending redemptions (stars released) but keeps approved spend', async () => {
    await db.run(`INSERT INTO task_completions (id, task_id, member_id, stars_earned) VALUES ('c2', 't1', 'ann', 10)`)
    const r = await repos.rewards.create({ household_id: 'h1', title: 'Toy', star_cost: 5 })
    const a = await repos.rewards.redeem(r.id, 'ann')
    const b = await repos.rewards.redeem(r.id, 'ann')
    if (!a.ok || !b.ok) throw new Error('setup')
    await repos.redemptions.approve(a.redemption.id, 'dad')
    expect(await stars('ann')).toBe(10)

    expect(await repos.rewards.remove(r.id)).toBe(true)
    expect(await repos.rewards.get(r.id)).toBeNull()
    const approved = await repos.redemptions.get(a.redemption.id)
    const pending = await repos.redemptions.get(b.redemption.id)
    expect(approved).toMatchObject({ status: 'approved', reward_id: null, stars_spent: 5 })
    expect(pending).toMatchObject({ status: 'rejected', reward_id: null })
    expect(await stars('ann')).toBe(15)
  })

  it('returns false and changes nothing for an unknown id', async () => {
    expect(await repos.rewards.remove('nope')).toBe(false)
  })
})

describe('chores to rewards, end to end', () => {
  it('completing a task raises the balance and unlocks a redeem', async () => {
    await db.run(`INSERT INTO tasks (id, household_id, title, star_value) VALUES ('t2', 'h1', 'Laundry', 7)`)
    const toy = await repos.rewards.create({ household_id: 'h1', title: 'Toy', star_cost: 15 })

    // Dad has no stars yet.
    expect(await stars('dad')).toBe(0)
    expect(await repos.rewards.redeem(toy.id, 'dad')).toEqual({ ok: false, reason: 'insufficient_stars' })

    await repos.tasks.complete('t2', 'dad')
    await repos.tasks.complete('t2', 'dad')
    await repos.tasks.complete('t2', 'dad')
    expect(await stars('dad')).toBe(21)
    expect((await repos.balances.forHousehold('h1')).find((b) => b.memberId === 'dad')).toMatchObject({
      earned: 21,
      spent: 0,
      balance: 21,
    })

    const res = await repos.rewards.redeem(toy.id, 'dad')
    expect(res.ok).toBe(true)
    expect(await stars('dad')).toBe(6)

    // A parent rejecting gives the stars back.
    if (res.ok) await repos.redemptions.reject(res.redemption.id, 'ann')
    expect(await stars('dad')).toBe(21)
  })
})
