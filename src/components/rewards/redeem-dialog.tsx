'use client'

import { useState } from 'react'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { redeemReward } from '@/app/(dashboard)/rewards/actions'
import { StarBalance } from '@/components/rewards/star-balance'
import { TreasureAnimation } from '@/components/rewards/treasure-animation'
import type { Reward } from '@/types/database'

interface RedeemDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  reward: Reward | null
  memberId: string
  currentBalance: number
  onRedeemed: () => void
}

export function RedeemDialog({
  open,
  onOpenChange,
  reward,
  memberId,
  currentBalance,
  onRedeemed,
}: RedeemDialogProps) {
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [showSuccess, setShowSuccess] = useState(false)
  const [showTreasure, setShowTreasure] = useState(false)

  if (!reward) return null

  const canAfford = currentBalance >= reward.star_cost

  async function handleRedeem() {
    if (!reward) return
    setLoading(true)
    setError(null)

    const result = await redeemReward(reward.id, memberId)

    if (result.error) {
      setError(result.error)
      setLoading(false)
    } else {
      setShowSuccess(true)
      setShowTreasure(true)
      setLoading(false)
    }
  }

  return (
    <>
      {showTreasure && reward && (
        <TreasureAnimation
          rewardTitle={reward.title}
          onComplete={() => {
            setShowTreasure(false)
            setShowSuccess(false)
            onOpenChange(false)
            onRedeemed()
          }}
        />
      )}
      <Dialog open={open} onOpenChange={onOpenChange}>
        <DialogContent className="sm:max-w-sm">
          {showSuccess ? (
            <div className="flex flex-col items-center justify-center py-8 gap-4">
              <div className="text-6xl animate-bounce">🎁</div>
              <p className="text-xl font-bold text-center">Reward Requested!</p>
              <p className="text-sm text-muted-foreground text-center">
                Waiting for parent approval...
              </p>
            </div>
          ) : (
          <>
            <DialogHeader>
              <DialogTitle className="text-center text-xl">
                Redeem Reward?
              </DialogTitle>
              <DialogDescription className="text-center">
                Confirm you want to redeem this reward
              </DialogDescription>
            </DialogHeader>

            <div className="flex flex-col items-center gap-4 py-4">
              {/* Reward image or icon */}
              {reward.image_url ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img
                  src={reward.image_url}
                  alt={reward.title}
                  className="size-24 rounded-xl object-cover"
                />
              ) : (
                <div className="size-24 rounded-xl bg-gradient-to-br from-yellow-100 to-amber-200 flex items-center justify-center text-4xl">
                  &#127873;
                </div>
              )}

              <h3 className="text-lg font-bold text-center">{reward.title}</h3>
              {reward.description && (
                <p className="text-sm text-muted-foreground text-center">
                  {reward.description}
                </p>
              )}

              {/* Cost display */}
              <div className="flex items-center gap-4 rounded-xl bg-muted p-4 w-full">
                <div className="flex-1 text-center">
                  <p className="text-xs text-muted-foreground mb-1">Cost</p>
                  <StarBalance balance={reward.star_cost} size="lg" />
                </div>
                <div className="w-px h-10 bg-border" />
                <div className="flex-1 text-center">
                  <p className="text-xs text-muted-foreground mb-1">Your Balance</p>
                  <StarBalance balance={currentBalance} size="lg" />
                </div>
              </div>

              {!canAfford && (
                <p className="text-sm text-destructive font-medium">
                  You need {reward.star_cost - currentBalance} more stars!
                </p>
              )}

              {error && <p className="text-sm text-destructive">{error}</p>}
            </div>

            <DialogFooter className="flex-col gap-2 sm:flex-col">
              <Button
                onClick={handleRedeem}
                disabled={!canAfford || loading}
                className="min-h-[52px] text-base w-full bg-gradient-to-r from-yellow-500 to-amber-500 hover:from-yellow-600 hover:to-amber-600 text-white"
              >
                {loading ? 'Redeeming...' : `Redeem for ${reward.star_cost} \u2B50`}
              </Button>
              <Button
                variant="ghost"
                onClick={() => onOpenChange(false)}
                className="min-h-[44px] w-full"
              >
                Cancel
              </Button>
            </DialogFooter>
          </>
        )}
      </DialogContent>
    </Dialog>
    </>
  )
}
