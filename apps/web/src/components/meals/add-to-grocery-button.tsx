'use client'

import { useState } from 'react'
import { ShoppingCart, Loader2 } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import {
  addRecipeToGroceryList,
  addWeekToGroceryList,
} from '@/app/(dashboard)/meals/actions'

interface AddToGroceryButtonProps {
  recipeId?: string
  weekStart?: string
  weekEnd?: string
  householdId: string
}

export function AddToGroceryButton({
  recipeId,
  weekStart,
  weekEnd,
  householdId,
}: AddToGroceryButtonProps) {
  const [loading, setLoading] = useState(false)

  async function handleClick() {
    setLoading(true)
    try {
      if (recipeId) {
        const result = await addRecipeToGroceryList(recipeId)
        if (result.error) {
          toast.error(result.error)
        } else {
          toast.success(`Added ${result.itemsAdded} items to grocery list`)
        }
      } else if (weekStart && weekEnd) {
        const result = await addWeekToGroceryList(householdId, weekStart, weekEnd)
        if (result.error) {
          toast.error(result.error)
        } else {
          toast.success(`Added ${result.itemsAdded} items to grocery list`)
        }
      }
    } catch {
      toast.error('Failed to add items to grocery list')
    } finally {
      setLoading(false)
    }
  }

  return (
    <Button
      variant="outline"
      onClick={handleClick}
      disabled={loading}
      className="min-h-[48px] gap-2"
    >
      {loading ? (
        <Loader2 className="size-4 animate-spin" />
      ) : (
        <ShoppingCart className="size-4" />
      )}
      Add to Grocery List
    </Button>
  )
}
