'use client'

import { useState } from 'react'
import { ShoppingCart } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { GroceryExportDialog } from './grocery-export-dialog'
import { getServiceConfig, type GroceryService } from '@/lib/grocery-config'

interface SendToGroceryButtonProps {
  householdId: string
  preferredService?: GroceryService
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

export function SendToGroceryButton({
  householdId,
  preferredService = 'walmart',
  listId,
  listName,
  weekStart,
  weekEnd,
  variant = 'outline',
  fullWidth = false,
}: SendToGroceryButtonProps) {
  const [open, setOpen] = useState(false)

  if (preferredService === 'none') return null

  const config = getServiceConfig(preferredService)
  const displayName = config?.name ?? 'Grocery'
  const brandColor = config?.color ?? '#0071CE'

  return (
    <>
      <Button
        variant={variant}
        onClick={() => setOpen(true)}
        className={`min-h-[48px] gap-2 ${fullWidth ? 'w-full' : ''}`}
      >
        <ShoppingCart className="size-4" style={{ color: brandColor }} />
        Send to {displayName}
      </Button>

      <GroceryExportDialog
        open={open}
        onOpenChange={setOpen}
        householdId={householdId}
        serviceName={preferredService}
        listId={listId}
        listName={listName}
        weekStart={weekStart}
        weekEnd={weekEnd}
      />
    </>
  )
}
