import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { Connection } from '../driver'
import { createDriver } from '../driver'
import { runMigrations } from '../migrations'
import { createRepos } from '../repos'
import { openNodeConnection } from '../testing/node-driver'
import { queryMemberBalance, queryStarBalances } from './balances'

let conn: ReturnType<typeof openNodeConnection>
let calls: number
let db: ReturnType<typeof createDriver>

beforeEach(async () => {
  conn = openNodeConnection()
  calls = 0
  const counted: Connection = {
    ...conn,
    all: (sql, params) => {
      calls++
      return conn.all(sql, params)
    },
    get: (sql, params) => {
      calls++
      return conn.get(sql, params)
    },
  }
  db = createDriver(counted)
  await runMigrations(db)
  await db.exec(`
    INSERT INTO households (id, name) VALUES ('h1', 'Home');
    INSERT INTO members (id, household_id, name, color, sort_order) VALUES ('ann', 'h1', 'Ann', '#f00', 1);
    INSERT INTO members (id, household_id, name, color, sort_order) VALUES ('bo', 'h1', 'Bo', '#0f0', 0);
    INSERT INTO members (id, household_id, name, color, sort_order) VALUES ('cy', 'h1', 'Cy', '#00f', 2);
    INSERT INTO members (id, household_id, name, color, sort_order, deleted_at)
      VALUES ('gone', 'h1', 'Gone', '#000', 3, '2026-12-01T00:00:00.000Z');
    INSERT INTO tasks (id, household_id, title, star_value) VALUES ('t1', 'h1', 'Dishes', 3);
    INSERT INTO task_completions (id, task_id, member_id, stars_earned) VALUES
      ('c1', 't1', 'ann', 3), ('c2', 't1', 'ann', 3), ('c3', 't1', 'ann', 4), ('c4', 't1', 'bo', 5), ('c5', 't1', 'gone', 7);
    INSERT INTO rewards (id, household_id, title, star_cost) VALUES ('toy', 'h1', 'Toy', 2), ('tv', 'h1', 'TV', 4);
    INSERT INTO reward_redemptions (id, reward_id, member_id, stars_spent, status) VALUES
      ('r1', 'toy', 'ann', 2, 'approved'),
      ('r2', 'tv', 'ann', 4, 'pending'),
      ('r3', 'tv', 'ann', 4, 'rejected'),
      ('r4', 'toy', 'bo', 2, 'rejected'),
      ('r5', 'toy', 'gone', 2, 'approved');
  `)
  calls = 0
})
afterEach(() => conn.close())

describe('star balances query', () => {
  it('returns every non-deleted member in one query, in member order', async () => {
    expect(await queryStarBalances(db, 'h1')).toEqual([
      { memberId: 'bo', earned: 5, spent: 0, balance: 5 }, // rejected redemption ignored
      { memberId: 'ann', earned: 10, spent: 6, balance: 4 }, // approved + pending, not rejected
      { memberId: 'cy', earned: 0, spent: 0, balance: 0 },
    ])
    expect(calls).toBe(1)
  })

  it('reads the stars_spent snapshot, not the current star_cost', async () => {
    await db.run(`UPDATE rewards SET star_cost = 50`)
    const ann = (await queryStarBalances(db, 'h1')).find((b) => b.memberId === 'ann')
    expect(ann).toEqual({ memberId: 'ann', earned: 10, spent: 6, balance: 4 })
  })

  it('keeps what was spent on a reward that has since been deleted', async () => {
    await db.run(`DELETE FROM rewards WHERE id = 'tv'`)
    expect(await queryMemberBalance(db, 'ann')).toEqual({ memberId: 'ann', earned: 10, spent: 6, balance: 4 })
  })

  it('counts a redemption as spent until it is rejected', async () => {
    await db.run(`UPDATE reward_redemptions SET status = 'rejected' WHERE id = 'r2'`)
    expect(await queryMemberBalance(db, 'ann')).toEqual({ memberId: 'ann', earned: 10, spent: 2, balance: 8 })
  })

  it('member lookup includes soft-deleted members and zeros an unknown id', async () => {
    expect(await queryMemberBalance(db, 'gone')).toEqual({ memberId: 'gone', earned: 7, spent: 2, balance: 5 })
    expect(await queryMemberBalance(db, 'nobody')).toEqual({ memberId: 'nobody', earned: 0, spent: 0, balance: 0 })
  })

  it('is empty for an unknown household', async () => {
    expect(await queryStarBalances(db, 'h2')).toEqual([])
  })

  it('backs repos.balances', async () => {
    const repos = createRepos(db)
    expect(await repos.balances.forHousehold('h1')).toEqual(await queryStarBalances(db, 'h1'))
    expect(await repos.balances.forMember('ann')).toEqual(await queryMemberBalance(db, 'ann'))
  })
})
