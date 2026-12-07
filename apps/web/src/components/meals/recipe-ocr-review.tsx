'use client'

import { useReducer, useTransition } from 'react'
import { toast } from 'sonner'
import { Loader2, Plus, ScanText, X, TriangleAlert } from 'lucide-react'
import { DialogFooter } from '@/components/ui/dialog'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { createRecipe } from '@/app/(dashboard)/meals/actions'
import {
  availableTags,
  buildCreateRecipeFormData,
  buildSaveFields,
  canSave,
  initReviewState,
  isDietSuggestion,
  isTagSelected,
  reviewReducer,
} from '@/lib/ocr/review-state'
import { TagChipSelect } from './tag-chip-select'

const textareaClass =
  'flex w-full rounded-lg border border-input bg-transparent px-3 py-2 text-sm placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring'

interface RecipeOcrReviewProps {
  /** Text recognized from the photo. */
  text: string
  householdId: string
  onSaved: () => void
  /** The AI scan ran first, so the photo was already sent to the server and the AI provider. */
  photoSentToServer?: boolean
  /** Back out: nothing has been saved. */
  onCancel: () => void
}

/**
 * Review screen for a recipe read from a photo. Shows the recognized text and
 * the fields parsed from it, all editable. Nothing is saved until the user
 * presses Save; Cancel discards everything.
 */
