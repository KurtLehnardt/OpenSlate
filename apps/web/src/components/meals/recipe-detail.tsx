'use client'

import { useTransition } from 'react'
import { toast } from 'sonner'
import { Pencil, Trash2 } from 'lucide-react'
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogFooter,
} from '@/components/ui/dialog'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { AddToGroceryButton } from '@/components/meals/add-to-grocery-button'
import { deleteRecipe } from '@/app/(dashboard)/meals/actions'
import type { Recipe, RecipeIngredient } from '@/types/database'

interface RecipeDetailProps {
  recipe: Recipe
  onClose: () => void
  onEdit: () => void
  onDeleted: () => void
  householdId: string
}

export function RecipeDetail({
  recipe,
  onClose,
  onEdit,
  onDeleted,
  householdId,
}: RecipeDetailProps) {
  const [isPending, startTransition] = useTransition()

  const ingredients = Array.isArray(recipe.ingredients)
    ? (recipe.ingredients as unknown as RecipeIngredient[])
    : []

  const instructions = Array.isArray(recipe.instructions)
    ? (recipe.instructions as string[])
    : []

  function handleDelete() {
    if (!confirm('Delete this recipe?')) return
    startTransition(async () => {
      const result = await deleteRecipe(recipe.id)
      if (result.error) {
        toast.error(result.error)
      } else {
        toast.success('Recipe deleted')
        onDeleted()
      }
    })
  }

  return (
    <Dialog open onOpenChange={(open) => { if (!open) onClose() }}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{recipe.title}</DialogTitle>
        </DialogHeader>

        {recipe.description && (
          <p className="text-sm text-muted-foreground">{recipe.description}</p>
        )}

        <div className="flex flex-wrap gap-1.5">
          <Badge variant="outline">{recipe.source}</Badge>
          {recipe.tags.map((tag) => (
            <Badge key={tag} variant="secondary">
              {tag}
            </Badge>
          ))}
        </div>

        {ingredients.length > 0 && (
          <div>
            <h3 className="text-sm font-semibold mb-2">Ingredients</h3>
            <ul className="space-y-1">
              {ingredients.map((ing, i) => (
                <li key={i} className="text-sm flex gap-1">
                  <span className="text-muted-foreground">
                    {[ing.quantity, ing.unit].filter(Boolean).join(' ')}
                  </span>
                  <span>{ing.item}</span>
                </li>
              ))}
            </ul>
          </div>
        )}

        {instructions.length > 0 && (
          <div>
            <h3 className="text-sm font-semibold mb-2">Instructions</h3>
            <ol className="space-y-2 list-decimal list-inside">
              {instructions.map((step, i) => (
                <li key={i} className="text-sm">
                  {step}
                </li>
              ))}
            </ol>
          </div>
        )}

        <DialogFooter className="flex-row gap-2 sm:justify-between">
          <div className="flex items-center gap-2">
            <Button
              variant="outline"
              onClick={onEdit}
              className="min-h-[44px] gap-1"
            >
              <Pencil className="size-4" />
              Edit
            </Button>
            <Button
              variant="destructive"
              onClick={handleDelete}
              disabled={isPending}
              className="min-h-[44px] gap-1"
            >
              <Trash2 className="size-4" />
              Delete
            </Button>
          </div>
          <AddToGroceryButton recipeId={recipe.id} householdId={householdId} />
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
