'use client'

import { useState } from 'react'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { cn } from '@/lib/utils'

const PRESET_COLORS = [
  '#EF4444', '#F97316', '#F59E0B', '#EAB308', '#84CC16', '#22C55E',
  '#14B8A6', '#06B6D4', '#3B82F6', '#6366F1', '#A855F7', '#EC4899',
]

export function ColorPicker({
  value,
  onChange,
}: {
  value: string
  onChange: (color: string) => void
}) {
  const [showCustom, setShowCustom] = useState(false)
  const isPreset = PRESET_COLORS.includes(value.toUpperCase()) || PRESET_COLORS.includes(value)

  return (
    <div className="space-y-3">
      <div className="grid grid-cols-6 gap-2">
        {PRESET_COLORS.map((color) => (
          <button
            key={color}
            type="button"
            className={cn(
              'size-12 rounded-full transition-all border-2 cursor-pointer',
              value.toUpperCase() === color.toUpperCase()
                ? 'border-foreground ring-2 ring-foreground/20 scale-110'
                : 'border-transparent hover:scale-105'
            )}
            style={{ backgroundColor: color }}
            onClick={() => {
              onChange(color)
              setShowCustom(false)
            }}
            aria-label={`Select color ${color}`}
          />
        ))}
      </div>
      <div className="flex items-center gap-2">
        <button
          type="button"
          className="text-sm text-muted-foreground hover:text-foreground underline underline-offset-2"
          onClick={() => setShowCustom(!showCustom)}
        >
          {showCustom ? 'Hide custom' : 'Custom color'}
        </button>
      </div>
      {showCustom && (
        <div className="flex items-center gap-3">
          <Label htmlFor="custom-color" className="text-sm whitespace-nowrap">
            Hex
          </Label>
          <Input
            id="custom-color"
            type="text"
            placeholder="#FF5733"
            value={!isPreset ? value : ''}
            onChange={(e) => {
              const v = e.target.value
              if (v.match(/^#?[0-9A-Fa-f]{0,6}$/)) {
                onChange(v.startsWith('#') ? v : `#${v}`)
              }
            }}
            className="h-10 w-32"
          />
          <div
            className="size-10 rounded-full border shrink-0"
            style={{ backgroundColor: value }}
          />
        </div>
      )}
    </div>
  )
}