export function RecipeOcrReview({ text, householdId, photoSentToServer = false, onSaved, onCancel }: RecipeOcrReviewProps) {
  const [state, dispatch] = useReducer(reviewReducer, text, initReviewState)
  const [isSaving, startSaving] = useTransition()

  function handleSave() {
    if (!canSave(state)) {
      toast.error('A title and at least one ingredient are required')
      return
    }
    const fields = buildSaveFields(state)
    startSaving(async () => {
      // source is 'imported', one of the values the recipes.source check constraint allows.
      const fd = buildCreateRecipeFormData(householdId, fields)
      const result = await createRecipe(fd)
      if (result.error) {
        toast.error(result.error)
        return
      }
      toast.success('Recipe saved')
      onSaved()
    })
  }

  return (
    <>
      <div className="space-y-4">
        <p className="text-sm text-muted-foreground">
          {photoSentToServer
            ? 'The AI scan ran first, so the photo was sent to the server and the AI provider; the text below was then read on this device. '
            : 'Read on this device. The photo was not uploaded. '}
          Check everything below, fix mistakes, then save. Nothing is saved until you press Save.
        </p>

        {state.warnings.length > 0 && (
          <div
            role="status"
            className="flex gap-2 rounded-lg border border-amber-500/40 bg-amber-500/10 p-3 text-xs text-amber-900 dark:text-amber-200"
          >
            <TriangleAlert className="mt-0.5 size-4 shrink-0" />
            <ul className="space-y-0.5">
              {state.warnings.map((w) => (
                <li key={w}>{w}</li>
              ))}
            </ul>
          </div>
        )}

        {/* Recognized text */}
        <div>
          <Label htmlFor="ocr-text">Recognized text</Label>
          <textarea
            id="ocr-text"
            value={state.rawText}
            onChange={(e) => dispatch({ type: 'rawTextChanged', text: e.target.value })}
            className={`${textareaClass} mt-1 min-h-[140px] font-mono text-xs`}
            rows={7}
            spellCheck={false}
          />
          <div className="mt-1.5 flex flex-wrap items-center gap-2">
            <Button type="button" variant="outline" size="sm" className="gap-1" onClick={() => dispatch({ type: 'reparse' })}>
              <ScanText className="size-3" />
              Update fields from this text
            </Button>
            {state.edited && (
              <span className="text-xs text-muted-foreground">This replaces edits made to the fields below.</span>
            )}
          </div>
        </div>

        {/* Title */}
        <div>
          <Label htmlFor="ocr-title">Title *</Label>
          <Input
            id="ocr-title"
            value={state.title}
            onChange={(e) => dispatch({ type: 'setTitle', value: e.target.value })}
            placeholder="Recipe title"
          />
        </div>

        {/* Servings and times */}
        <div className="grid grid-cols-3 gap-2">
          {(
            [
              ['servings', 'Servings'],
              ['prepTime', 'Prep time'],
              ['cookTime', 'Cook time'],
            ] as const
          ).map(([field, label]) => (
            <div key={field}>
              <Label htmlFor={`ocr-${field}`} className="text-xs">
                {label}
              </Label>
              <Input
                id={`ocr-${field}`}
                value={state[field]}
                onChange={(e) => dispatch({ type: 'setMeta', field, value: e.target.value })}
                placeholder="Optional"
              />
            </div>
          ))}
        </div>

        {/* Ingredients */}
        <div>
          <Label>Ingredients *</Label>
          <div className="mt-1 space-y-2">
            {state.ingredients.map((line, i) => (
              <div key={i} className="flex items-center gap-1.5">
                <Input
                  value={line}
                  onChange={(e) => dispatch({ type: 'setIngredient', index: i, value: e.target.value })}
                  placeholder="e.g. 2 cups flour"
                  aria-label={`Ingredient ${i + 1}`}
                  className="flex-1"
                />
                <button
                  type="button"
                  onClick={() => dispatch({ type: 'removeIngredient', index: i })}
                  aria-label={`Remove ingredient ${i + 1}`}
                  className="flex size-11 shrink-0 items-center justify-center rounded-lg text-muted-foreground transition-colors hover:bg-muted hover:text-destructive"
                >
                  <X className="size-4" />
                </button>
              </div>
            ))}
            <Button type="button" variant="outline" size="sm" className="gap-1" onClick={() => dispatch({ type: 'addIngredient' })}>
              <Plus className="size-3" />
              Add Ingredient
            </Button>
          </div>
        </div>

        {/* Steps */}
        <div>
          <Label>Instructions</Label>
          <div className="mt-1 space-y-2">
            {state.steps.map((step, i) => (
              <div key={i} className="flex items-start gap-1.5">
                <span className="w-5 shrink-0 pt-2 text-right text-xs text-muted-foreground">{i + 1}.</span>
                <textarea
                  value={step}
                  onChange={(e) => dispatch({ type: 'setStep', index: i, value: e.target.value })}
                  placeholder={`Step ${i + 1}`}
                  aria-label={`Step ${i + 1}`}
                  rows={2}
                  className={`${textareaClass} flex-1`}
                />
                <button
                  type="button"
                  onClick={() => dispatch({ type: 'removeStep', index: i })}
                  aria-label={`Remove step ${i + 1}`}
                  className="flex size-11 shrink-0 items-center justify-center rounded-lg text-muted-foreground transition-colors hover:bg-muted hover:text-destructive"
                >
                  <X className="size-4" />
                </button>
              </div>
            ))}
            <Button type="button" variant="outline" size="sm" className="gap-1" onClick={() => dispatch({ type: 'addStep' })}>
              <Plus className="size-3" />
              Add Step
            </Button>
          </div>
        </div>

        {/* Tags */}
        <div>
          <Label>Tags</Label>
          <p className="mb-1.5 text-xs text-muted-foreground">
            Suggested from the recipe. Tap to turn on or off.
          </p>
          <p className="mb-1.5 text-xs font-medium text-amber-900 dark:text-amber-200">
            Check dietary tags yourself. Vegetarian, Vegan and Gluten-free are never turned on for you
            {state.dietSuggestions.length > 0 ? ' (suggested ones have a dashed outline and a ?)' : ''}; these tags can reach the meal planner.
          </p>
          <TagChipSelect
            options={availableTags(state)}
            selected={(tag) => isTagSelected(state, tag)}
            suggested={(tag) => isDietSuggestion(state, tag)}
            onToggle={(tag) => dispatch({ type: 'toggleTag', tag })}
            onAdd={(tag) => dispatch({ type: 'addTag', tag })}
          />
        </div>
      </div>

      <DialogFooter>
        <Button variant="outline" onClick={onCancel} disabled={isSaving} className="min-h-[44px]">
          Cancel
        </Button>
        <Button onClick={handleSave} disabled={isSaving || !canSave(state)} className="min-h-[44px]">
          {isSaving ? (
            <>
              <Loader2 className="mr-1 size-4 animate-spin" />
              Saving...
            </>
          ) : (
            'Save Recipe'
          )}
        </Button>
      </DialogFooter>
    </>
  )
}
