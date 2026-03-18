'use client'

import { useState } from 'react'
import { ShoppingCart } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { InstacartExportDialog } from './instacart-export-dialog'

interface SendToInstacartButtonProps {
  householdId: string
  /** For grocery list exports */
  listId?: string
  listName?: string
  /** For meal plan exports */
  weekStart?: string
  weekEnd?: string
  /** Button variant */
  variant?: 'default' | 'outline' | 'ghost'
  /** Full width */
  fullWidth?: boolean
}

export function SendToInstacartButton({
  householdId,
  listId,
  listName,
  weekStart,
  weekEnd,
  variant = 'outline',
  fullWidth = false,
}: SendToInstacartButtonProps) {
  const [open, setOpen] = useState(false)

  return (
    <>
      <Button
        variant={variant}
        onClick={() => setOpen(true)}
        className={`min-h-[48px] gap-2 ${fullWidth ? 'w-full' : ''}`}
      >
        <ShoppingCart className="size-4 text-orange-600" />
        Send to Instacart
      </Button>

      <InstacartExportDialog
        open={open}
        onOpenChange={setOpen}
        householdId={householdId}
        listId={listId}
        listName={listName}
        weekStart={weekStart}
        weekEnd={weekEnd}
      />
    </>
  )
}
