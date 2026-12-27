import type { Driver } from '../driver'
import { emit } from '../bus'
import { decodeRow, decodeRows } from '../rows'
import type { RewardRedemptionRecord } from '../rows'
import type { RedemptionsRepo } from './types'

async function getRedemption(d: Driver, id: string): Promise<RewardRedemptionRecord | null> {
  const row = await d.get<Record<string, unknown>>('SELECT * FROM reward_redemptions WHERE id = ?', [id])
  return row ? decodeRow('reward_redemptions', row) : null
}

/**
 * pending -> approved | rejected. The status guard is in the UPDATE itself,
 * so a decided redemption is never changed again. Resolves null when nothing
 * changed (unknown id, or already approved/rejected).
 */
async function decide(
  d: Driver,
  status: 'approved' | 'rejected',
  id: string,
  approvedBy: string | null
): Promise<RewardRedemptionRecord | null> {
  const { changes } = await d.run(
    `UPDATE reward_redemptions SET status = ?, approved_by = ? WHERE id = ? AND status = 'pending'`,
    [status, approvedBy, id]
  )
  if (changes === 0) return null
  emit('reward_redemptions')
  return getRedemption(d, id)
}

export function createRedemptionsRepo(d: Driver): RedemptionsRepo {
  return {
    get: (id) => getRedemption(d, id),

    async listForHousehold(householdId, opts) {
      const rows = await d.all<Record<string, unknown>>(
        `SELECT rr.* FROM reward_redemptions rr
           JOIN members m ON m.id = rr.member_id
          WHERE m.household_id = ?${opts?.status ? ' AND rr.status = ?' : ''}
          ORDER BY rr.created_at DESC, rr.id ASC`,
        opts?.status ? [householdId, opts.status] : [householdId]
      )
      return decodeRows('reward_redemptions', rows)
    },

    async listForMember(memberId) {
      const rows = await d.all<Record<string, unknown>>(
        'SELECT * FROM reward_redemptions WHERE member_id = ? ORDER BY created_at DESC, id ASC',
        [memberId]
      )
      return decodeRows('reward_redemptions', rows)
    },

    approve: (id, approvedBy) => decide(d, 'approved', id, approvedBy),
    reject: (id, approvedBy) => decide(d, 'rejected', id, approvedBy),

    async remove(id) {
      const { changes } = await d.run('DELETE FROM reward_redemptions WHERE id = ?', [id])
      if (changes > 0) emit('reward_redemptions')
      return changes > 0
    },
  }
}
