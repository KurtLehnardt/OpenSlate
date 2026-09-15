'use client'

import { useState, useTransition } from 'react'
import { Sparkles, Loader2, RefreshCw, X, Check } from 'lucide-react'
import { toast } from 'sonner'
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import {
  generateAIMealPlan,
  acceptMealPlan,
  regenerateMealSlot,
} from '@/app/(dashboard)/meals/actions'
import type {
  GeneratedMealPlan,
  GeneratedMealSlot,
  MealType,
} from '@/types/database'

const MEAL_TYPE_LABELS: Record<MealType, string> = {
  breakfast: 'Breakfast',
  lunch: 'Lunch',
  dinner: 'Dinner',
  snack: 'Snack',
}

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

interface AIMealPlanGeneratorProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  householdId: string
  weekStart: string
  existingMeals: MealWithRecipe[]
  onPlanAccepted: () => void
}

function formatDayHeader(dateStr: string): { dayName: string; dateLabel: string } {
  const d = new Date(dateStr + 'T12:00:00')
  return {
    dayName: d.toLocaleDateString('en-US', { weekday: 'short' }),
    dateLabel: d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' }),
  }
}

export function AIMealPlanGenerator({
  open,
  onOpenChange,
  householdId,
  weekStart,
  existingMeals,
  onPlanAccepted,
}: AIMealPlanGeneratorProps) {
  const [plan, setPlan] = useState<GeneratedMealPlan | null>(null)
  const [remaining, setRemaining] = useState<number | null>(null)
  const [isGenerating, startGenerating] = useTransition()
  const [isAccepting, startAccepting] = useTransition()
  const [swappingSlot, setSwappingSlot] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  function handleGenerate() {
    setError(null)
    startGenerating(async () => {
      const fd = new FormData()
      fd.set('householdId', householdId)
      fd.set('weekStart', weekStart)

      const result = await generateAIMealPlan(fd)
      if (result.error) {
        if (result.error.includes('limit')) {
          setError(result.error)
        } else {
          toast.error(result.error)
        }
        return
      }

      if (result.plan) {
        setPlan(result.plan)
      }
      if (result.remaining !== undefined) {
        setRemaining(result.remaining ?? null)
      }
    })
  }

  function handleAccept() {
    if (!plan) return

    startAccepting(async () => {
      const result = await acceptMealPlan(JSON.stringify(plan), householdId)
      if (result.error) {
        toast.error(result.error)
        return
      }

      toast.success(
        `Meal plan saved! ${result.mealsCreated} meals, ${result.recipesCreated} new recipes created.`
      )
      handleClose()
      onPlanAccepted()
    })
  }

  const [isSwapping, startSwapping] = useTransition()

  function handleSwap(dayIndex: number, mealIndex: number, date: string, mealType: string) {
    if (!plan) return

    const slotKey = `${date}-${mealType}`
    setSwappingSlot(slotKey)

    startSwapping(async () => {
      const fd = new FormData()
      fd.set('householdId', householdId)
      fd.set('mealType', mealType)
      fd.set('date', date)

      // Build context from surrounding meals
      const otherMeals = plan.days
        .flatMap((d) => d.meals)
        .map((m) => m.title)
        .join(', ')
      fd.set('context', `Other planned meals: ${otherMeals}`)

      const result = await regenerateMealSlot(fd)
      setSwappingSlot(null)

      if (result.error) {
        toast.error(result.error)
        return
      }

      if (result.slot) {
        setPlan((prev) => {
          if (!prev) return prev
          const updated = { ...prev, days: [...prev.days] }
          updated.days[dayIndex] = {
            ...updated.days[dayIndex],
            meals: [...updated.days[dayIndex].meals],
          }
          updated.days[dayIndex].meals[mealIndex] = result.slot as GeneratedMealSlot
          return updated
        })
      }
      if (result.remaining !== undefined) {
        setRemaining(result.remaining ?? null)
      }
    })
  }

  function handleRemoveSlot(dayIndex: number, mealIndex: number) {
    setPlan((prev) => {
      if (!prev) return prev
      const updated = { ...prev, days: [...prev.days] }
      updated.days[dayIndex] = {
        ...updated.days[dayIndex],
        meals: updated.days[dayIndex].meals.filter((_, i) => i !== mealIndex),
      }
      return updated
    })
  }

  function handleClose() {
    setPlan(null)
    setRemaining(null)
    setError(null)
    setSwappingSlot(null)
    onOpenChange(false)
  }

  return (
    <Dialog open={open} onOpenChange={(o) => { if (!o) handleClose() }}>
      <DialogContent className="sm:max-w-2xl max-h-[90vh] flex flex-col overflow-hidden">
        <DialogHeader className="shrink-0">
          <DialogTitle className="flex items-center gap-2">
            <Sparkles className="size-5 text-amber-500" />
            AI Meal Plan Generator
          </DialogTitle>
        </DialogHeader>

        {error && (
          <div className="shrink-0 rounded-lg border border-destructive/50 bg-destructive/10 p-3 text-sm text-destructive">
            {error}
          </div>
        )}

        {!plan ? (
          <div className="space-y-4">
            <p className="text-sm text-muted-foreground">
              Generate a full week of meals based on your household preferences and existing recipes.
            </p>

            {remaining !== null && (
              <p className="text-xs text-muted-foreground">
                {remaining} generation{remaining !== 1 ? 's' : ''} remaining this month
              </p>
            )}

            <Button
              onClick={handleGenerate}
              disabled={isGenerating}
              className="w-full min-h-[48px] gap-2"
            >
              {isGenerating ? (
                <>
                  <Loader2 className="size-4 animate-spin" />
                  Sidekick is planning your week...
                </>
              ) : (
                <>
                  <Sparkles className="size-4" />
                  Generate Week
                </>
              )}
            </Button>
          </div>
        ) : (
          <div className="flex flex-col min-h-0 flex-1">
            {/* Scrollable plan area */}
            <div className="flex-1 overflow-y-auto space-y-3 pr-1">
            {/* Desktop: grid layout */}
            <div className="hidden md:grid grid-cols-1 gap-3">
              {plan.days.map((day, dayIndex) => {
                const { dayName, dateLabel } = formatDayHeader(day.date)
                return (
                  <div key={day.date} className="rounded-xl border bg-card p-3">
                    <h3 className="text-sm font-semibold mb-2">
                      {dayName}, {dateLabel}
                    </h3>
                    <div className="grid grid-cols-2 lg:grid-cols-4 gap-2">
                      {day.meals.map((meal, mealIndex) => {
                        const slotKey = `${day.date}-${meal.mealType}`
                        const isSwapping = swappingSlot === slotKey
                        return (
                          <div
                            key={slotKey}
                            className="rounded-lg border bg-background p-2 text-sm space-y-1"
                          >
                            <div className="text-[10px] font-medium text-muted-foreground uppercase tracking-wide">
                              {MEAL_TYPE_LABELS[meal.mealType]}
                            </div>
                            <div className="font-medium text-xs truncate" title={meal.title}>
                              {meal.title}
                            </div>
                            <div>
                              {meal.isExisting ? (
                                <Badge variant="secondary" className="text-[10px]">
                                  From Recipe Box
                                </Badge>
                              ) : (
                                <Badge className="text-[10px] bg-amber-500/10 text-amber-600 border-amber-500/20">
                                  New Recipe
                                </Badge>
                              )}
                            </div>
                            <div className="flex gap-1 pt-0.5">
                              <button
                                onClick={() => handleSwap(dayIndex, mealIndex, day.date, meal.mealType)}
                                disabled={isSwapping}
                                className="inline-flex items-center justify-center rounded px-1.5 py-0.5 text-[10px] text-muted-foreground hover:bg-muted transition-colors min-h-[28px] min-w-[48px]"
                              >
                                {isSwapping ? (
                                  <Loader2 className="size-3 animate-spin" />
                                ) : (
                                  <RefreshCw className="size-3 mr-0.5" />
                                )}
                                Swap
                              </button>
                              <button
                                onClick={() => handleRemoveSlot(dayIndex, mealIndex)}
                                className="inline-flex items-center justify-center rounded px-1.5 py-0.5 text-[10px] text-muted-foreground hover:text-destructive hover:bg-muted transition-colors min-h-[28px] min-w-[48px]"
                              >
                                <X className="size-3 mr-0.5" />
                                Remove
                              </button>
                            </div>
                          </div>
                        )
                      })}
                    </div>
                  </div>
                )
              })}
            </div>

            {/* Mobile: scrollable day cards */}
            <div className="md:hidden space-y-3">
              {plan.days.map((day, dayIndex) => {
                const { dayName, dateLabel } = formatDayHeader(day.date)
                return (
                  <div key={day.date} className="rounded-xl border bg-card p-3">
                    <h3 className="text-sm font-semibold mb-2">
                      {dayName}, {dateLabel}
                    </h3>
                    <div className="space-y-2">
                      {day.meals.map((meal, mealIndex) => {
                        const slotKey = `${day.date}-${meal.mealType}`
                        const isSwapping = swappingSlot === slotKey
                        return (
                          <div
                            key={slotKey}
                            className="flex items-center gap-2"
                          >
                            <span className="text-xs text-muted-foreground w-16 shrink-0">
                              {MEAL_TYPE_LABELS[meal.mealType]}
                            </span>
                            <div className="flex-1 min-w-0">
                              <div className="text-sm font-medium truncate">{meal.title}</div>
                              <div className="mt-0.5">
                                {meal.isExisting ? (
                                  <Badge variant="secondary" className="text-[10px]">
                                    From Recipe Box
                                  </Badge>
                                ) : (
                                  <Badge className="text-[10px] bg-amber-500/10 text-amber-600 border-amber-500/20">
                                    New Recipe
                                  </Badge>
                                )}
                              </div>
                            </div>
                            <div className="flex gap-1 shrink-0">
                              <button
                                onClick={() => handleSwap(dayIndex, mealIndex, day.date, meal.mealType)}
                                disabled={isSwapping}
                                className="size-10 flex items-center justify-center rounded-lg text-muted-foreground hover:bg-muted transition-colors"
                              >
                                {isSwapping ? (
                                  <Loader2 className="size-4 animate-spin" />
                                ) : (
                                  <RefreshCw className="size-4" />
                                )}
                              </button>
                              <button
                                onClick={() => handleRemoveSlot(dayIndex, mealIndex)}
                                className="size-10 flex items-center justify-center rounded-lg text-muted-foreground hover:text-destructive hover:bg-muted transition-colors"
                              >
                                <X className="size-4" />
                              </button>
                            </div>
                          </div>
                        )
                      })}
                    </div>
                  </div>
                )
              })}
            </div>

            {remaining !== null && (
              <p className="text-xs text-muted-foreground">
                {remaining} generation{remaining !== 1 ? 's' : ''} remaining this month
              </p>
            )}
            </div>{/* end scrollable area */}

            {/* Fixed bottom actions */}
            <div className="shrink-0 flex flex-col sm:flex-row gap-2 pt-3 border-t mt-2">
              <Button
                onClick={handleAccept}
                disabled={isAccepting}
                className="flex-1 min-h-[48px] gap-2"
              >
                {isAccepting ? (
                  <Loader2 className="size-4 animate-spin" />
                ) : (
                  <Check className="size-4" />
                )}
                Accept Plan
              </Button>
              <Button
                variant="outline"
                onClick={handleGenerate}
                disabled={isGenerating}
                className="flex-1 min-h-[48px] gap-2"
              >
                {isGenerating ? (
                  <Loader2 className="size-4 animate-spin" />
                ) : (
                  <RefreshCw className="size-4" />
                )}
                Regenerate All
              </Button>
              <Button
                variant="ghost"
                onClick={handleClose}
                className="sm:w-auto min-h-[48px]"
              >
                Cancel
              </Button>
            </div>
          </div>
        )}
      </DialogContent>
    </Dialog>
  )
}
