'use client'

import { useState, useTransition } from 'react'
import { toast } from 'sonner'
import { Plus, X } from 'lucide-react'
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogFooter,
} from '@/components/ui/dialog'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { createRecipe, updateRecipe } from '@/app/(dashboard)/meals/actions'
import type { Recipe, RecipeIngredient, GeneratedRecipe } from '@/types/database'

const UNITS = [
  '', 'cups', 'tbsp', 'tsp', 'oz', 'lbs', 'pieces', 'whole',
  'cloves', 'cans', 'ml', 'liters', 'grams', 'kg', 'slices', 'pinch',
]

interface RecipeFormProps {
  recipe?: Recipe
  initialData?: GeneratedRecipe
  householdId: string
  onSaved: () => void
  onCancel: () => void
}

export function RecipeForm({
  recipe,
  initialData,
  householdId,
  onSaved,
  onCancel,
}: RecipeFormProps) {
  // initialData (from AI generator) pre-fills the form in "create" mode
  const seed = recipe ?? initialData
  const [title, setTitle] = useState(seed?.title ?? '')
  const [description, setDescription] = useState(seed?.description ?? '')
  const [ingredients, setIngredients] = useState<RecipeIngredient[]>(() => {
    const src = recipe ? recipe.ingredients : initialData?.ingredients
    if (src && Array.isArray(src) && src.length > 0) {
      return src as unknown as RecipeIngredient[]
    }
    return [{ item: '', quantity: '', unit: '' }]
  })
  const [instructions, setInstructions] = useState<string[]>(() => {
    const src = recipe ? recipe.instructions : initialData?.instructions
    if (src && Array.isArray(src) && src.length > 0) {
      return src as string[]
    }
    return ['']
  })
  const [tagsInput, setTagsInput] = useState(
    recipe?.tags.join(', ') ?? initialData?.tags.join(', ') ?? ''
  )
  const [isPending, startTransition] = useTransition()

  function addIngredient() {
    setIngredients((prev) => [...prev, { item: '', quantity: '', unit: '' }])
  }

  function removeIngredient(index: number) {
    setIngredients((prev) => prev.filter((_, i) => i !== index))
  }

  function updateIngredient(index: number, field: keyof RecipeIngredient, value: string) {
    setIngredients((prev) =>
      prev.map((ing, i) => (i === index ? { ...ing, [field]: value } : ing))
    )
  }

  function addInstruction() {
    setInstructions((prev) => [...prev, ''])
  }

  function removeInstruction(index: number) {
    setInstructions((prev) => prev.filter((_, i) => i !== index))
  }

  function updateInstruction(index: number, value: string) {
    setInstructions((prev) => prev.map((s, i) => (i === index ? value : s)))
  }

  function handleSubmit() {
    if (!title.trim()) {
      toast.error('Title is required')
      return
    }

    const validIngredients = ingredients.filter((ing) => ing.item.trim())
    if (validIngredients.length === 0) {
      toast.error('At least one ingredient is required')
      return
    }

    const validInstructions = instructions.filter((s) => s.trim())

    startTransition(async () => {
      const fd = new FormData()
      fd.set('householdId', householdId)
      fd.set('title', title.trim())
      fd.set('description', description.trim())
      fd.set('ingredients', JSON.stringify(validIngredients))
      fd.set('instructions', JSON.stringify(validInstructions))
      fd.set('tags', tagsInput)
      fd.set('source', initialData ? 'ai_generated' : 'manual')

      if (recipe) {
        fd.set('recipeId', recipe.id)
        const result = await updateRecipe(fd)
        if (result.error) {
          toast.error(result.error)
        } else {
          toast.success('Recipe updated')
          onSaved()
        }
      } else {
        const result = await createRecipe(fd)
        if (result.error) {
          toast.error(result.error)
        } else {
          toast.success('Recipe created')
          onSaved()
        }
      }
    })
  }

  return (
    <Dialog open onOpenChange={(open) => { if (!open) onCancel() }}>
      <DialogContent className="sm:max-w-lg max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{recipe ? 'Edit Recipe' : 'New Recipe'}</DialogTitle>
        </DialogHeader>

        <div className="space-y-4">
          {/* Title */}
          <div>
            <Label htmlFor="recipe-title">Title *</Label>
            <Input
              id="recipe-title"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="Recipe title"
            />
          </div>

          {/* Description */}
          <div>
            <Label htmlFor="recipe-desc">Description</Label>
            <textarea
              id="recipe-desc"
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="Brief description..."
              className="flex min-h-[60px] w-full rounded-lg border border-input bg-transparent px-3 py-2 text-sm placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              rows={2}
            />
          </div>

          {/* Ingredients */}
          <div>
            <Label>Ingredients *</Label>
            <div className="space-y-2 mt-1">
              {ingredients.map((ing, i) => (
                <div key={i} className="flex items-center gap-1.5">
                  <Input
                    placeholder="Item"
                    value={ing.item}
                    onChange={(e) => updateIngredient(i, 'item', e.target.value)}
                    className="flex-1"
                  />
                  <Input
                    placeholder="Qty"
                    value={ing.quantity}
                    onChange={(e) => updateIngredient(i, 'quantity', e.target.value)}
                    className="w-16"
                  />
                  <select
                    value={ing.unit}
                    onChange={(e) => updateIngredient(i, 'unit', e.target.value)}
                    className="h-8 rounded-lg border border-input bg-transparent px-2 text-sm"
                  >
                    {UNITS.map((u) => (
                      <option key={u} value={u}>
                        {u || 'unit'}
                      </option>
                    ))}
                  </select>
                  <button
                    onClick={() => removeIngredient(i)}
                    className="size-8 flex items-center justify-center rounded-lg text-muted-foreground hover:text-destructive hover:bg-muted transition-colors shrink-0"
                  >
                    <X className="size-4" />
                  </button>
                </div>
              ))}
              <Button variant="outline" size="sm" onClick={addIngredient} className="gap-1">
                <Plus className="size-3" />
                Add Ingredient
              </Button>
            </div>
          </div>

          {/* Instructions */}
          <div>
            <Label>Instructions</Label>
            <div className="space-y-2 mt-1">
              {instructions.map((step, i) => (
                <div key={i} className="flex items-center gap-1.5">
                  <span className="text-xs text-muted-foreground w-5 text-right shrink-0">
                    {i + 1}.
                  </span>
                  <Input
                    placeholder={`Step ${i + 1}`}
                    value={step}
                    onChange={(e) => updateInstruction(i, e.target.value)}
                    className="flex-1"
                  />
                  <button
                    onClick={() => removeInstruction(i)}
                    className="size-8 flex items-center justify-center rounded-lg text-muted-foreground hover:text-destructive hover:bg-muted transition-colors shrink-0"
                  >
                    <X className="size-4" />
                  </button>
                </div>
              ))}
              <Button variant="outline" size="sm" onClick={addInstruction} className="gap-1">
                <Plus className="size-3" />
                Add Step
              </Button>
            </div>
          </div>

          {/* Tags */}
          <div>
            <Label htmlFor="recipe-tags">Tags (comma-separated)</Label>
            <Input
              id="recipe-tags"
              value={tagsInput}
              onChange={(e) => setTagsInput(e.target.value)}
              placeholder="e.g. quick, vegetarian, kid-friendly"
            />
          </div>
        </div>

        <DialogFooter>
          <Button variant="outline" onClick={onCancel} className="min-h-[44px]">
            Cancel
          </Button>
          <Button onClick={handleSubmit} disabled={isPending} className="min-h-[44px]">
            {recipe ? 'Update Recipe' : 'Create Recipe'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
