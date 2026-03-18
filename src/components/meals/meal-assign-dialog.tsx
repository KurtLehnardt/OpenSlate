'use client'

import { useState, useTransition } from 'react'
import { toast } from 'sonner'
import { Trash2, Search } from 'lucide-react'
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogFooter,
} from '@/components/ui/dialog'
import { Tabs, TabsList, TabsTrigger, TabsContent } from '@/components/ui/tabs'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { upsertMeal, deleteMeal } from '@/app/(dashboard)/meals/actions'
import type { MealType, Recipe } from '@/types/database'

interface ExistingMeal {
  id: string
  title: string
  recipe_id: string | null
}

interface MealAssignDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  date: string
  mealType: MealType
  existingMeal?: ExistingMeal | null
  recipes: Recipe[]
  householdId: string
  onSaved: () => void
}

export function MealAssignDialog({
  open,
  onOpenChange,
  date,
  mealType,
  existingMeal,
  recipes,
  householdId,
  onSaved,
}: MealAssignDialogProps) {
  const [tab, setTab] = useState<string>('recipe')
  const [search, setSearch] = useState('')
  const [freeText, setFreeText] = useState(existingMeal?.title ?? '')
  const [isPending, startTransition] = useTransition()

  const filtered = recipes.filter((r) =>
    r.title.toLowerCase().includes(search.toLowerCase())
  )

  function handleSelectRecipe(recipe: Recipe) {
    startTransition(async () => {
      const fd = new FormData()
      fd.set('householdId', householdId)
      fd.set('date', date)
      fd.set('mealType', mealType)
      fd.set('title', recipe.title)
      fd.set('recipeId', recipe.id)

      const result = await upsertMeal(fd)
      if (result.error) {
        toast.error(result.error)
      } else {
        toast.success('Meal saved')
        onSaved()
        onOpenChange(false)
      }
    })
  }

  function handleSaveFreeText() {
    if (!freeText.trim()) return
    startTransition(async () => {
      const fd = new FormData()
      fd.set('householdId', householdId)
      fd.set('date', date)
      fd.set('mealType', mealType)
      fd.set('title', freeText.trim())

      const result = await upsertMeal(fd)
      if (result.error) {
        toast.error(result.error)
      } else {
        toast.success('Meal saved')
        onSaved()
        onOpenChange(false)
      }
    })
  }

  function handleDelete() {
    if (!existingMeal) return
    startTransition(async () => {
      const result = await deleteMeal(existingMeal.id)
      if (result.error) {
        toast.error(result.error)
      } else {
        toast.success('Meal removed')
        onSaved()
        onOpenChange(false)
      }
    })
  }

  const dayLabel = new Date(date + 'T12:00:00').toLocaleDateString('en-US', {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
  })

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>
            {existingMeal ? 'Edit' : 'Add'} {mealType.charAt(0).toUpperCase() + mealType.slice(1)} — {dayLabel}
          </DialogTitle>
        </DialogHeader>

        <Tabs value={tab} onValueChange={(v) => setTab(v as string)}>
          <TabsList className="w-full">
            <TabsTrigger value="recipe">Choose Recipe</TabsTrigger>
            <TabsTrigger value="freetext">Free Text</TabsTrigger>
          </TabsList>

          <TabsContent value="recipe" className="mt-3">
            <div className="relative mb-3">
              <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 size-4 text-muted-foreground" />
              <Input
                placeholder="Search recipes..."
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                className="pl-9"
              />
            </div>
            <div className="max-h-64 overflow-y-auto space-y-1">
              {filtered.length === 0 ? (
                <p className="text-sm text-muted-foreground text-center py-4">
                  No recipes found
                </p>
              ) : (
                filtered.map((recipe) => (
                  <button
                    key={recipe.id}
                    onClick={() => handleSelectRecipe(recipe)}
                    disabled={isPending}
                    className="w-full text-left rounded-lg px-3 py-2 hover:bg-muted transition-colors min-h-[44px] flex items-center gap-2"
                  >
                    <span className="text-sm font-medium truncate flex-1">
                      {recipe.title}
                    </span>
                    {recipe.tags.length > 0 && (
                      <span className="text-[10px] text-muted-foreground bg-muted rounded px-1.5 py-0.5 shrink-0">
                        {recipe.tags[0]}
                      </span>
                    )}
                  </button>
                ))
              )}
            </div>
          </TabsContent>

          <TabsContent value="freetext" className="mt-3 space-y-3">
            <Input
              placeholder="e.g. Leftover pasta"
              value={freeText}
              onChange={(e) => setFreeText(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') handleSaveFreeText()
              }}
            />
            <Button
              onClick={handleSaveFreeText}
              disabled={isPending || !freeText.trim()}
              className="w-full min-h-[48px]"
            >
              Save
            </Button>
          </TabsContent>
        </Tabs>

        {existingMeal && (
          <DialogFooter>
            <Button
              variant="destructive"
              onClick={handleDelete}
              disabled={isPending}
              className="min-h-[44px] gap-2"
            >
              <Trash2 className="size-4" />
              Remove Meal
            </Button>
          </DialogFooter>
        )}
      </DialogContent>
    </Dialog>
  )
}
