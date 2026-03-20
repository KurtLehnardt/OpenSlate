'use client'

import { useState, useEffect, useMemo } from 'react'
import { useRouter } from 'next/navigation'
import { Loader2, ShoppingCart, ExternalLink, QrCode, Check, X, ChevronLeft, ChevronRight } from 'lucide-react'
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
  previewGroceryExport,
  previewMealPlanGroceryExport,
  exportListToGrocery,
  exportMealPlanToGrocery,
} from '@/app/(dashboard)/lists/grocery-actions'
import { formatPrice, getServiceConfig, type GroceryCartItem, type GroceryService, type NormalizedItem } from '@/lib/grocery'

interface GroceryExportDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  householdId: string
  serviceName: GroceryService
  /** For exporting a grocery list */
  listId?: string
  listName?: string
  /** For exporting meal plan ingredients */
  weekStart?: string
  weekEnd?: string
}

type Step = 'loading' | 'review' | 'exporting' | 'success' | 'error'

const ITEMS_PER_PAGE = 12

export function GroceryExportDialog({
  open,
  onOpenChange,
  householdId,
  serviceName,
  listId,
  listName,
  weekStart,
  weekEnd,
}: GroceryExportDialogProps) {
  const [step, setStep] = useState<Step>('loading')
  const [items, setItems] = useState<GroceryCartItem[]>([])
  const [normalizedItems, setNormalizedItems] = useState<NormalizedItem[] | null>(null)
  const [selectedItems, setSelectedItems] = useState<Set<number>>(new Set())
  const [error, setError] = useState<string | null>(null)
  const [checkoutUrl, setCheckoutUrl] = useState<string | null>(null)
  const [estimatedDelivery, setEstimatedDelivery] = useState<string | null>(null)
  const [totalCents, setTotalCents] = useState<number>(0)
  const [showQr, setShowQr] = useState(false)
  const [currentPage, setCurrentPage] = useState(0)

  const router = useRouter()
  const config = getServiceConfig(serviceName)
  const displayName = config?.name ?? 'Grocery Service'
  const brandColor = config?.color ?? '#0071CE'
  const bgClass = config?.bgClass ?? 'bg-[#0071CE]'
  const hoverBgClass = config?.hoverBgClass ?? 'hover:bg-[#005EA6]'

  // Split items into pantry staples and regular items based on normalized data
  const { pantryStapleIndices, regularIndices } = useMemo(() => {
    const pantry: number[] = []
    const regular: number[] = []
    if (normalizedItems) {
      normalizedItems.forEach((ni, i) => {
        if (ni.isPantryStaple) {
          pantry.push(i)
        } else {
          regular.push(i)
        }
      })
    } else {
      items.forEach((_, i) => regular.push(i))
    }
    return { pantryStapleIndices: pantry, regularIndices: regular }
  }, [items, normalizedItems])

  // Combine all indices for pagination: pantry staples first, then regular
  const allOrderedIndices = useMemo(() => {
    return [...pantryStapleIndices, ...regularIndices]
  }, [pantryStapleIndices, regularIndices])

  const totalPages = Math.max(1, Math.ceil(allOrderedIndices.length / ITEMS_PER_PAGE))

  const currentPageIndices = useMemo(() => {
    const start = currentPage * ITEMS_PER_PAGE
    return allOrderedIndices.slice(start, start + ITEMS_PER_PAGE)
  }, [allOrderedIndices, currentPage])

  // Determine which section labels to show on the current page
  const pageContext = useMemo(() => {
    const start = currentPage * ITEMS_PER_PAGE
    const end = start + ITEMS_PER_PAGE
    const pantryCount = pantryStapleIndices.length

    const showPantryHeader = start < pantryCount
    const showRegularHeader = end > pantryCount && regularIndices.length > 0
    // Index within allOrderedIndices where regular items start
    const regularStartInPage = Math.max(0, pantryCount - start)

    return { showPantryHeader, showRegularHeader, regularStartInPage, pantryCount }
  }, [currentPage, pantryStapleIndices.length, regularIndices.length])

  useEffect(() => {
    if (!open) return
    setStep('loading')
    setError(null)
    setCheckoutUrl(null)
    setShowQr(false)
    setNormalizedItems(null)
    setCurrentPage(0)

    async function loadPreview() {
      try {
        let result: { items: GroceryCartItem[]; normalizedItems?: NormalizedItem[]; error?: string }

        if (listId) {
          result = await previewGroceryExport(householdId, listId)
        } else if (weekStart && weekEnd) {
          result = await previewMealPlanGroceryExport(householdId, weekStart, weekEnd)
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
        if (result.normalizedItems) {
          setNormalizedItems(result.normalizedItems)
          const initialSelected = new Set<number>()
          result.normalizedItems.forEach((ni, i) => {
            if (!ni.isPantryStaple) {
              initialSelected.add(i)
            }
          })
          setSelectedItems(initialSelected)
        } else {
          setSelectedItems(new Set(result.items.map((_, i) => i)))
        }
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
        result = await exportListToGrocery(householdId, listId, toExport)
      } else if (weekStart) {
        result = await exportMealPlanToGrocery(householdId, weekStart, toExport)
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
      toast.success(`Items sent to ${displayName}!`)
    } catch {
      setError(`Failed to export to ${displayName}.`)
      setStep('error')
    }
  }

  const selectedCount = selectedItems.size
  const previewTotal = items
    .filter((_, i) => selectedItems.has(i))
    .reduce((sum, ci) => sum + ci.product.price_cents * ci.quantity, 0)

  const title = listId
    ? `Send "${listName ?? 'List'}" to ${displayName}`
    : `Send Meal Plan to ${displayName}`

  function renderItemRow(ci: GroceryCartItem, index: number, showStapleBadge: boolean) {
    return (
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
          <div className="font-medium text-sm truncate flex items-center gap-2">
            {ci.product.name}
            {showStapleBadge && (
              <span className="inline-flex items-center px-1.5 py-0.5 rounded text-[10px] font-medium bg-amber-100 text-amber-700 dark:bg-amber-900/30 dark:text-amber-400 shrink-0">
                Usually on hand
              </span>
            )}
          </div>
          <div className="text-xs text-muted-foreground truncate">
            from: {ci.original_item_text}
          </div>
        </div>
        <div className="text-sm font-medium shrink-0">
          {formatPrice(ci.product.price_cents)}
        </div>
      </button>
    )
  }

  const pageStart = currentPage * ITEMS_PER_PAGE
  const pageEnd = Math.min(pageStart + ITEMS_PER_PAGE, allOrderedIndices.length)

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <ShoppingCart className="size-5" style={{ color: brandColor }} />
            {title}
          </DialogTitle>
          {step === 'review' && (
            <DialogDescription>
              Review matched products. Uncheck items you don&apos;t want to order.
            </DialogDescription>
          )}
        </DialogHeader>

        {/* Loading */}
        {step === 'loading' && (
          <div className="flex flex-col items-center justify-center py-12 gap-3">
            <Loader2 className="size-8 animate-spin text-muted-foreground" />
            <p className="text-sm text-muted-foreground">Matching items to {displayName} catalog...</p>
          </div>
        )}

        {/* Error */}
        {step === 'error' && (
          <div className="flex flex-col items-center justify-center py-12 gap-3">
            <X className="size-8 text-destructive" />
            <p className="text-sm text-destructive">{error}</p>
            <div className="flex gap-2">
              <Button
                variant="outline"
                className="min-h-[48px]"
                onClick={() => onOpenChange(false)}
              >
                Close
              </Button>
              <Button
                className="min-h-[48px]"
                onClick={() => {
                  onOpenChange(false)
                  router.push('/household/settings')
                }}
              >
                Go to Settings
              </Button>
            </div>
          </div>
        )}

        {/* Review matched products — PAGINATED */}
        {step === 'review' && (
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <button
                type="button"
                onClick={toggleAll}
                className="text-sm text-primary hover:underline"
              >
                {selectedItems.size === items.length ? 'Deselect all' : 'Select all'}
              </button>
              <span className="text-xs text-muted-foreground">
                {pageStart + 1}–{pageEnd} of {allOrderedIndices.length} items
              </span>
            </div>

            {/* Current page items */}
            <div className="space-y-2">
              {currentPageIndices.map((index) => {
                const isPantryStaple = pantryStapleIndices.includes(index)

                // Show section headers at boundaries
                const posInPage = currentPageIndices.indexOf(index)
                const isFirstPantryOnPage = isPantryStaple && (posInPage === 0 || !pantryStapleIndices.includes(currentPageIndices[posInPage - 1]))
                const isFirstRegularOnPage = !isPantryStaple && (posInPage === 0 || pantryStapleIndices.includes(currentPageIndices[posInPage - 1]))

                return (
                  <div key={index}>
                    {isFirstPantryOnPage && pageContext.showPantryHeader && (
                      <div className="flex items-center gap-2 pt-1 pb-2">
                        <h3 className="text-sm font-semibold text-muted-foreground">
                          Do you have these at home?
                        </h3>
                      </div>
                    )}
                    {isFirstRegularOnPage && pageContext.showRegularHeader && pantryStapleIndices.length > 0 && (
                      <div className="flex items-center gap-2 pt-2 pb-2">
                        <h3 className="text-sm font-semibold text-muted-foreground">
                          Items to buy
                        </h3>
                      </div>
                    )}
                    {renderItemRow(items[index], index, isPantryStaple)}
                  </div>
                )
              })}
            </div>

            {items.length === 0 && (
              <p className="text-center text-sm text-muted-foreground py-8">
                No matching products found.
              </p>
            )}

            {/* Pagination controls */}
            {totalPages > 1 && (
              <div className="flex items-center justify-between pt-2 border-t">
                <Button
                  variant="outline"
                  size="sm"
                  className="min-h-[40px] gap-1"
                  onClick={() => setCurrentPage((p) => Math.max(0, p - 1))}
                  disabled={currentPage === 0}
                >
                  <ChevronLeft className="size-4" />
                  Previous
                </Button>
                <span className="text-sm text-muted-foreground">
                  Page {currentPage + 1} of {totalPages}
                </span>
                <Button
                  variant="outline"
                  size="sm"
                  className="min-h-[40px] gap-1"
                  onClick={() => setCurrentPage((p) => Math.min(totalPages - 1, p + 1))}
                  disabled={currentPage === totalPages - 1}
                >
                  Next
                  <ChevronRight className="size-4" />
                </Button>
              </div>
            )}
          </div>
        )}

        {/* Exporting */}
        {step === 'exporting' && (
          <div className="flex flex-col items-center justify-center py-12 gap-3">
            <Loader2 className="size-8 animate-spin" style={{ color: brandColor }} />
            <p className="text-sm text-muted-foreground">Creating your {displayName} cart...</p>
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
                  className={`flex items-center justify-center gap-2 w-full min-h-[48px] rounded-xl ${bgClass} text-white font-medium ${hoverBgClass} transition-colors`}
                >
                  <ExternalLink className="size-4" />
                  Open in {displayName}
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
                  <div className="flex flex-col items-center gap-2 p-4 bg-background rounded-xl border">
                    <img
                      src={`https://api.qrserver.com/v1/create-qr-code/?size=200x200&data=${encodeURIComponent(
                        checkoutUrl
                      )}`}
                      alt={`QR code to ${displayName} cart`}
                      width={200}
                      height={200}
                      className="rounded"
                    />
                    <p className="text-xs text-muted-foreground text-center">
                      Scan with your phone to checkout on {displayName}
                    </p>
                  </div>
                )}
              </div>
            )}
          </div>
        )}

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
                className={`min-h-[48px] gap-2 ${bgClass} ${hoverBgClass} text-white`}
                onClick={handleExport}
                disabled={selectedCount === 0}
              >
                <ShoppingCart className="size-4" />
                Send to {displayName}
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
