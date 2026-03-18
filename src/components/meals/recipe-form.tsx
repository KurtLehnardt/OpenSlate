'use client'

import { useState, useTransition } from 'react'
import { toast } from 'sonner'
import { Plus, X, Loader2, Sparkles, ClipboardPaste } from 'lucide-react'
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
import { Badge } from '@/components/ui/badge'
import { createRecipe, updateRecipe, parseRecipeText } from '@/app/(dashboard)/meals/actions'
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
    recipe?.tags?.join(', ') ?? initialData?.tags?.join(', ') ?? ''
  )
  const [isPending, startTransition] = useTransition()

  // Paste recipe state
  const [mode, setMode] = useState<'paste' | 'manual'>(
    recipe || initialData ? 'manual' : 'paste'
  )
  const [pasteText, setPasteText] = useState('')
  const [isParsing, startParsing] = useTransition()
  const [parsedByAI, setParsedByAI] = useState(!!initialData)
  const [pasteError, setPasteError] = useState<string | null>(null)
  const [source, setSource] = useState<string>(initialData ? 'ai_generated' : 'manual')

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

  function handleParse() {
    if (!pasteText.trim()) {
      toast.error('Please paste some recipe text first')
      return
    }

    setPasteError(null)
    startParsing(async () => {
      const fd = new FormData()
      fd.set('householdId', householdId)
      fd.set('text', pasteText.trim())

      const result = await parseRecipeText(fd)
      if (result.error) {
        if (result.error.includes('limit')) {
          setPasteError(result.error)
        } else {
          toast.error(result.error)
        }
        return
      }

      if (result.recipe) {
        // Pre-fill form fields with parsed data
        setTitle(result.recipe.title)
        setDescription(result.recipe.description ?? '')
        setIngredients(
          result.recipe.ingredients.length > 0
            ? (result.recipe.ingredients as unknown as RecipeIngredient[])
            : [{ item: '', quantity: '', unit: '' }]
        )
        setInstructions(
          result.recipe.instructions.length > 0
            ? result.recipe.instructions
            : ['']
        )
        setTagsInput(result.recipe.tags.join(', '))
        setParsedByAI(true)
        setSource('ai_generated')
        setMode('manual')
        toast.success('Recipe parsed successfully — review and save')
      }
    })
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
      fd.set('source', source)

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
          <DialogTitle className="flex items-center gap-2">
            {recipe ? 'Edit Recipe' : 'New Recipe'}
            {parsedByAI && (
              <Badge variant="secondary" className="text-xs gap-1">
                <Sparkles className="size-3" />
                Parsed by AI
              </Badge>
            )}
          </DialogTitle>
        </DialogHeader>

        {/* Tabs — only show when creating (not editing) */}
        {!recipe && (
          <div className="flex rounded-lg border border-input overflow-hidden">
            <button
              type="button"
              onClick={() => setMode('paste')}
              className={`flex-1 flex items-center justify-center gap-1.5 px-3 py-2 text-sm font-medium transition-colors ${
                mode === 'paste'
                  ? 'bg-primary text-primary-foreground'
                  : 'bg-transparent text-muted-foreground hover:bg-muted'
              }`}
            >
              <ClipboardPaste className="size-4" />
              Paste Recipe
            </button>
            <button
              type="button"
              onClick={() => setMode('manual')}
              className={`flex-1 flex items-center justify-center gap-1.5 px-3 py-2 text-sm font-medium transition-colors ${
                mode === 'manual'
                  ? 'bg-primary text-primary-foreground'
                  : 'bg-transparent text-muted-foreground hover:bg-muted'
              }`}
            >
              <Plus className="size-4" />
              Manual Entry
            </button>
          </div>
        )}

        {/* Paste mode */}
        {mode === 'paste' && !recipe && (
          <div className="space-y-4">
            {pasteError && (
              <div className="rounded-lg border border-destructive/50 bg-destructive/10 p-3 text-sm text-destructive">
                {pasteError}
              </div>
            )}

            <div>
              <Label htmlFor="paste-text">Paste recipe text</Label>
              <textarea
                id="paste-text"
                value={pasteText}
                onChange={(e) => setPasteText(e.target.value)}
                placeholder="Paste recipe text from a blog, website, or any source..."
                className="flex min-h-[200px] w-full rounded-lg border border-input bg-transparent px-3 py-2 text-sm placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring mt-1"
                rows={8}
              />
            </div>

            <Button
              onClick={handleParse}
              disabled={isParsing || !pasteText.trim()}
              className="w-full min-h-[48px] gap-2"
            >
              {isParsing ? (
                <>
                  <Loader2 className="size-4 animate-spin" />
                  Sidekick is reading your recipe...
                </>
              ) : (
                <>
                  <Sparkles className="size-4" />
                  Parse with AI
                </>
              )}
            </Button>
          </div>
        )}

        {/* Manual mode (existing form) */}
        {(mode === 'manual' || recipe) && (
          <>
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
          </>
        )}
      </DialogContent>
    </Dialog>
  )
}
