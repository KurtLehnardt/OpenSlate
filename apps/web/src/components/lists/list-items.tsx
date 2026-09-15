'use client'

import { useMemo, useState, useRef, useTransition, type KeyboardEvent } from 'react'
import { ClipboardList } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { addItem, toggleItem, deleteItem, clearChecked, reorderItems } from '@/app/(dashboard)/lists/actions'
import { SendToGroceryButton } from '@/components/grocery/send-to-grocery-button'
import type { GroceryService } from '@/lib/grocery-config'
import type { List, ListItem } from '@/types/database'

interface ListItemsProps {
  list: List
  items: ListItem[]
  setItems: React.Dispatch<React.SetStateAction<ListItem[]>>
  onRefresh: () => void
  householdId: string
  preferredDeliveryService?: GroceryService
}

export function ListItems({ list, items, setItems, onRefresh, householdId, preferredDeliveryService = 'walmart' }: ListItemsProps) {
  const [newItemText, setNewItemText] = useState('')
  const [isPending, startTransition] = useTransition()
  const [draggedId, setDraggedId] = useState<string | null>(null)
  const [dragOverId, setDragOverId] = useState<string | null>(null)
  const inputRef = useRef<HTMLInputElement>(null)

  // Previously recomputed on every render — i.e. on every keystroke in the
  // "new item" input, which has nothing to do with the sorted list.
  const { uncheckedItems, checkedItems } = useMemo(() => {
    const unchecked: ListItem[] = []
    const checked: ListItem[] = []
    for (const i of items) (i.checked ? checked : unchecked).push(i)
    const bySortOrder = (a: ListItem, b: ListItem) => a.sort_order - b.sort_order
    unchecked.sort(bySortOrder)
    checked.sort(bySortOrder)
    return { uncheckedItems: unchecked, checkedItems: checked }
  }, [items])

  const hasChecked = checkedItems.length > 0

  function handleAddItem() {
    if (!newItemText.trim()) return
    const text = newItemText
    setNewItemText('')

    startTransition(async () => {
      const formData = new FormData()
      formData.set('list_id', list.id)
      formData.set('text', text)
      const result = await addItem(formData)
      if (result.error) {
        toast.error(result.error)
        setNewItemText(text) // Restore on error
      } else {
        onRefresh()
      }
    })

    // Focus back on input
    inputRef.current?.focus()
  }

  function handleKeyDown(e: KeyboardEvent<HTMLInputElement>) {
    if (e.key === 'Enter') {
      e.preventDefault()
      handleAddItem()
    }
  }

  function handleToggle(itemId: string) {
    // Optimistic update
    setItems((prev) =>
      prev.map((item) => (item.id === itemId ? { ...item, checked: !item.checked } : item))
    )

    startTransition(async () => {
      const result = await toggleItem(itemId)
      if (result.error) {
        // Revert on error
        onRefresh()
      }
    })
  }

  function handleDelete(itemId: string) {
    // Optimistic update
    setItems((prev) => prev.filter((item) => item.id !== itemId))

    startTransition(async () => {
      const result = await deleteItem(itemId)
      if (result.error) {
        onRefresh()
      }
    })
  }

  function handleClearChecked() {
    // Optimistic update
    setItems((prev) => prev.filter((item) => !item.checked))

    startTransition(async () => {
      const result = await clearChecked(list.id)
      if (result.error) {
        onRefresh()
      }
    })
  }

  // Drag and drop handlers
  function handleDragStart(e: React.DragEvent, itemId: string) {
    setDraggedId(itemId)
    e.dataTransfer.effectAllowed = 'move'
    e.dataTransfer.setData('text/plain', itemId)
    // Make drag image semi-transparent
    if (e.currentTarget instanceof HTMLElement) {
      e.currentTarget.style.opacity = '0.5'
    }
  }

  function handleDragEnd(e: React.DragEvent) {
    setDraggedId(null)
    setDragOverId(null)
    if (e.currentTarget instanceof HTMLElement) {
      e.currentTarget.style.opacity = '1'
    }
  }

  function handleDragOver(e: React.DragEvent, itemId: string) {
    e.preventDefault()
    e.dataTransfer.dropEffect = 'move'
    setDragOverId(itemId)
  }

  function handleDragLeave() {
    setDragOverId(null)
  }

  function handleDrop(e: React.DragEvent, targetId: string) {
    e.preventDefault()
    setDragOverId(null)

    if (!draggedId || draggedId === targetId) return

    // Only reorder within unchecked items
    const draggedItem = uncheckedItems.find((i) => i.id === draggedId)
    const targetItem = uncheckedItems.find((i) => i.id === targetId)
    if (!draggedItem || !targetItem) return

    const newOrder = [...uncheckedItems]
    const draggedIdx = newOrder.findIndex((i) => i.id === draggedId)
    const targetIdx = newOrder.findIndex((i) => i.id === targetId)

    newOrder.splice(draggedIdx, 1)
    newOrder.splice(targetIdx, 0, draggedItem)

    // Update sort orders
    const updates = newOrder.map((item, idx) => ({
      id: item.id,
      sort_order: idx,
    }))

    // Optimistic update
    setItems((prev) => {
      const checked = prev.filter((i) => i.checked)
      const reordered = newOrder.map((item, idx) => ({
        ...item,
        sort_order: idx,
      }))
      return [...reordered, ...checked]
    })

    startTransition(async () => {
      const result = await reorderItems(updates)
      if (result.error) {
        onRefresh()
      }
    })
  }

  // Touch drag support
  const touchState = useRef<{
    itemId: string
    startY: number
    currentEl: HTMLElement | null
    clone: HTMLElement | null
  } | null>(null)

  function handleTouchStart(e: React.TouchEvent, itemId: string) {
    const touch = e.touches[0]
    const target = e.currentTarget as HTMLElement
    touchState.current = {
      itemId,
      startY: touch.clientY,
      currentEl: target,
      clone: null,
    }
  }

  function handleTouchMove(e: React.TouchEvent) {
    if (!touchState.current) return

    const touch = e.touches[0]
    const diff = Math.abs(touch.clientY - touchState.current.startY)

    // Only start drag after 10px movement
    if (diff < 10 && !touchState.current.clone) return

    e.preventDefault()

    if (!touchState.current.clone && touchState.current.currentEl) {
      // Create a visual clone
      const clone = touchState.current.currentEl.cloneNode(true) as HTMLElement
      clone.style.position = 'fixed'
      clone.style.zIndex = '1000'
      clone.style.pointerEvents = 'none'
      clone.style.opacity = '0.8'
      clone.style.width = `${touchState.current.currentEl.offsetWidth}px`
      clone.style.boxShadow = '0 4px 12px rgba(0,0,0,0.15)'
      document.body.appendChild(clone)
      touchState.current.clone = clone
      touchState.current.currentEl.style.opacity = '0.3'
      setDraggedId(touchState.current.itemId)
    }

    if (touchState.current.clone) {
      touchState.current.clone.style.top = `${touch.clientY - 28}px`
      touchState.current.clone.style.left = `${touch.clientX - touchState.current.clone.offsetWidth / 2}px`

      // Find element under touch point
      touchState.current.clone.style.display = 'none'
      const elementBelow = document.elementFromPoint(touch.clientX, touch.clientY)
      touchState.current.clone.style.display = ''

      const itemEl = elementBelow?.closest('[data-item-id]') as HTMLElement | null
      if (itemEl) {
        const overId = itemEl.getAttribute('data-item-id')
        setDragOverId(overId)
      }
    }
  }

  function handleTouchEnd() {
    if (!touchState.current) return

    if (touchState.current.clone) {
      document.body.removeChild(touchState.current.clone)
    }
    if (touchState.current.currentEl) {
      touchState.current.currentEl.style.opacity = '1'
    }

    // Perform the drop
    if (draggedId && dragOverId && draggedId !== dragOverId) {
      const draggedItem = uncheckedItems.find((i) => i.id === draggedId)
      const targetItem = uncheckedItems.find((i) => i.id === dragOverId)
      if (draggedItem && targetItem) {
        const newOrder = [...uncheckedItems]
        const draggedIdx = newOrder.findIndex((i) => i.id === draggedId)
        const targetIdx = newOrder.findIndex((i) => i.id === dragOverId)

        newOrder.splice(draggedIdx, 1)
        newOrder.splice(targetIdx, 0, draggedItem)

        const updates = newOrder.map((item, idx) => ({
          id: item.id,
          sort_order: idx,
        }))

        setItems((prev) => {
          const checked = prev.filter((i) => i.checked)
          const reordered = newOrder.map((item, idx) => ({
            ...item,
            sort_order: idx,
          }))
          return [...reordered, ...checked]
        })

        startTransition(async () => {
          const result = await reorderItems(updates)
          if (result.error) {
            onRefresh()
          }
        })
      }
    }

    setDraggedId(null)
    setDragOverId(null)
    touchState.current = null
  }

  return (
    <div className="rounded-xl border bg-card overflow-hidden">
      {/* List header */}
      <div className="px-4 py-3 border-b hidden lg:flex lg:items-center lg:justify-between">
        <div>
          <h2 className="font-semibold text-lg">{list.name}</h2>
          <p className="text-xs text-muted-foreground">
            {uncheckedItems.length} item{uncheckedItems.length !== 1 ? 's' : ''} remaining
          </p>
        </div>
        {uncheckedItems.length > 0 && (
          <SendToGroceryButton
            householdId={householdId}
            preferredService={preferredDeliveryService}
            listId={list.id}
            listName={list.name}
            variant="outline"
          />
        )}
      </div>
      {/* Mobile grocery button */}
      {uncheckedItems.length > 0 && (
        <div className="px-4 py-2 border-b lg:hidden">
          <SendToGroceryButton
            householdId={householdId}
            preferredService={preferredDeliveryService}
            listId={list.id}
            listName={list.name}
            variant="outline"
            fullWidth
          />
        </div>
      )}

      {/* Unchecked items */}
      <div className="divide-y">
        {uncheckedItems.map((item) => (
          <div
            key={item.id}
            data-item-id={item.id}
            draggable
            onDragStart={(e) => handleDragStart(e, item.id)}
            onDragEnd={handleDragEnd}
            onDragOver={(e) => handleDragOver(e, item.id)}
            onDragLeave={handleDragLeave}
            onDrop={(e) => handleDrop(e, item.id)}
            onTouchStart={(e) => handleTouchStart(e, item.id)}
            onTouchMove={(e) => handleTouchMove(e)}
            onTouchEnd={handleTouchEnd}
            className={`flex items-center gap-3 px-4 py-2 min-h-[48px] transition-colors cursor-grab active:cursor-grabbing ${
              dragOverId === item.id && draggedId !== item.id
                ? 'bg-primary/5 border-l-2 border-l-primary'
                : 'hover:bg-muted/30'
            } ${draggedId === item.id ? 'opacity-50' : ''}`}
          >
            {/* Drag handle */}
            <div className="shrink-0 text-muted-foreground/60 touch-none">
              <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor">
                <circle cx="9" cy="6" r="1.5" />
                <circle cx="15" cy="6" r="1.5" />
                <circle cx="9" cy="12" r="1.5" />
                <circle cx="15" cy="12" r="1.5" />
                <circle cx="9" cy="18" r="1.5" />
                <circle cx="15" cy="18" r="1.5" />
              </svg>
            </div>

            {/* Checkbox */}
            <button
              onClick={() => handleToggle(item.id)}
              className="flex items-center justify-center shrink-0 size-12 rounded-xl border-2 border-muted-foreground/30 hover:border-primary transition-all"
            >
              {/* Empty unchecked */}
            </button>

            {/* Text */}
            <span className="flex-1 min-w-0 truncate">{item.text}</span>

            {/* Delete */}
            <button
              onClick={() => handleDelete(item.id)}
              className="shrink-0 size-10 flex items-center justify-center rounded-lg text-muted-foreground hover:text-destructive hover:bg-muted transition-colors"
              title="Delete item"
            >
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <line x1="18" y1="6" x2="6" y2="18" />
                <line x1="6" y1="6" x2="18" y2="18" />
              </svg>
            </button>
          </div>
        ))}
      </div>

      {/* Add item input */}
      <div className="flex items-center gap-2 px-4 py-3 border-t">
        <Input
          ref={inputRef}
          value={newItemText}
          onChange={(e) => setNewItemText(e.target.value)}
          onKeyDown={handleKeyDown}
          placeholder="Add item..."
          className="flex-1 min-h-[44px] text-base"
          disabled={isPending}
        />
        <Button
          onClick={handleAddItem}
          disabled={!newItemText.trim() || isPending}
          className="min-h-[44px] min-w-[44px]"
          size="icon-lg"
        >
          <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
            <line x1="12" y1="5" x2="12" y2="19" />
            <line x1="5" y1="12" x2="19" y2="12" />
          </svg>
        </Button>
      </div>

      {/* Checked items */}
      {hasChecked && (
        <>
          <div className="flex items-center justify-between px-4 py-2 border-t bg-muted/30">
            <span className="text-xs text-muted-foreground font-medium">
              Checked ({checkedItems.length})
            </span>
            <Button
              variant="ghost"
              size="sm"
              onClick={handleClearChecked}
              className="text-xs text-muted-foreground hover:text-destructive min-h-[36px]"
            >
              Clear checked
            </Button>
          </div>
          <div className="divide-y">
            {checkedItems.map((item) => (
              <div
                key={item.id}
                className="flex items-center gap-3 px-4 py-2 min-h-[48px] hover:bg-muted/30 transition-colors"
              >
                {/* Spacer for drag handle alignment */}
                <div className="shrink-0 w-4" />

                {/* Checkbox */}
                <button
                  onClick={() => handleToggle(item.id)}
                  className="flex items-center justify-center shrink-0 size-12 rounded-xl border-2 bg-green-500 border-green-500 text-white transition-all"
                >
                  <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round">
                    <polyline points="20 6 9 17 4 12" />
                  </svg>
                </button>

                {/* Text */}
                <span className="flex-1 min-w-0 truncate line-through text-muted-foreground">
                  {item.text}
                </span>

                {/* Delete */}
                <button
                  onClick={() => handleDelete(item.id)}
                  className="shrink-0 size-10 flex items-center justify-center rounded-lg text-muted-foreground hover:text-destructive hover:bg-muted transition-colors"
                  title="Delete item"
                >
                  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                    <line x1="18" y1="6" x2="6" y2="18" />
                    <line x1="6" y1="6" x2="18" y2="18" />
                  </svg>
                </button>
              </div>
            ))}
          </div>
        </>
      )}

      {/* Empty state */}
      {items.length === 0 && (
        <div className="text-center py-12 text-muted-foreground">
          <ClipboardList className="size-10 mx-auto mb-3 opacity-40" />
          <p className="text-base font-medium">This list is empty</p>
          <p className="text-sm mt-1">Add your first item above.</p>
        </div>
      )}
    </div>
  )
}
