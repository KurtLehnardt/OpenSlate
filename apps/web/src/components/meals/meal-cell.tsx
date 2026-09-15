'use client'

import { Plus } from 'lucide-react'
import type { MealType } from '@/types/database'

interface MealWithRecipe {
  id: string
  household_id: string
  date: string
  meal_type: string
  title: string
  recipe_id: string | null
  created_at: string
  updated_at: string
  recipe?: { id: string; title: string } | null
}

interface MealCellProps {
  meal: MealWithRecipe | null
  date: string
  mealType: MealType
  onEdit: () => void
}

const mealTypeColors: Record<MealType, string> = {
  breakfast: 'bg-amber-50 dark:bg-amber-950/20',
  lunch: 'bg-green-50 dark:bg-green-950/20',
  dinner: 'bg-blue-50 dark:bg-blue-950/20',
  snack: 'bg-purple-50 dark:bg-purple-950/20',
}

export function MealCell({ meal, mealType, onEdit }: MealCellProps) {
  const bgColor = mealTypeColors[mealType] ?? ''

  if (!meal) {
    return (
      <button
        onClick={onEdit}
        className={`flex items-center justify-center rounded-lg border-2 border-dashed border-muted-foreground/40 min-h-[48px] w-full transition-colors hover:bg-muted/50 hover:border-primary/50 ${bgColor}`}
      >
        <div className="size-8 rounded-full border-2 border-muted-foreground/40 flex items-center justify-center">
          <Plus className="size-5 text-muted-foreground/70" />
        </div>
      </button>
    )
  }

  return (
    <button
      onClick={onEdit}
      className={`flex flex-col items-start gap-0.5 rounded-lg border p-2 min-h-[48px] w-full text-left transition-colors hover:bg-muted/50 ${bgColor}`}
    >
      <span className="text-sm font-medium truncate w-full">{meal.title}</span>
      {meal.recipe_id && meal.recipe && (
        <span className="text-[10px] text-muted-foreground bg-muted rounded px-1 py-0.5 truncate max-w-full">
          Recipe
        </span>
      )}
    </button>
  )
}
