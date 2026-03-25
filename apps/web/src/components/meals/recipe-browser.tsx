'use client'

import { useState, useMemo } from 'react'
import { Search, Plus, Sparkles } from 'lucide-react'
import { Input } from '@/components/ui/input'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import type { Recipe, RecipeIngredient } from '@/types/database'

interface RecipeBrowserProps {
  recipes: Recipe[]
  householdId: string
  onSelectRecipe: (recipe: Recipe) => void
  onCreateRecipe: () => void
  onAIGenerate?: () => void
}

export function RecipeBrowser({
  recipes,
  onSelectRecipe,
  onCreateRecipe,
  onAIGenerate,
}: RecipeBrowserProps) {
  const [search, setSearch] = useState('')
  const [activeTags, setActiveTags] = useState<Set<string>>(new Set())

  const allTags = useMemo(() => {
    const tags = new Set<string>()
    for (const r of recipes) {
      for (const t of r.tags) tags.add(t)
    }
    return Array.from(tags).sort()
  }, [recipes])

  const filtered = useMemo(() => {
    return recipes.filter((r) => {
      const matchesSearch = r.title.toLowerCase().includes(search.toLowerCase())
      const matchesTags =
        activeTags.size === 0 || r.tags.some((t) => activeTags.has(t))
      return matchesSearch && matchesTags
    })
  }, [recipes, search, activeTags])

  function toggleTag(tag: string) {
    setActiveTags((prev) => {
      const next = new Set(prev)
      if (next.has(tag)) {
        next.delete(tag)
      } else {
        next.add(tag)
      }
      return next
    })
  }

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <h2 className="text-lg font-semibold">Recipes</h2>
        <div className="flex items-center gap-2">
          {onAIGenerate && (
            <Button variant="outline" onClick={onAIGenerate} className="min-h-[44px] gap-1">
              <Sparkles className="size-4 text-amber-500" />
              AI Generate
            </Button>
          )}
          <Button onClick={onCreateRecipe} className="min-h-[44px] gap-1">
            <Plus className="size-4" />
            Add Recipe
          </Button>
        </div>
      </div>

      <div className="relative">
        <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 size-4 text-muted-foreground" />
        <Input
          placeholder="Search recipes..."
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          className="pl-9"
        />
      </div>

      {allTags.length > 0 && (
        <div className="flex flex-wrap gap-1.5">
          {allTags.map((tag) => (
            <button
              key={tag}
              onClick={() => toggleTag(tag)}
              className={`inline-flex items-center rounded-full px-2.5 py-1 text-xs font-medium transition-colors ${
                activeTags.has(tag)
                  ? 'bg-primary text-primary-foreground'
                  : 'bg-muted text-muted-foreground hover:bg-muted/80'
              }`}
            >
              {tag}
            </button>
          ))}
        </div>
      )}

      {filtered.length === 0 ? (
        <div className="text-center py-12 text-muted-foreground">
          <p className="text-lg font-medium">No recipes found</p>
          <p className="text-sm mt-1">
            {recipes.length === 0
              ? 'Add your first recipe to get started.'
              : 'Try adjusting your search or filters.'}
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          {filtered.map((recipe) => {
            const ingredients = Array.isArray(recipe.ingredients)
              ? (recipe.ingredients as unknown as RecipeIngredient[])
              : []
            return (
              <button
                key={recipe.id}
                onClick={() => onSelectRecipe(recipe)}
                className="text-left rounded-xl border bg-card p-3 hover:bg-muted/50 transition-colors flex gap-3"
              >
                {/* Thumbnail */}
                {recipe.image_url ? (
                  <img
                    src={recipe.image_url}
                    alt={recipe.title}
                    className="size-12 rounded-lg object-cover shrink-0"
                  />
                ) : (
                  <div className="size-12 rounded-lg bg-muted flex items-center justify-center shrink-0">
                    <span className="text-lg font-semibold text-muted-foreground">
                      {recipe.title.charAt(0).toUpperCase()}
                    </span>
                  </div>
                )}
                <div className="min-w-0 flex-1">
                  <h3 className="font-medium text-sm truncate">{recipe.title}</h3>
                  {recipe.tags.length > 0 && (
                    <div className="flex flex-wrap gap-1 mt-1.5">
                      {recipe.tags.slice(0, 3).map((tag) => (
                        <Badge key={tag} variant="secondary" className="text-[10px]">
                          {tag}
                        </Badge>
                      ))}
                    </div>
                  )}
                  <p className="text-xs text-muted-foreground mt-1.5">
                    {ingredients.length} ingredient{ingredients.length !== 1 ? 's' : ''}
                  </p>
                </div>
              </button>
            )
          })}
        </div>
      )}
    </div>
  )
}
