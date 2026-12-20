import type { Driver, SqlValue } from '../driver'
import { emit } from '../bus'
import { queryMemberBalance } from '../queries/balances'
import { decodeRow, decodeRows, encodeRow } from '../rows'
import type { RewardRecord, RewardRedemptionRecord } from '../rows'
import { generateId } from '../../utils'
import type { RepoHooks, RewardsRepo } from './types'

/** Columns update() may change. id and created_at never change; updated_at is the trigger's. */
const UPDATABLE = ['household_id', 'title', 'description', 'star_cost', 'image_url', 'is_active'] as const

async function getReward(d: Driver, id: string): Promise<RewardRecord | null> {
  const row = await d.get<Record<string, unknown>>('SELECT * FROM rewards WHERE id = ?', [id])
  return row ? decodeRow('rewards', row) : null
}

export function createRewardsRepo(d: Driver, hooks: RepoHooks = {}): RewardsRepo {
  /** Tell the app a stored picture is no longer used. A failing hook never fails the write. */
  const release = (value: string | null | undefined) => {
    if (!value) return
    try {
      hooks.releaseRewardImage?.(value)
    } catch {
      // best effort: a leftover file is harmless, a failed write is not
    }
  }

  return {
    get: (id) => getReward(d, id),

    async create(input) {
      const cols = encodeRow('rewards', { ...input, id: input.id ?? generateId() })
      const names = Object.keys(cols)
      await d.run(
        `INSERT INTO rewards (${names.join(', ')}) VALUES (${names.map(() => '?').join(', ')})`,
        names.map((n) => cols[n])
      )
      emit('rewards')
      return (await getReward(d, cols.id as string))!
    },

    async update(id, patch) {
      const cols = encodeRow('rewards', patch)
      const names = UPDATABLE.filter((n) => n in cols)
      if (names.length === 0) return getReward(d, id)
      const before = names.includes('image_url') ? (await getReward(d, id))?.image_url : null
      const { changes } = await d.run(
        `UPDATE rewards SET ${names.map((n) => `${n} = ?`).join(', ')} WHERE id = ?`,
        [...names.map((n) => cols[n] as SqlValue), id]
      )
      if (changes === 0) return null
      emit('rewards')
      if (before && before !== cols.image_url) release(before)
      return getReward(d, id)
    },

    async remove(id) {
      let image: string | null = null
      const removed = await d.tx(async (t) => {
        image = (await getReward(t, id))?.image_url ?? null
        // A pending request reserves stars; with the reward gone nobody could
        // decide it, so release them. Approved/rejected rows are kept
        // (reward_id -> NULL by ON DELETE SET NULL).
        const released = await t.run(
          `UPDATE reward_redemptions SET status = 'rejected' WHERE reward_id = ? AND status = 'pending'`,
          [id]
        )
        const deleted = await t.run('DELETE FROM rewards WHERE id = ?', [id])
        if (deleted.changes === 0) return false
        emit('rewards')
        if (released.changes > 0) emit('reward_redemptions')
        return true
      })
      // Release only a committed delete. Inside repos.tx the hook given here
      // queues the value until the outermost transaction commits (repos/index).
      if (removed) release(image)
      return removed
    },

    async list(householdId, opts) {
      const rows = await d.all<Record<string, unknown>>(
        `SELECT * FROM rewards WHERE household_id = ?${opts?.activeOnly ? ' AND is_active = 1' : ''}
          ORDER BY star_cost ASC, id ASC`,
        [householdId]
      )
      return decodeRows('rewards', rows)
    },

    redeem: (rewardId, memberId) =>
      // The driver runs top-level transactions one at a time, so the balance
      // read and the insert below cannot interleave with another redeem.
      d.tx(async (t) => {
        const reward = await getReward(t, rewardId)
        if (!reward) return { ok: false, reason: 'not_found' } as const
        if (!reward.is_active) return { ok: false, reason: 'inactive' } as const
        const { balance } = await queryMemberBalance(t, memberId)
        if (balance < reward.star_cost) return { ok: false, reason: 'insufficient_stars' } as const
        const id = generateId()
        await t.run(
          `INSERT INTO reward_redemptions (id, reward_id, member_id, stars_spent, status) VALUES (?, ?, ?, ?, 'pending')`,
          [id, reward.id, memberId, reward.star_cost]
        )
        const row = await t.get<Record<string, unknown>>('SELECT * FROM reward_redemptions WHERE id = ?', [id])
        emit('reward_redemptions')
        return { ok: true, redemption: decodeRow('reward_redemptions', row!) as RewardRedemptionRecord } as const
      }),
  }
}
