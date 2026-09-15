'use client'

import { useState, useTransition } from 'react'
import { Sparkles, Loader2, X } from 'lucide-react'
import { toast } from 'sonner'
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Button } from '@/components/ui/button'
import { Label } from '@/components/ui/label'
import { Badge } from '@/components/ui/badge'
import { generateAIRecipe, saveAIRecipe } from '@/app/(dashboard)/meals/actions'
import type { GeneratedRecipe, RecipeIngredient } from '@/types/database'

const CUISINE_OPTIONS = [
  'Italian',
  'Mexican',
  'Asian',
  'Mediterranean',
  'American',
  'Indian',
  'French',
  'Thai',
  'Japanese',
  'Middle Eastern',
]

const DIETARY_OPTIONS = [
  'Vegetarian',
  'Vegan',
  'Gluten-Free',
  'Dairy-Free',
  'Nut-Free',
  'Low-Carb',
  'Keto',
  'Paleo',
]

interface AIRecipeGeneratorProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  householdId: string
  onRecipeSaved: () => void
  onEditAndSave?: (recipe: GeneratedRecipe) => void
}

export function AIRecipeGenerator({
  open,
  onOpenChange,
  householdId,
  onRecipeSaved,
  onEditAndSave,
}: AIRecipeGeneratorProps) {
  const [prompt, setPrompt] = useState('')
  const [cuisine, setCuisine] = useState('')
  const [dietary, setDietary] = useState<Set<string>>(new Set())
  const [generatedRecipe, setGeneratedRecipe] = useState<GeneratedRecipe | null>(null)
  const [remaining, setRemaining] = useState<number | null>(null)
  const [isGenerating, startGenerating] = useTransition()
  const [isSaving, startSaving] = useTransition()
  const [error, setError] = useState<string | null>(null)

  function toggleDietary(option: string) {
    setDietary((prev) => {
      const next = new Set(prev)
      if (next.has(option)) {
        next.delete(option)
      } else {
        next.add(option)
      }
      return next
    })
  }

  function handleGenerate() {
    if (!prompt.trim()) {
      toast.error('Please describe what you want to cook')
      return
    }

    setError(null)
    startGenerating(async () => {
      const fd = new FormData()
      fd.set('householdId', householdId)
      fd.set('prompt', prompt.trim())
      if (cuisine) fd.set('cuisine', cuisine)
      if (dietary.size > 0) fd.set('dietaryRestrictions', Array.from(dietary).join(','))

      const result = await generateAIRecipe(fd)
      if (result.error) {
        if (result.error.includes('limit')) {
          setError(result.error)
        } else {
          toast.error(result.error)
        }
        return
      }

      if (result.recipe) {
        setGeneratedRecipe(result.recipe)
      }
      if (result.remaining !== undefined) {
        setRemaining(result.remaining ?? null)
      }
    })
  }

  function handleSave() {
    if (!generatedRecipe) return

    startSaving(async () => {
      const fd = new FormData()
      fd.set('householdId', householdId)
      fd.set('recipeJson', JSON.stringify(generatedRecipe))

      const result = await saveAIRecipe(fd)
      if (result.error) {
        toast.error(result.error)
        return
      }

      toast.success('Recipe saved to your Recipe Box')
      handleClose()
      onRecipeSaved()
    })
  }

  function handleEditAndSave() {
    if (!generatedRecipe || !onEditAndSave) return
    handleClose()
    onEditAndSave(generatedRecipe)
  }

  function handleTryAgain() {
    setGeneratedRecipe(null)
    setError(null)
  }

  function handleClose() {
    setPrompt('')
    setCuisine('')
    setDietary(new Set())
    setGeneratedRecipe(null)
    setRemaining(null)
    setError(null)
    onOpenChange(false)
  }

  return (
    <Dialog open={open} onOpenChange={(o) => { if (!o) handleClose() }}>
      <DialogContent className="sm:max-w-lg max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Sparkles className="size-5 text-amber-500" />
            AI Recipe Generator
          </DialogTitle>
        </DialogHeader>

        {error && (
          <div className="rounded-lg border border-destructive/50 bg-destructive/10 p-3 text-sm text-destructive">
            {error}
          </div>
        )}

        {!generatedRecipe ? (
          <div className="space-y-4">
            {/* Prompt */}
            <div>
              <Label htmlFor="ai-prompt">What do you want to cook? *</Label>
              <textarea
                id="ai-prompt"
                value={prompt}
                onChange={(e) => setPrompt(e.target.value)}
                placeholder="e.g., quick vegetarian pasta for 4"
                className="flex min-h-[80px] w-full rounded-lg border border-input bg-transparent px-3 py-2 text-sm placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring mt-1"
                rows={3}
              />
            </div>

            {/* Cuisine */}
            <div>
              <Label htmlFor="ai-cuisine">Cuisine (optional)</Label>
              <select
                id="ai-cuisine"
                value={cuisine}
                onChange={(e) => setCuisine(e.target.value)}
                className="flex h-10 w-full rounded-lg border border-input bg-transparent px-3 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring mt-1"
              >
                <option value="">Any cuisine</option>
                {CUISINE_OPTIONS.map((c) => (
                  <option key={c} value={c}>{c}</option>
                ))}
              </select>
            </div>

            {/* Dietary restrictions */}
            <div>
              <Label>Dietary restrictions (optional)</Label>
              <div className="flex flex-wrap gap-1.5 mt-1">
                {DIETARY_OPTIONS.map((option) => (
                  <button
                    key={option}
                    type="button"
                    onClick={() => toggleDietary(option)}
                    className={`inline-flex items-center rounded-full px-2.5 py-1 text-xs font-medium transition-colors min-h-[32px] ${
                      dietary.has(option)
                        ? 'bg-primary text-primary-foreground'
                        : 'bg-muted text-muted-foreground hover:bg-muted/80'
                    }`}
                  >
                    {option}
                  </button>
                ))}
              </div>
            </div>

            {remaining !== null && (
              <p className="text-xs text-muted-foreground">
                {remaining} generation{remaining !== 1 ? 's' : ''} remaining this month
              </p>
            )}

            <Button
              onClick={handleGenerate}
              disabled={isGenerating || !prompt.trim()}
              className="w-full min-h-[48px] gap-2"
            >
              {isGenerating ? (
                <>
                  <Loader2 className="size-4 animate-spin" />
                  Sidekick is cooking up a recipe...
                </>
              ) : (
                <>
                  <Sparkles className="size-4" />
                  Generate Recipe
                </>
              )}
            </Button>
          </div>
        ) : (
          <div className="space-y-4">
            {/* Recipe preview */}
            <div>
              <h3 className="text-lg font-semibold">{generatedRecipe.title}</h3>
              {generatedRecipe.description && (
                <p className="text-sm text-muted-foreground mt-1">
                  {generatedRecipe.description}
                </p>
              )}
            </div>

            {generatedRecipe.tags.length > 0 && (
              <div className="flex flex-wrap gap-1.5">
                {generatedRecipe.tags.map((tag) => (
                  <Badge key={tag} variant="secondary" className="text-xs">
                    {tag}
                  </Badge>
                ))}
              </div>
            )}

            {/* Ingredients */}
            <div>
              <h4 className="text-sm font-semibold mb-1">Ingredients</h4>
              <ul className="space-y-0.5">
                {generatedRecipe.ingredients.map((ing: RecipeIngredient, i: number) => (
                  <li key={i} className="text-sm text-muted-foreground">
                    {[ing.quantity, ing.unit, ing.item].filter(Boolean).join(' ')}
                  </li>
                ))}
              </ul>
            </div>

            {/* Instructions */}
            <div>
              <h4 className="text-sm font-semibold mb-1">Instructions</h4>
              <ol className="space-y-1 list-decimal list-inside">
                {generatedRecipe.instructions.map((step: string, i: number) => (
                  <li key={i} className="text-sm text-muted-foreground">
                    {step}
                  </li>
                ))}
              </ol>
            </div>

            {remaining !== null && (
              <p className="text-xs text-muted-foreground">
                {remaining} generation{remaining !== 1 ? 's' : ''} remaining this month
              </p>
            )}

            {/* Actions */}
            <div className="flex flex-col gap-2">
              <Button
                onClick={handleSave}
                disabled={isSaving}
                className="min-h-[48px] gap-2"
              >
                {isSaving ? (
                  <Loader2 className="size-4 animate-spin" />
                ) : (
                  <Sparkles className="size-4" />
                )}
                Save to Recipe Box
              </Button>

              {onEditAndSave && (
                <Button
                  variant="outline"
                  onClick={handleEditAndSave}
                  className="min-h-[48px]"
                >
                  Edit &amp; Save
                </Button>
              )}

              <Button
                variant="ghost"
                onClick={handleTryAgain}
                disabled={isGenerating}
                className="min-h-[48px]"
              >
                Try Again
              </Button>
            </div>
          </div>
        )}
      </DialogContent>
    </Dialog>
  )
}
