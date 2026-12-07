'use client'

import { useState, useCallback, useTransition } from 'react'
import dynamic from 'next/dynamic'
import { ChevronLeft, ChevronRight, ShoppingCart, BookOpen, Sparkles } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { useRealtime } from '@/lib/hooks/use-realtime'
import { getMeals, getRecipes } from '@/app/(dashboard)/meals/actions'
import { MealCell } from '@/components/meals/meal-cell'
import { MealAssignDialog } from '@/components/meals/meal-assign-dialog'
import { RecipeBrowser } from '@/components/meals/recipe-browser'
import { RecipeDetail } from '@/components/meals/recipe-detail'
import { RecipeForm } from '@/components/meals/recipe-form'
import { AddToGroceryButton } from '@/components/meals/add-to-grocery-button'
import { SendToGroceryButton } from '@/components/grocery/send-to-grocery-button'
import type { GroceryService } from '@/lib/grocery-config'
// Both generators are heavy leaves that only matter once a user opens them.
// Statically imported AND always mounted (only `open={false}`), they sat in
// first-load JS on every visit to /meals. There were zero next/dynamic uses
// anywhere in the repo before this.
const AIRecipeGenerator = dynamic(
  () => import('@/components/meals/ai-recipe-generator').then((m) => m.AIRecipeGenerator),
  { ssr: false }
)
const AIMealPlanGenerator = dynamic(
  () => import('@/components/meals/ai-meal-plan-generator').then((m) => m.AIMealPlanGenerator),
  { ssr: false }
)
import type { Recipe, MealType, GeneratedRecipe } from '@/types/database'

const MEAL_TYPES: MealType[] = ['breakfast', 'lunch', 'dinner', 'snack']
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

interface SelectedSlot {
  date: string
  mealType: MealType
  meal: MealWithRecipe | null
}

interface MealsViewProps {
  initialMeals: MealWithRecipe[]
  initialRecipes: Recipe[]
  householdId: string
  initialWeekStart: string
  preferredDeliveryService?: GroceryService
}

function getWeekDays(weekStart: string): { date: string; dayName: string; dateLabel: string }[] {
  const days: { date: string; dayName: string; dateLabel: string }[] = []
  const start = new Date(weekStart + 'T12:00:00')
  for (let i = 0; i < 7; i++) {
    const d = new Date(start)
    d.setDate(d.getDate() + i)
    const iso = d.toISOString().split('T')[0]
    days.push({
      date: iso,
      dayName: d.toLocaleDateString('en-US', { weekday: 'short' }),
      dateLabel: d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' }),
    })
  }
  return days
}

function shiftWeek(weekStart: string, delta: number): string {
  const d = new Date(weekStart + 'T12:00:00')
  d.setDate(d.getDate() + delta * 7)
  return d.toISOString().split('T')[0]
}

function getWeekEnd(weekStart: string): string {
  const d = new Date(weekStart + 'T12:00:00')
  d.setDate(d.getDate() + 6)
  return d.toISOString().split('T')[0]
}

