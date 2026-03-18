'use client'

import { useState, useEffect } from 'react'
import { Loader2, ShoppingCart, ExternalLink, QrCode, Check, X } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import {
  previewInstacartExport,
  previewMealPlanInstacartExport,
  exportListToInstacart,
  exportMealPlanToInstacart,
} from '@/app/(dashboard)/lists/instacart-actions'
import { formatPrice, type InstacartCartItem } from '@/lib/instacart'

interface InstacartExportDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  householdId: string
  /** For exporting a grocery list */
  listId?: string
  listName?: string
  /** For exporting meal plan ingredients */
  weekStart?: string
  weekEnd?: string
}

type Step = 'loading' | 'review' | 'exporting' | 'success' | 'error'

export function InstacartExportDialog({
  open,
  onOpenChange,
  householdId,
  listId,
  listName,
  weekStart,
  weekEnd,
}: InstacartExportDialogProps) {
  const [step, setStep] = useState<Step>('loading')
  const [items, setItems] = useState<InstacartCartItem[]>([])
  const [selectedItems, setSelectedItems] = useState<Set<number>>(new Set())
  const [error, setError] = useState<string | null>(null)
  const [checkoutUrl, setCheckoutUrl] = useState<string | null>(null)
  const [estimatedDelivery, setEstimatedDelivery] = useState<string | null>(null)
  const [totalCents, setTotalCents] = useState<number>(0)
  const [showQr, setShowQr] = useState(false)

  useEffect(() => {
    if (!open) return
    setStep('loading')
    setError(null)
    setCheckoutUrl(null)
    setShowQr(false)

    async function loadPreview() {
      try {
        let result: { items: InstacartCartItem[]; error?: string }

        if (listId) {
          result = await previewInstacartExport(householdId, listId)
        } else if (weekStart && weekEnd) {
          result = await previewMealPlanInstacartExport(householdId, weekStart, weekEnd)
        } else {
          setError('No list or meal plan specified.')
          setStep('error')
          return
        }

        if (result.error) {
          setError(result.error)
          setStep('error')
          return
        }

        setItems(result.items)
        setSelectedItems(new Set(result.items.map((_, i) => i)))
        setStep('review')
      } catch {
        setError('Failed to load product matches.')
        setStep('error')
      }
    }

    loadPreview()
  }, [open, householdId, listId, weekStart, weekEnd])

  function toggleItem(index: number) {
    setSelectedItems((prev) => {
      const next = new Set(prev)
      if (next.has(index)) {
        next.delete(index)
      } else {
        next.add(index)
      }
      return next
    })
  }

  function toggleAll() {
    if (selectedItems.size === items.length) {
      setSelectedItems(new Set())
    } else {
      setSelectedItems(new Set(items.map((_, i) => i)))
    }
  }

  async function handleExport() {
    setStep('exporting')

    const toExport = items
      .filter((_, i) => selectedItems.has(i))
      .map((ci) => ({
        product_id: ci.product.id,
        quantity: ci.quantity,
        original_text: ci.original_item_text,
      }))

    try {
      let result: {
        success?: boolean
        error?: string
        checkout_url?: string
        estimated_delivery?: string | null
        total_cents?: number
      }

      if (listId) {
        result = await exportListToInstacart(householdId, listId, toExport)
      } else if (weekStart) {
        result = await exportMealPlanToInstacart(householdId, weekStart, toExport)
      } else {
        setError('No list or meal plan specified.')
        setStep('error')
        return
      }

      if (result.error) {
        setError(result.error)
        setStep('error')
        return
      }

      setCheckoutUrl(result.checkout_url ?? null)
      setEstimatedDelivery(result.estimated_delivery ?? null)
      setTotalCents(result.total_cents ?? 0)
      setStep('success')
      toast.success('Items sent to Instacart!')
    } catch {
      setError('Failed to export to Instacart.')
      setStep('error')
    }
  }

  const selectedCount = selectedItems.size
  const previewTotal = items
    .filter((_, i) => selectedItems.has(i))
    .reduce((sum, ci) => sum + ci.product.price_cents * ci.quantity, 0)

  const title = listId
    ? `Send "${listName ?? 'List'}" to Instacart`
    : 'Send Meal Plan to Instacart'

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-lg max-h-[85vh] flex flex-col">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <ShoppingCart className="size-5 text-orange-600" />
            {title}
          </DialogTitle>
          {step === 'review' && (
            <DialogDescription>
              Review matched products. Uncheck items you don&apos;t want to order.
            </DialogDescription>
          )}
        </DialogHeader>

        <div className="flex-1 overflow-y-auto">
          {/* Loading */}
          {step === 'loading' && (
            <div className="flex flex-col items-center justify-center py-12 gap-3">
              <Loader2 className="size-8 animate-spin text-muted-foreground" />
              <p className="text-sm text-muted-foreground">Matching items to Instacart catalog...</p>
            </div>
          )}

          {/* Error */}
          {step === 'error' && (
            <div className="flex flex-col items-center justify-center py-12 gap-3">
              <X className="size-8 text-destructive" />
              <p className="text-sm text-destructive">{error}</p>
              <Button
                variant="outline"
                className="min-h-[48px]"
                onClick={() => onOpenChange(false)}
              >
                Close
              </Button>
            </div>
          )}

          {/* Review matched products */}
          {step === 'review' && (
            <div className="space-y-2">
              {/* Select all toggle */}
              <button
                type="button"
                onClick={toggleAll}
                className="text-sm text-primary hover:underline mb-2"
              >
                {selectedItems.size === items.length ? 'Deselect all' : 'Select all'}
              </button>

              {items.map((ci, index) => (
                <button
                  key={index}
                  type="button"
                  onClick={() => toggleItem(index)}
                  className={`w-full flex items-center gap-3 p-3 rounded-xl border transition-colors text-left min-h-[48px] ${
                    selectedItems.has(index)
                      ? 'border-primary bg-primary/5'
                      : 'border-border opacity-60'
                  }`}
                >
                  <div
                    className={`size-5 rounded border-2 flex items-center justify-center shrink-0 transition-colors ${
                      selectedItems.has(index)
                        ? 'border-primary bg-primary text-primary-foreground'
                        : 'border-muted-foreground'
                    }`}
                  >
                    {selectedItems.has(index) && <Check className="size-3" />}
                  </div>
                  <div className="flex-1 min-w-0">
                    <div className="font-medium text-sm truncate">
                      {ci.product.name}
                    </div>
                    <div className="text-xs text-muted-foreground truncate">
                      from: {ci.original_item_text}
                    </div>
                  </div>
                  <div className="text-sm font-medium shrink-0">
                    {formatPrice(ci.product.price_cents)}
                  </div>
                </button>
              ))}

              {items.length === 0 && (
                <p className="text-center text-sm text-muted-foreground py-8">
                  No matching products found.
                </p>
              )}
            </div>
          )}

          {/* Exporting */}
          {step === 'exporting' && (
            <div className="flex flex-col items-center justify-center py-12 gap-3">
              <Loader2 className="size-8 animate-spin text-orange-600" />
              <p className="text-sm text-muted-foreground">Creating your Instacart cart...</p>
            </div>
          )}

          {/* Success */}
          {step === 'success' && (
            <div className="space-y-6 py-4">
              <div className="flex flex-col items-center gap-3">
                <div className="size-12 rounded-full bg-green-100 dark:bg-green-900/30 flex items-center justify-center">
                  <Check className="size-6 text-green-600" />
                </div>
                <p className="font-medium text-lg">Cart Ready!</p>
                {totalCents > 0 && (
                  <p className="text-sm text-muted-foreground">
                    Estimated total: {formatPrice(totalCents)}
                  </p>
                )}
                {estimatedDelivery && (
                  <p className="text-sm text-muted-foreground">
                    Estimated delivery:{' '}
                    {new Date(estimatedDelivery).toLocaleString('en-US', {
                      hour: 'numeric',
                      minute: '2-digit',
                      hour12: true,
                    })}
                  </p>
                )}
              </div>

              {checkoutUrl && (
                <div className="space-y-3">
                  <a
                    href={checkoutUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="flex items-center justify-center gap-2 w-full min-h-[48px] rounded-xl bg-[#43B02A] text-white font-medium hover:bg-[#3a9a24] transition-colors"
                  >
                    <ExternalLink className="size-4" />
                    Open in Instacart
                  </a>

                  <Button
                    variant="outline"
                    className="w-full min-h-[48px] gap-2"
                    onClick={() => setShowQr(!showQr)}
                  >
                    <QrCode className="size-4" />
                    {showQr ? 'Hide' : 'Show'} QR Code
                  </Button>

                  {showQr && (
                    <div className="flex flex-col items-center gap-2 p-4 bg-white rounded-xl border">
                      {/* QR code using a simple URL-based QR generator */}
                      {/* In production, use a local QR library like qrcode.react */}
                      <img
                        src={`https://api.qrserver.com/v1/create-qr-code/?size=200x200&data=${encodeURIComponent(
                          checkoutUrl
                        )}`}
                        alt="QR code to Instacart cart"
                        width={200}
                        height={200}
                        className="rounded"
                      />
                      <p className="text-xs text-muted-foreground text-center">
                        Scan with your phone to checkout on Instacart
                      </p>
                    </div>
                  )}
                </div>
              )}
            </div>
          )}
        </div>

        {/* Footer */}
        {step === 'review' && (
          <DialogFooter className="flex-col sm:flex-row gap-2">
            <div className="flex-1 text-sm text-muted-foreground">
              {selectedCount} item{selectedCount !== 1 ? 's' : ''} selected
              {previewTotal > 0 && ` ~ ${formatPrice(previewTotal)}`}
            </div>
            <div className="flex gap-2">
              <Button
                variant="outline"
                className="min-h-[48px]"
                onClick={() => onOpenChange(false)}
              >
                Cancel
              </Button>
              <Button
                className="min-h-[48px] gap-2 bg-[#43B02A] hover:bg-[#3a9a24] text-white"
                onClick={handleExport}
                disabled={selectedCount === 0}
              >
                <ShoppingCart className="size-4" />
                Send to Instacart
              </Button>
            </div>
          </DialogFooter>
        )}

        {step === 'success' && (
          <DialogFooter>
            <Button
              variant="outline"
              className="min-h-[48px]"
              onClick={() => onOpenChange(false)}
            >
              Done
            </Button>
          </DialogFooter>
        )}
      </DialogContent>
    </Dialog>
  )
}
