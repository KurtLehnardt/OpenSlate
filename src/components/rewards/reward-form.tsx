'use client'

import { useState } from 'react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { useHousehold } from '@/lib/hooks/use-household'
import { createReward, updateReward } from '@/app/(dashboard)/rewards/actions'
import type { Reward } from '@/types/database'

export function RewardFormDialog({
  open,
  onOpenChange,
  reward,
  onSaved,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  reward?: Reward
  onSaved: () => void
}) {
  const { household } = useHousehold()
  const isEditing = !!reward

  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState(false)
  const [starCost, setStarCost] = useState(reward?.star_cost ?? 5)

  async function handleSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault()
    setLoading(true)
    setError(null)

    const form = e.currentTarget
    const formData = new FormData()

    formData.set('householdId', household.id)
    formData.set('title', (form.elements.namedItem('title') as HTMLInputElement).value)
    formData.set(
      'description',
      (form.elements.namedItem('description') as HTMLTextAreaElement).value
    )
    formData.set('star_cost', String(starCost))
    formData.set(
      'image_url',
      (form.elements.namedItem('image_url') as HTMLInputElement).value
    )

    if (isEditing) {
      formData.set('rewardId', reward.id)
    }

    const action = isEditing ? updateReward : createReward
    const result = await action(formData)

    if (result?.error) {
      setError(result.error)
      setLoading(false)
    } else {
      setLoading(false)
      onOpenChange(false)
      onSaved()
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{isEditing ? 'Edit Reward' : 'New Reward'}</DialogTitle>
          <DialogDescription>
            {isEditing
              ? 'Update reward details'
              : 'Create a reward kids can redeem with stars'}
          </DialogDescription>
        </DialogHeader>
        <form onSubmit={handleSubmit} className="space-y-4">
          {/* Title */}
          <div className="space-y-2">
            <Label htmlFor="reward-title">Title</Label>
            <Input
              id="reward-title"
              name="title"
              type="text"
              placeholder="e.g., Extra screen time"
              defaultValue={reward?.title}
              required
              className="h-12"
            />
          </div>

          {/* Description */}
          <div className="space-y-2">
            <Label htmlFor="reward-description">Description</Label>
            <textarea
              id="reward-description"
              name="description"
              placeholder="Optional description"
              defaultValue={reward?.description ?? ''}
              className="flex min-h-[80px] w-full rounded-lg border border-input bg-background px-3 py-2 text-sm ring-offset-background placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
            />
          </div>

          {/* Star Cost */}
          <div className="space-y-2">
            <Label htmlFor="star-cost">Star cost</Label>
            <div className="flex items-center gap-3">
              <Input
                id="star-cost"
                name="star_cost"
                type="number"
                min="1"
                max="100"
                value={starCost}
                onChange={(e) => setStarCost(parseInt(e.target.value) || 1)}
                className="h-12 w-24"
              />
              <span className="text-yellow-500 text-lg">&#11088;</span>
            </div>
          </div>

          {/* Image URL */}
          <div className="space-y-2">
            <Label htmlFor="image-url">Image URL (optional)</Label>
            <Input
              id="image-url"
              name="image_url"
              type="url"
              placeholder="https://..."
              defaultValue={reward?.image_url ?? ''}
              className="h-12"
            />
          </div>

          {error && <p className="text-sm text-destructive">{error}</p>}

          <DialogFooter>
            <Button type="submit" className="min-h-[48px]" disabled={loading}>
              {loading
                ? isEditing
                  ? 'Saving...'
                  : 'Creating...'
                : isEditing
                  ? 'Save Changes'
                  : 'Create Reward'}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