export function MealsView({
  initialMeals,
  initialRecipes,
  householdId,
  initialWeekStart,
  preferredDeliveryService = 'walmart',
}: MealsViewProps) {
  const [meals, setMeals] = useState<MealWithRecipe[]>(initialMeals)
  const [recipes, setRecipes] = useState<Recipe[]>(initialRecipes)
  const [weekStart, setWeekStart] = useState(initialWeekStart)
  const [selectedSlot, setSelectedSlot] = useState<SelectedSlot | null>(null)
  const [showRecipeBrowser, setShowRecipeBrowser] = useState(false)
  const [selectedRecipe, setSelectedRecipe] = useState<Recipe | null>(null)
  const [editingRecipe, setEditingRecipe] = useState<Recipe | undefined>()
  const [showRecipeForm, setShowRecipeForm] = useState(false)
  const [showAIRecipeGenerator, setShowAIRecipeGenerator] = useState(false)
  const [showAIMealPlanGenerator, setShowAIMealPlanGenerator] = useState(false)
  const [aiRecipeForEdit, setAiRecipeForEdit] = useState<GeneratedRecipe | null>(null)
  const [isPending, startTransition] = useTransition()

  const weekEnd = getWeekEnd(weekStart)
  const weekDays = getWeekDays(weekStart)

  const weekLabel = new Date(weekStart + 'T12:00:00').toLocaleDateString('en-US', {
    month: 'long',
    day: 'numeric',
    year: 'numeric',
  })

  function getMealForSlot(date: string, mealType: MealType): MealWithRecipe | null {
    return meals.find((m) => m.date === date && m.meal_type === mealType) ?? null
  }

  const refreshMeals = useCallback(
    (ws?: string) => {
      const start = ws ?? weekStart
      const end = getWeekEnd(start)
      startTransition(async () => {
        const result = await getMeals(householdId, start, end)
        if (result.meals) setMeals(result.meals as MealWithRecipe[])
      })
    },
    [householdId, weekStart]
  )

  const refreshRecipes = useCallback(() => {
    startTransition(async () => {
      const result = await getRecipes(householdId)
      if (result.recipes) setRecipes(result.recipes)
    })
  }, [householdId])

  const refreshAll = useCallback(() => {
    refreshMeals()
    refreshRecipes()
  }, [refreshMeals, refreshRecipes])

  useRealtime({
    table: 'meals',
    filter: `household_id=eq.${householdId}`,
    onInsert: () => refreshMeals(),
    onUpdate: () => refreshMeals(),
    onDelete: () => refreshMeals(),
  })

  useRealtime({
    table: 'recipes',
    filter: `household_id=eq.${householdId}`,
    onInsert: refreshRecipes,
    onUpdate: refreshRecipes,
    onDelete: refreshRecipes,
  })

  function handleWeekChange(delta: number) {
    const newWeek = shiftWeek(weekStart, delta)
    setWeekStart(newWeek)
    refreshMeals(newWeek)
  }

  function handleCellClick(date: string, mealType: MealType) {
    const meal = getMealForSlot(date, mealType)
    setSelectedSlot({ date, mealType, meal })
  }

  function handleRecipeSelect(recipe: Recipe) {
    setSelectedRecipe(recipe)
    setShowRecipeBrowser(false)
  }

  function handleRecipeFormSaved() {
    setShowRecipeForm(false)
    setEditingRecipe(undefined)
    setAiRecipeForEdit(null)
    refreshRecipes()
  }

  function handleRecipeDeleted() {
    setSelectedRecipe(null)
    refreshRecipes()
  }

  function handleAIEditAndSave(generated: GeneratedRecipe) {
    // Store the AI recipe data, then open the form in "create" mode.
    // We set aiRecipeForEdit so we can pass it as initialData to the form.
    setAiRecipeForEdit(generated)
    setEditingRecipe(undefined)
    setShowRecipeForm(true)
  }

  if (showRecipeBrowser) {
    return (
      <div className="space-y-4 w-full">
        <Button
          variant="outline"
          onClick={() => setShowRecipeBrowser(false)}
          className="min-h-[44px] gap-1"
        >
          <ChevronLeft className="size-4" />
          Back to Meals
        </Button>
        <RecipeBrowser
          recipes={recipes}
          householdId={householdId}
          onSelectRecipe={handleRecipeSelect}
          onCreateRecipe={() => {
            setEditingRecipe(undefined)
            setShowRecipeForm(true)
          }}
          onAIGenerate={() => setShowAIRecipeGenerator(true)}
        />
        {selectedRecipe && (
          <RecipeDetail
            recipe={selectedRecipe}
            onClose={() => setSelectedRecipe(null)}
            onEdit={() => {
              setEditingRecipe(selectedRecipe)
              setSelectedRecipe(null)
              setShowRecipeForm(true)
            }}
            onDeleted={handleRecipeDeleted}
            householdId={householdId}
          />
        )}
        {showRecipeForm && (
          <RecipeForm
            recipe={editingRecipe}
            initialData={aiRecipeForEdit ?? undefined}
            householdId={householdId}
            onSaved={handleRecipeFormSaved}
            onCancel={() => {
              setShowRecipeForm(false)
              setEditingRecipe(undefined)
              setAiRecipeForEdit(null)
            }}
          />
        )}
        {showAIRecipeGenerator && (
          <AIRecipeGenerator
            open={showAIRecipeGenerator}
            onOpenChange={setShowAIRecipeGenerator}
            householdId={householdId}
            onRecipeSaved={refreshRecipes}
            onEditAndSave={handleAIEditAndSave}
          />
        )}
      </div>
    )
  }

  return (
    <div className="space-y-4 w-full">
      {/* Header */}
      <div className="flex items-center justify-between">
        <h1 className="text-2xl font-bold">Meals</h1>
        <div className="flex items-center gap-2">
          <Button
            variant="outline"
            onClick={() => setShowAIMealPlanGenerator(true)}
            className="min-h-[44px] gap-1"
          >
            <Sparkles className="size-4 text-amber-500" />
            <span className="hidden sm:inline">Generate Week</span>
          </Button>
          <Button
            variant="outline"
            onClick={() => setShowRecipeBrowser(true)}
            className="min-h-[44px] gap-1"
          >
            <BookOpen className="size-4" />
            <span className="hidden sm:inline">Recipes</span>
          </Button>
          <AddToGroceryButton
            weekStart={weekStart}
            weekEnd={weekEnd}
            householdId={householdId}
          />
          <SendToGroceryButton
            householdId={householdId}
            preferredService={preferredDeliveryService}
            weekStart={weekStart}
            weekEnd={weekEnd}
          />
        </div>
      </div>

      {/* Week navigation */}
      <div className="flex items-center justify-between">
        <Button
          variant="ghost"
          size="icon"
          onClick={() => handleWeekChange(-1)}
          disabled={isPending}
          className="min-h-[44px] min-w-[44px]"
        >
          <ChevronLeft className="size-5" />
        </Button>
        <span className="text-sm font-medium">Week of {weekLabel}</span>
        <Button
          variant="ghost"
          size="icon"
          onClick={() => handleWeekChange(1)}
          disabled={isPending}
          className="min-h-[44px] min-w-[44px]"
        >
          <ChevronRight className="size-5" />
        </Button>
      </div>

      {/* Desktop grid: 7 columns */}
      <div className="hidden md:grid grid-cols-[auto_repeat(7,1fr)] gap-1">
        {/* Header row */}
        <div /> {/* empty corner */}
        {weekDays.map((day) => (
          <div key={day.date} className="text-center py-2">
            <div className="text-xs font-semibold text-muted-foreground">{day.dayName}</div>
            <div className="text-xs text-muted-foreground">{day.dateLabel}</div>
          </div>
        ))}

        {/* Meal type rows */}
        {MEAL_TYPES.map((mealType) => (
          <div key={mealType} className="contents">
            <div className="flex items-center pr-2">
              <span className="text-xs font-medium text-muted-foreground whitespace-nowrap">
                {MEAL_TYPE_LABELS[mealType]}
              </span>
            </div>
            {weekDays.map((day) => (
              <div key={`${day.date}-${mealType}`} className="flex p-0.5">
                <MealCell
                  meal={getMealForSlot(day.date, mealType)}
                  date={day.date}
                  mealType={mealType}
                  onEdit={() => handleCellClick(day.date, mealType)}
                />
              </div>
            ))}
          </div>
        ))}
      </div>

      {/* Mobile layout: day cards */}
      <div className="md:hidden space-y-4">
        {weekDays.map((day) => (
          <div key={day.date} className="rounded-xl border bg-card p-3">
            <h3 className="text-sm font-semibold mb-2">
              {day.dayName}, {day.dateLabel}
            </h3>
            <div className="space-y-1.5">
              {MEAL_TYPES.map((mealType) => (
                <div key={mealType} className="flex items-center gap-2">
                  <span className="text-xs text-muted-foreground w-16 shrink-0">
                    {MEAL_TYPE_LABELS[mealType]}
                  </span>
                  <div className="flex-1">
                    <MealCell
                      meal={getMealForSlot(day.date, mealType)}
                      date={day.date}
                      mealType={mealType}
                      onEdit={() => handleCellClick(day.date, mealType)}
                    />
                  </div>
                </div>
              ))}
            </div>
          </div>
        ))}
      </div>

      {/* Assign dialog */}
      {selectedSlot && (
        <MealAssignDialog
          open={!!selectedSlot}
          onOpenChange={(open) => { if (!open) setSelectedSlot(null) }}
          date={selectedSlot.date}
          mealType={selectedSlot.mealType}
          existingMeal={selectedSlot.meal ? {
            id: selectedSlot.meal.id,
            title: selectedSlot.meal.title,
            recipe_id: selectedSlot.meal.recipe_id,
          } : null}
          recipes={recipes}
          householdId={householdId}
          onSaved={refreshAll}
        />
      )}

      {/* Recipe form (from meals view) */}
      {showRecipeForm && (
        <RecipeForm
          recipe={editingRecipe}
          initialData={aiRecipeForEdit ?? undefined}
          householdId={householdId}
          onSaved={handleRecipeFormSaved}
          onCancel={() => {
            setShowRecipeForm(false)
            setEditingRecipe(undefined)
            setAiRecipeForEdit(null)
          }}
        />
      )}

      {/* AI Recipe Generator */}
      {showAIRecipeGenerator && (
        <AIRecipeGenerator
          open={showAIRecipeGenerator}
          onOpenChange={setShowAIRecipeGenerator}
          householdId={householdId}
          onRecipeSaved={refreshRecipes}
          onEditAndSave={handleAIEditAndSave}
        />
      )}

      {/* AI Meal Plan Generator */}
      {showAIMealPlanGenerator && (
        <AIMealPlanGenerator
          open={showAIMealPlanGenerator}
          onOpenChange={setShowAIMealPlanGenerator}
          householdId={householdId}
          weekStart={weekStart}
          existingMeals={meals}
          onPlanAccepted={refreshAll}
        />
      )}
    </div>
  )
}
