import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

// lib/utils pulls in an RN-only polyfill; Node already has crypto.getRandomValues.
vi.mock('react-native-get-random-values', () => ({}))

import { runMigrations } from '../migrations'
import { createRepos } from './index'
import { openNodeDriver } from '../testing/node-driver'
import type { Repos } from './types'

let db: ReturnType<typeof openNodeDriver>
let repos: Repos
let rewardId: string

async function redeem(memberId = 'ann') {
  const res = await repos.rewards.redeem(rewardId, memberId)
  if (!res.ok) throw new Error(`redeem failed: ${res.reason}`)
  return res.redemption
}
const stars = async (m: string) => (await repos.balances.forMember(m)).balance

beforeEach(async () => {
  db = openNodeDriver()
  await runMigrations(db)
  repos = createRepos(db)
  await db.exec(`
    INSERT INTO households (id, name) VALUES ('h1', 'Home');
    INSERT INTO members (id, household_id, name, color, sort_order) VALUES ('ann', 'h1', 'Ann', '#f00', 0);
    INSERT INTO members (id, household_id, name, color, sort_order) VALUES ('dad', 'h1', 'Dad', '#0f0', 1);
    INSERT INTO tasks (id, household_id, title, star_value) VALUES ('t1', 'h1', 'Dishes', 10);
    INSERT INTO task_completions (id, task_id, member_id, stars_earned) VALUES ('c1', 't1', 'ann', 10), ('c2', 't1', 'ann', 10);
  `)
  rewardId = (await repos.rewards.create({ household_id: 'h1', title: 'Toy', star_cost: 5 })).id
})
afterEach(() => db.close())

describe('approve / reject', () => {
  it('approve keeps the stars spent and records who decided', async () => {
    const red = await redeem()
    expect(await stars('ann')).toBe(15)
    const out = await repos.redemptions.approve(red.id, 'dad')
    expect(out).toMatchObject({ status: 'approved', approved_by: 'dad', stars_spent: 5 })
    expect(await stars('ann')).toBe(15)
  })

  it('reject releases the stars automatically', async () => {
    const red = await redeem()
    const out = await repos.redemptions.reject(red.id, 'dad')
    expect(out).toMatchObject({ status: 'rejected', approved_by: 'dad' })
    expect(await stars('ann')).toBe(20)
  })

  it('only a pending redemption can change status', async () => {
    const approved = await redeem()
    await repos.redemptions.approve(approved.id, 'dad')
    const rejected = await redeem()
    await repos.redemptions.reject(rejected.id, 'dad')

    expect(await repos.redemptions.reject(approved.id, 'ann')).toBeNull()
    expect(await repos.redemptions.approve(rejected.id, 'ann')).toBeNull()
    expect(await repos.redemptions.approve(approved.id, 'ann')).toBeNull()
    expect(await repos.redemptions.approve('nope', 'dad')).toBeNull()

    expect(await repos.redemptions.get(approved.id)).toMatchObject({ status: 'approved', approved_by: 'dad' })
    expect(await repos.redemptions.get(rejected.id)).toMatchObject({ status: 'rejected', approved_by: 'dad' })
    expect(await stars('ann')).toBe(15)
  })
})

describe('lists', () => {
  it('lists the household, filters by status, newest first, and keeps deleted-reward rows', async () => {
    const other = await repos.rewards.create({ household_id: 'h1', title: 'Other', star_cost: 1 })
    await db.run(
      `INSERT INTO reward_redemptions (id, reward_id, member_id, stars_spent, status, created_at) VALUES
        ('old', ?, 'ann', 1, 'approved', '2026-01-01T00:00:00.000Z'),
        ('new', ?, 'ann', 1, 'pending',  '2026-03-01T00:00:00.000Z'),
        ('mid', NULL, 'dad', 1, 'pending', '2026-02-01T00:00:00.000Z')`,
      [other.id, other.id]
    )
    expect((await repos.redemptions.listForHousehold('h1')).map((r) => r.id)).toEqual(['new', 'mid', 'old'])
    expect((await repos.redemptions.listForHousehold('h1', { status: 'approved' })).map((r) => r.id)).toEqual(['old'])
    expect((await repos.redemptions.listForMember('dad')).map((r) => r.id)).toEqual(['mid'])

    await repos.rewards.remove(other.id)
    const after = await repos.redemptions.listForHousehold('h1')
    expect(after.map((r) => [r.id, r.reward_id, r.status])).toEqual([
      ['new', null, 'rejected'],
      ['mid', null, 'pending'],
      ['old', null, 'approved'],
    ])
  })

  it('remove deletes a redemption and reports whether it existed', async () => {
    const red = await redeem()
    expect(await repos.redemptions.remove(red.id)).toBe(true)
    expect(await repos.redemptions.remove(red.id)).toBe(false)
    expect(await stars('ann')).toBe(20)
  })
})
