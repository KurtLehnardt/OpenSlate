'use client'

import { useState, useCallback, useTransition } from 'react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { useHousehold } from '@/lib/hooks/use-household'
import { useRealtime } from '@/lib/hooks/use-realtime'
import {
  getRewards,
  getMemberBalances,
  getPendingRedemptions,
  deleteReward,
  approveRedemption,
  rejectRedemption,
} from '@/app/(dashboard)/rewards/actions'
import { RewardFormDialog } from '@/components/rewards/reward-form'
import { RedeemDialog } from '@/components/rewards/redeem-dialog'
import { StarBalance } from '@/components/rewards/star-balance'
import type { Reward } from '@/types/database'

interface PendingRedemption {
  id: string
  reward_id: string
  member_id: string
  stars_spent: number
  status: string
  approved_by: string | null
  created_at: string
  updated_at: string
  member: { id: string; name: string; color: string } | null
  reward: { id: string; title: string; star_cost: number } | null
}

interface RewardsViewProps {
  initialRewards: Reward[]
  initialBalances: Record<string, number>
  initialPendingRedemptions: PendingRedemption[]
}

export function RewardsView({
  initialRewards,
  initialBalances,
  initialPendingRedemptions,
}: RewardsViewProps) {
  const { household, currentMember, members } = useHousehold()
  const [rewards, setRewards] = useState<Reward[]>(initialRewards)
  const [balances, setBalances] = useState<Record<string, number>>(initialBalances)
  const [pendingRedemptions, setPendingRedemptions] =
    useState<PendingRedemption[]>(initialPendingRedemptions)
  const [showForm, setShowForm] = useState(false)
  const [editingReward, setEditingReward] = useState<Reward | undefined>()
  const [redeemingReward, setRedeemingReward] = useState<Reward | null>(null)
  const [isPending, startTransition] = useTransition()

  const isAdmin = currentMember.role === 'admin'

  const refreshData = useCallback(() => {
    startTransition(async () => {
      const [rewardsResult, balancesResult, pendingResult] = await Promise.all([
        getRewards(household.id),
        getMemberBalances(household.id),
        getPendingRedemptions(household.id),
      ])
      if (rewardsResult.rewards) setRewards(rewardsResult.rewards)
      if (balancesResult.balances) setBalances(balancesResult.balances)
      if (pendingResult.redemptions)
        setPendingRedemptions(pendingResult.redemptions as PendingRedemption[])
    })
  }, [household.id])

  // Realtime sync
  useRealtime({
    table: 'rewards',
    filter: `household_id=eq.${household.id}`,
    onInsert: refreshData,
    onUpdate: refreshData,
    onDelete: refreshData,
  })

  useRealtime({
    table: 'reward_redemptions',
    onInsert: refreshData,
    onUpdate: refreshData,
    onDelete: refreshData,
  })

  // Also listen for task_completions to update balances
  useRealtime({
    table: 'task_completions',
    onInsert: refreshData,
    onDelete: refreshData,
  })

  async function handleDeleteReward(rewardId: string) {
    if (!confirm('Remove this reward?')) return
    startTransition(async () => {
      const result = await deleteReward(rewardId)
      if (result.error) {
        toast.error(result.error)
      } else {
        toast.success('Reward removed')
        refreshData()
      }
    })
  }

  async function handleApprove(redemptionId: string) {
    startTransition(async () => {
      const result = await approveRedemption(redemptionId)
      if (result.error) {
        toast.error(result.error)
      } else {
        toast.success('Redemption approved!')
        refreshData()
      }
    })
  }

  async function handleReject(redemptionId: string) {
    startTransition(async () => {
      const result = await rejectRedemption(redemptionId)
      if (result.error) {
        toast.error(result.error)
      } else {
        toast.success('Redemption rejected')
        refreshData()
      }
    })
  }

  return (
    <div className="space-y-6 max-w-2xl mx-auto">
      {/* Header */}
      <div className="flex items-center justify-between">
        <h1 className="text-2xl font-bold">Rewards</h1>
        {isAdmin && (
          <Button
            onClick={() => {
              setEditingReward(undefined)
              setShowForm(true)
            }}
            className="min-h-[48px]"
          >
            + Add Reward
          </Button>
        )}
      </div>

      {/* Star balances section */}
      <div className="rounded-xl border bg-card p-4">
        <h2 className="text-sm font-semibold text-muted-foreground mb-3 uppercase tracking-wide">
          Star Balances
        </h2>
        <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
          {members.map((m) => {
            const memberBalance = balances[m.id] ?? 0
            return (
            <div
              key={m.id}
              className={`flex items-center gap-3 rounded-lg bg-muted/50 p-3 ${memberBalance === 0 ? 'opacity-50' : ''}`}
            >
              <div
                className="size-10 rounded-full flex items-center justify-center text-white font-semibold text-sm shrink-0"
                style={{ backgroundColor: m.color }}
              >
                {m.name
                  .split(' ')
                  .map((n) => n[0])
                  .join('')
                  .toUpperCase()
                  .slice(0, 2)}
              </div>
              <div className="min-w-0">
                <p className="text-sm font-medium truncate">{m.name}</p>
                <StarBalance balance={memberBalance} size="sm" />
              </div>
            </div>
            )
          })}
        </div>
      </div>

      {/* Pending approvals (admin only) */}
      {isAdmin && pendingRedemptions.length > 0 && (
        <div className="rounded-xl border bg-card p-4 border-amber-300 bg-amber-50/50 dark:bg-amber-950/20">
          <h2 className="text-sm font-semibold text-amber-700 dark:text-amber-400 mb-3 uppercase tracking-wide">
            Pending Approvals ({pendingRedemptions.length})
          </h2>
          <div className="space-y-3">
            {pendingRedemptions.map((r) => (
              <div
                key={r.id}
                className="flex items-center gap-3 rounded-lg bg-background p-3"
              >
                {r.member && (
                  <div
                    className="size-8 rounded-full flex items-center justify-center text-white font-semibold text-xs shrink-0"
                    style={{ backgroundColor: r.member.color }}
                  >
                    {r.member.name[0].toUpperCase()}
                  </div>
                )}
                <div className="flex-1 min-w-0">
                  <p className="text-sm font-medium">
                    {r.member?.name ?? 'Unknown'} wants{' '}
                    <span className="font-bold">{r.reward?.title ?? 'Unknown'}</span>
                  </p>
                  <p className="text-xs text-muted-foreground">
                    {r.stars_spent} stars
                  </p>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <Button
                    size="sm"
                    onClick={() => handleApprove(r.id)}
                    disabled={isPending}
                    className="min-h-[36px] bg-green-600 hover:bg-green-700"
                  >
                    Approve
                  </Button>
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => handleReject(r.id)}
                    disabled={isPending}
                    className="min-h-[36px]"
                  >
                    Reject
                  </Button>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Available rewards grid */}
      {rewards.length === 0 ? (
        <div className="text-center py-16 text-muted-foreground">
          <div className="text-7xl mb-4 animate-bounce">🎁</div>
          <p className="text-2xl font-bold mb-2">No rewards yet!</p>
          <p className="text-base mt-1 mb-6">
            {isAdmin
              ? 'Create fun rewards for your family to earn with stars!'
              : 'Ask a parent to add some rewards!'}
          </p>
          {isAdmin && (
            <Button
              onClick={() => {
                setEditingReward(undefined)
                setShowForm(true)
              }}
              className="min-h-[52px] text-lg px-8 bg-gradient-to-r from-purple-500 to-pink-500 hover:from-purple-600 hover:to-pink-600 text-white rounded-2xl"
            >
              + Add First Reward
            </Button>
          )}
        </div>
      ) : (
        <div>
          <h2 className="text-sm font-semibold text-muted-foreground mb-3 uppercase tracking-wide">
            Available Rewards
          </h2>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-5">
            {rewards.map((reward, index) => {
              const myBalance = balances[currentMember.id] ?? 0
              const canAfford = myBalance >= reward.star_cost
              const colorPairs = [
                'from-purple-400/20 to-pink-400/20 border-purple-300 dark:border-purple-700',
                'from-blue-400/20 to-cyan-400/20 border-blue-300 dark:border-blue-700',
                'from-green-400/20 to-emerald-400/20 border-green-300 dark:border-green-700',
                'from-orange-400/20 to-yellow-400/20 border-orange-300 dark:border-orange-700',
                'from-rose-400/20 to-red-400/20 border-rose-300 dark:border-rose-700',
                'from-indigo-400/20 to-violet-400/20 border-indigo-300 dark:border-indigo-700',
              ]
              const colorClass = colorPairs[index % colorPairs.length]

              return (
                <div
                  key={reward.id}
                  className={`rounded-2xl border-2 bg-gradient-to-br ${colorClass} overflow-hidden hover:shadow-lg hover:scale-[1.02] transition-all duration-200`}
                >
                  {/* Reward image/icon */}
                  {reward.image_url ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img
                      src={reward.image_url}
                      alt={reward.title}
                      className="w-full h-36 object-cover"
                    />
                  ) : (
                    <div className="w-full h-28 bg-gradient-to-br from-yellow-100/50 to-amber-200/50 dark:from-yellow-900/20 dark:to-amber-900/20 flex items-center justify-center text-5xl">
                      🎁
                    </div>
                  )}

                  <div className="p-4">
                    <h3 className="font-bold text-lg">{reward.title}</h3>
                    {reward.description && (
                      <p className="text-sm text-muted-foreground mt-1 line-clamp-2">
                        {reward.description}
                      </p>
                    )}

                    {/* Big star cost display */}
                    <div className="mt-3 mb-3">
                      <StarBalance balance={reward.star_cost} size="lg" />
                    </div>

                    <div className="flex items-center justify-between">
                      <div className="flex items-center gap-1">
                        {isAdmin && (
                          <>
                            <button
                              onClick={() => {
                                setEditingReward(reward)
                                setShowForm(true)
                              }}
                              className="size-9 flex items-center justify-center rounded-xl text-muted-foreground hover:text-foreground hover:bg-muted transition-colors"
                              title="Edit reward"
                            >
                              <svg
                                width="16"
                                height="16"
                                viewBox="0 0 24 24"
                                fill="none"
                                stroke="currentColor"
                                strokeWidth="2"
                                strokeLinecap="round"
                                strokeLinejoin="round"
                              >
                                <path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7" />
                                <path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z" />
                              </svg>
                            </button>
                            <button
                              onClick={() => handleDeleteReward(reward.id)}
                              className="size-9 flex items-center justify-center rounded-xl text-muted-foreground hover:text-destructive hover:bg-muted transition-colors"
                              title="Delete reward"
                            >
                              <svg
                                width="16"
                                height="16"
                                viewBox="0 0 24 24"
                                fill="none"
                                stroke="currentColor"
                                strokeWidth="2"
                                strokeLinecap="round"
                                strokeLinejoin="round"
                              >
                                <polyline points="3 6 5 6 21 6" />
                                <path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2" />
                              </svg>
                            </button>
                          </>
                        )}
                      </div>
                      <Button
                        disabled={!canAfford || isPending}
                        onClick={() => setRedeemingReward(reward)}
                        className={`min-h-[48px] min-w-[120px] text-base font-bold rounded-xl transition-transform active:scale-95 ${
                          canAfford
                            ? 'bg-gradient-to-r from-yellow-500 to-amber-500 hover:from-yellow-600 hover:to-amber-600 text-white shadow-md hover:shadow-lg'
                            : ''
                        }`}
                      >
                        Redeem ⭐
                      </Button>
                    </div>
                  </div>
                </div>
              )
            })}
          </div>
        </div>
      )}

      {/* Reward form dialog */}
      <RewardFormDialog
        open={showForm}
        onOpenChange={setShowForm}
        reward={editingReward}
        onSaved={refreshData}
      />

      {/* Redeem dialog */}
      <RedeemDialog
        open={!!redeemingReward}
        onOpenChange={(open) => {
          if (!open) setRedeemingReward(null)
        }}
        reward={redeemingReward}
        memberId={currentMember.id}
        currentBalance={balances[currentMember.id] ?? 0}
        onRedeemed={refreshData}
      />
    </div>
  )
}
