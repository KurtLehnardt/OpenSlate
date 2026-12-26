import React from 'react'
import { ColorSwatchRow } from '../ui/ColorSwatchRow'

interface EventColorRowProps {
  /** The stored color, or null for "use the member's color". */
  value: string | null
  onChange: (color: string | null) => void
  /** The color the event gets without its own: the first assigned member's, or the theme accent. */
  defaultColor: string
}

/** The event form's color row: "Use member color" first, then the palette. */
export function EventColorRow({ value, onChange, defaultColor }: EventColorRowProps) {
  return (
    <ColorSwatchRow
      value={value}
      onChange={onChange}
      groupLabel="Event color, choose member color or one color"
      none={{
        text: 'Member',
        label: 'Use member color',
        hint: 'The event is drawn in the color of the member it is assigned to',
        dot: defaultColor,
      }}
    />
  )
}
