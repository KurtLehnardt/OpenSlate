'use client'

import { useState } from 'react'
import { Plus } from 'lucide-react'
import { Input } from '@/components/ui/input'
import { Button } from '@/components/ui/button'
import { MAX_TAG_LENGTH } from '@/lib/ocr/review-state'

interface TagChipSelectProps {
  /** Every chip to show. */
  options: string[]
  selected: (tag: string) => boolean
  /** Suggested but not selected (dietary tags): drawn with a dashed outline. */
  suggested?: (tag: string) => boolean
  onToggle: (tag: string) => void
  /** Called with a new tag typed by the user; the chip appears selected. */
  onAdd: (tag: string) => void
  label?: string
}

/**
 * Selectable tag chips (same look as the filter chips in the recipe browser)
 * with an input for adding a new tag.
 */
export function TagChipSelect({ options, selected, suggested, onToggle, onAdd, label = 'Tags' }: TagChipSelectProps) {
  const [draft, setDraft] = useState('')

  function commit() {
    const value = draft.trim()
    if (!value) return
    onAdd(value)
    setDraft('')
  }

  return (
    <div className="space-y-2" role="group" aria-label={label}>
      <div className="flex flex-wrap gap-1.5">
        {options.map((tag) => {
          const on = selected(tag)
          const hint = !on && suggested?.(tag)
          return (
            <button
              key={tag}
              type="button"
              aria-pressed={on}
              aria-label={hint ? `${tag} (suggested, check it yourself)` : undefined}
              onClick={() => onToggle(tag)}
              className={`inline-flex min-h-11 items-center rounded-full px-4 py-1 text-sm font-medium transition-colors ${
                on
                  ? 'bg-primary text-primary-foreground'
                  : hint
                    ? 'border border-dashed border-primary bg-muted text-foreground hover:bg-muted/80'
                    : 'bg-muted text-muted-foreground hover:bg-muted/80'
              }`}
            >
              {tag}{hint ? ' ?' : ''}
            </button>
          )
        })}
      </div>
      <div className="flex items-center gap-1.5">
        <Input
          value={draft}
          maxLength={MAX_TAG_LENGTH}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault()
              commit()
            }
          }}
          placeholder="Add a tag"
          aria-label="New tag"
          className="min-h-11 flex-1"
        />
        <Button type="button" variant="outline" onClick={commit} disabled={!draft.trim()} className="min-h-11 gap-1">
          <Plus className="size-3" />
          Add
        </Button>
      </div>
    </div>
  )
}
