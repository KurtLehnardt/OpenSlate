'use client'

import { useState, useTransition, useRef, useCallback } from 'react'
import { toast } from 'sonner'
import { Plus, X, Loader2, Sparkles, ClipboardPaste, Camera, Upload, ImageIcon } from 'lucide-react'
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
import { createRecipe, updateRecipe, parseRecipeText, extractRecipeFromPhoto, uploadRecipeImage } from '@/app/(dashboard)/meals/actions'
import type { Recipe, RecipeIngredient, GeneratedRecipe } from '@/types/database'

const UNITS = [
  '', 'cups', 'tbsp', 'tsp', 'oz', 'lbs', 'pieces', 'whole',
  'cloves', 'cans', 'ml', 'liters', 'grams', 'kg', 'slices', 'pinch',
]

const ACCEPTED_IMAGE_TYPES = 'image/jpeg,image/png,image/webp'

interface RecipeFormProps {
  recipe?: Recipe
  initialData?: GeneratedRecipe
  householdId: string
  onSaved: () => void
  onCancel: () => void
}

function fileToBase64(file: File): Promise<{ base64: string; mimeType: string }> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => {
      const result = reader.result as string
      // Strip data URL prefix: "data:image/jpeg;base64,..."
      const base64 = result.split(',')[1]
      resolve({ base64, mimeType: file.type })
    }
    reader.onerror = reject
    reader.readAsDataURL(file)
  })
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
  const [mode, setMode] = useState<'scan' | 'paste' | 'manual'>(
    recipe || initialData ? 'manual' : 'scan'
  )
  const [pasteText, setPasteText] = useState('')
  const [isParsing, startParsing] = useTransition()
  const [parsedByAI, setParsedByAI] = useState(!!initialData)
  const [pasteError, setPasteError] = useState<string | null>(null)
  const [source, setSource] = useState<string>(initialData ? 'ai_generated' : 'manual')

  // Photo scan state
  const [isScanning, startScanning] = useTransition()
  const scanInputRef = useRef<HTMLInputElement>(null)

  // Thumbnail state
  const [thumbnailPreview, setThumbnailPreview] = useState<string | null>(
    recipe?.image_url ?? null
  )
  const [thumbnailFile, setThumbnailFile] = useState<File | null>(null)
  const thumbnailInputRef = useRef<HTMLInputElement>(null)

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

  // Handle photo scan
  const handleScanFile = useCallback(async (file: File) => {
    if (!file.type.match(/^image\/(jpeg|png|webp)$/)) {
      toast.error('Please select a JPEG, PNG, or WebP image')
      return
    }

    startScanning(async () => {
      try {
        const { base64, mimeType } = await fileToBase64(file)
        const result = await extractRecipeFromPhoto(base64, mimeType, householdId)

        if (result.error) {
          if (result.error.includes('limit')) {
            setPasteError(result.error)
          } else {
            toast.error(result.error)
          }
          return
        }

        if (result.recipe) {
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
          setSource('photo_scan')
          setMode('manual')
          toast.success('Recipe scanned successfully — review and save')
        }
      } catch {
        toast.error('Failed to scan recipe from photo')
      }
    })
  }, [householdId])

  // Handle thumbnail selection
  function handleThumbnailSelect(file: File) {
    if (!file.type.match(/^image\/(jpeg|png|webp)$/)) {
      toast.error('Please select a JPEG, PNG, or WebP image')
      return
    }

    setThumbnailFile(file)
    // Show preview
    const reader = new FileReader()
    reader.onload = () => setThumbnailPreview(reader.result as string)
    reader.readAsDataURL(file)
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
          return
        }

        // Upload thumbnail if a new file was selected
        if (thumbnailFile) {
          const { base64, mimeType } = await fileToBase64(thumbnailFile)
          const uploadResult = await uploadRecipeImage(householdId, recipe.id, base64, mimeType)
          if (uploadResult.error) {
            toast.error(`Recipe saved but image upload failed: ${uploadResult.error}`)
          }
        }

        toast.success('Recipe updated')
        onSaved()
      } else {
        const result = await createRecipe(fd)
        if (result.error) {
          toast.error(result.error)
          return
        }

        // Upload thumbnail if a file was selected and we got a recipe ID back
        if (thumbnailFile && result.recipe) {
          const { base64, mimeType } = await fileToBase64(thumbnailFile)
          const uploadResult = await uploadRecipeImage(householdId, result.recipe.id, base64, mimeType)
          if (uploadResult.error) {
            toast.error(`Recipe created but image upload failed: ${uploadResult.error}`)
          }
        }

        toast.success('Recipe created')
        onSaved()
      }
    })
  }

  // Drag-and-drop handlers for scan mode
  const [isDragOver, setIsDragOver] = useState(false)

  function handleDragOver(e: React.DragEvent) {
    e.preventDefault()
    setIsDragOver(true)
  }

  function handleDragLeave(e: React.DragEvent) {
    e.preventDefault()
    setIsDragOver(false)
  }

  function handleDrop(e: React.DragEvent) {
    e.preventDefault()
    setIsDragOver(false)
    const file = e.dataTransfer.files[0]
    if (file) handleScanFile(file)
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
                {source === 'photo_scan' ? 'Scanned by AI' : 'Parsed by AI'}
              </Badge>
            )}
          </DialogTitle>
        </DialogHeader>

        {/* Tabs — only show when creating (not editing) */}
        {!recipe && (
          <div className="flex rounded-lg border border-input overflow-hidden">
            <button
              type="button"
              onClick={() => setMode('scan')}
              className={`flex-1 flex items-center justify-center gap-1.5 px-3 py-2 text-sm font-medium transition-colors ${
                mode === 'scan'
                  ? 'bg-primary text-primary-foreground'
                  : 'bg-transparent text-muted-foreground hover:bg-muted'
              }`}
            >
              <Camera className="size-4" />
              Scan Photo
            </button>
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
              Paste Text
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
              Manual
            </button>
          </div>
        )}

        {/* Scan mode — photo upload */}
        {mode === 'scan' && !recipe && (
          <div className="space-y-4">
            {pasteError && (
              <div className="rounded-lg border border-destructive/50 bg-destructive/10 p-3 text-sm text-destructive">
                {pasteError}
              </div>
            )}

            <div
              onDragOver={handleDragOver}
              onDragLeave={handleDragLeave}
              onDrop={handleDrop}
              onClick={() => scanInputRef.current?.click()}
              className={`flex flex-col items-center justify-center gap-3 rounded-xl border-2 border-dashed p-8 cursor-pointer transition-colors ${
                isDragOver
                  ? 'border-primary bg-primary/5'
                  : 'border-muted-foreground/25 hover:border-primary/50 hover:bg-muted/50'
              }`}
            >
              {isScanning ? (
                <>
                  <Loader2 className="size-8 animate-spin text-primary" />
                  <div className="text-center">
                    <p className="text-sm font-medium">Scanning recipe...</p>
                    <p className="text-xs text-muted-foreground mt-1">AI is reading your recipe photo</p>
                  </div>
                </>
              ) : (
                <>
                  <div className="flex items-center gap-2 text-muted-foreground">
                    <Camera className="size-6" />
                    <Upload className="size-6" />
                  </div>
                  <div className="text-center">
                    <p className="text-sm font-medium">Scan a recipe card or photo</p>
                    <p className="text-xs text-muted-foreground mt-1">
                      Drop an image here or tap to upload
                    </p>
                    <p className="text-xs text-muted-foreground">JPEG, PNG, or WebP</p>
                  </div>
                </>
              )}
              <input
                ref={scanInputRef}
                type="file"
                accept={ACCEPTED_IMAGE_TYPES}
                className="hidden"
                onChange={(e) => {
                  const file = e.target.files?.[0]
                  if (file) handleScanFile(file)
                  // Reset so the same file can be re-selected
                  e.target.value = ''
                }}
              />
            </div>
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

              {/* Recipe Image / Thumbnail */}
              <div>
                <Label>Recipe Image</Label>
                <div className="mt-1 flex items-center gap-3">
                  {thumbnailPreview ? (
                    <div className="relative">
                      <img
                        src={thumbnailPreview}
                        alt="Recipe thumbnail"
                        className="size-20 rounded-lg object-cover border"
                      />
                      <button
                        type="button"
                        onClick={() => {
                          setThumbnailPreview(null)
                          setThumbnailFile(null)
                        }}
                        className="absolute -top-1.5 -right-1.5 size-5 rounded-full bg-destructive text-destructive-foreground flex items-center justify-center"
                      >
                        <X className="size-3" />
                      </button>
                    </div>
                  ) : (
                    <div
                      onClick={() => thumbnailInputRef.current?.click()}
                      className="size-20 rounded-lg border-2 border-dashed border-muted-foreground/25 flex items-center justify-center cursor-pointer hover:border-primary/50 hover:bg-muted/50 transition-colors"
                    >
                      <ImageIcon className="size-6 text-muted-foreground" />
                    </div>
                  )}
                  <div className="flex-1">
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={() => thumbnailInputRef.current?.click()}
                      className="gap-1"
                    >
                      <Upload className="size-3" />
                      {thumbnailPreview ? 'Change Image' : 'Upload Image'}
                    </Button>
                    <p className="text-xs text-muted-foreground mt-1">JPEG, PNG, or WebP</p>
                  </div>
                  <input
                    ref={thumbnailInputRef}
                    type="file"
                    accept={ACCEPTED_IMAGE_TYPES}
                    className="hidden"
                    onChange={(e) => {
                      const file = e.target.files?.[0]
                      if (file) handleThumbnailSelect(file)
                      e.target.value = ''
                    }}
                  />
                </div>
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
                {isPending ? (
                  <>
                    <Loader2 className="size-4 animate-spin mr-1" />
                    Saving...
                  </>
                ) : (
                  recipe ? 'Update Recipe' : 'Create Recipe'
                )}
              </Button>
            </DialogFooter>
          </>
        )}
      </DialogContent>
    </Dialog>
  )
}
