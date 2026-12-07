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
  onToggle: (tag: string) => void
  /** Called with a new tag typed by the user; the chip appears selected. */
  onAdd: (tag: string) => void
  label?: string
}

/**
 * Selectable tag chips (same look as the filter chips in the recipe browser)
 * with an input for adding a new tag.
 */
export function TagChipSelect({ options, selected, onToggle, onAdd, label = 'Tags' }: TagChipSelectProps) {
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
          return (
            <button
              key={tag}
              type="button"
              aria-pressed={on}
              onClick={() => onToggle(tag)}
              className={`inline-flex min-h-8 items-center rounded-full px-3 py-1 text-xs font-medium transition-colors ${
                on
                  ? 'bg-primary text-primary-foreground'
                  : 'bg-muted text-muted-foreground hover:bg-muted/80'
              }`}
            >
              {tag}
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
          className="flex-1"
        />
        <Button type="button" variant="outline" size="sm" onClick={commit} disabled={!draft.trim()} className="gap-1">
          <Plus className="size-3" />
          Add
        </Button>
      </div>
    </div>
  )
}
