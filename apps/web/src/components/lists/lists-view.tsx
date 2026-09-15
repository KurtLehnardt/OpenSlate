'use client'

import { useState, useCallback, useTransition } from 'react'
import { List as ListIcon } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { useHousehold } from '@/lib/hooks/use-household'
import { useRealtime } from '@/lib/hooks/use-realtime'
import { getLists, getListWithItems, deleteList } from '@/app/(dashboard)/lists/actions'
import { ListItems } from '@/components/lists/list-items'
import { ListFormDialog } from '@/components/lists/list-form'
import type { List, ListItem } from '@/types/database'
import type { GroceryService } from '@/lib/grocery-config'

interface ListWithCounts extends List {
  item_count: number
  checked_count: number
}

interface ListsViewProps {
  initialLists: ListWithCounts[]
  initialItems: ListItem[]
  initialSelectedListId: string | null
}

export function ListsView({ initialLists, initialItems, initialSelectedListId }: ListsViewProps) {
  const { household, currentMember } = useHousehold()
  const householdSettings = (household.settings && typeof household.settings === 'object' && !Array.isArray(household.settings))
    ? (household.settings as Record<string, unknown>)
    : {}
  const preferredDeliveryService = (householdSettings.preferred_delivery_service as GroceryService) ?? 'walmart'
  const [lists, setLists] = useState<ListWithCounts[]>(initialLists)
  const [selectedListId, setSelectedListId] = useState<string | null>(initialSelectedListId)
  const [items, setItems] = useState<ListItem[]>(initialItems)
  const [showListForm, setShowListForm] = useState(false)
  const [editingList, setEditingList] = useState<List | undefined>()
  const [showMobileLists, setShowMobileLists] = useState(!initialSelectedListId)
  const [isPending, startTransition] = useTransition()

  const selectedList = lists.find((l) => l.id === selectedListId)

  const refreshLists = useCallback(() => {
    startTransition(async () => {
      const result = await getLists(household.id)
      if (result.lists) {
        setLists(result.lists as ListWithCounts[])
      }
    })
  }, [household.id])

  const refreshItems = useCallback(() => {
    if (!selectedListId) return
    startTransition(async () => {
      const result = await getListWithItems(selectedListId)
      if (result.items) {
        setItems(result.items)
      }
    })
  }, [selectedListId])

  const refreshAll = useCallback(() => {
    refreshLists()
    refreshItems()
  }, [refreshLists, refreshItems])

  // Realtime sync for lists
  useRealtime({
    table: 'lists',
    filter: `household_id=eq.${household.id}`,
    onInsert: refreshLists,
    onUpdate: refreshLists,
    onDelete: refreshLists,
  })

  // Realtime sync for list_items — refresh when any item changes
  useRealtime({
    table: 'list_items',
    onInsert: refreshAll,
    onUpdate: refreshAll,
    onDelete: refreshAll,
  })

  function handleSelectList(listId: string) {
    setSelectedListId(listId)
    setShowMobileLists(false)
    startTransition(async () => {
      const result = await getListWithItems(listId)
      if (result.items) {
        setItems(result.items)
      }
    })
  }

  function handleCreateList() {
    setEditingList(undefined)
    setShowListForm(true)
  }

  function handleEditList(list: List) {
    setEditingList(list)
    setShowListForm(true)
  }

  async function handleDeleteList(listId: string) {
    if (!confirm('Delete this list and all its items?')) return
    startTransition(async () => {
      const result = await deleteList(listId)
      if (result.error) {
        toast.error(result.error)
      } else {
        toast.success('List deleted')
        refreshLists()
        if (selectedListId === listId) {
          // Select first available list
          const remaining = lists.filter((l) => l.id !== listId)
          if (remaining.length > 0) {
            handleSelectList(remaining[0].id)
          } else {
            setSelectedListId(null)
            setItems([])
          }
        }
      }
    })
  }

  function handleListSaved() {
    refreshLists()
  }

  return (
    <div className="max-w-4xl mx-auto">
      {/* Header */}
      <div className="flex items-center justify-between mb-4">
        <div className="flex items-center gap-2">
          {/* Mobile back button */}
          {!showMobileLists && selectedList && (
            <button
              onClick={() => setShowMobileLists(true)}
              className="lg:hidden flex items-center justify-center size-10 rounded-lg hover:bg-muted transition-colors"
            >
              <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <polyline points="15 18 9 12 15 6" />
              </svg>
            </button>
          )}
          <h1 className="text-2xl font-bold">
            {!showMobileLists && selectedList ? (
              <span className="lg:hidden">{selectedList.name}</span>
            ) : null}
            <span className={!showMobileLists && selectedList ? 'hidden lg:inline' : ''}>Lists</span>
          </h1>
        </div>
        <Button onClick={handleCreateList} className="min-h-[48px]">
          + New List
        </Button>
      </div>

      <div className="flex gap-4">
        {/* Left panel: list navigation */}
        <div className={`w-full lg:w-64 shrink-0 ${!showMobileLists ? 'hidden lg:block' : ''}`}>
          <div className="space-y-1">
            {lists.map((list) => (
              <div
                key={list.id}
                className={`group flex items-center gap-2 rounded-xl px-3 py-3 cursor-pointer transition-colors min-h-[48px] ${
                  selectedListId === list.id
                    ? 'bg-primary/10 text-primary font-medium'
                    : 'hover:bg-muted'
                }`}
                onClick={() => handleSelectList(list.id)}
              >
                <div className="flex-1 min-w-0">
                  <div className="truncate">{list.name}</div>
                  <div className="text-xs text-muted-foreground">
                    {list.item_count - list.checked_count} remaining
                    {list.checked_count > 0 && ` / ${list.checked_count} done`}
                  </div>
                </div>

                {/* Edit/delete for admin */}
                {currentMember.role === 'admin' && (
                  <div className="flex items-center gap-0.5 opacity-0 group-hover:opacity-100 transition-opacity shrink-0">
                    <button
                      onClick={(e) => {
                        e.stopPropagation()
                        handleEditList(list)
                      }}
                      className="size-8 flex items-center justify-center rounded-lg text-muted-foreground hover:text-foreground hover:bg-muted transition-colors"
                      title="Rename list"
                    >
                      <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                        <path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7" />
                        <path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z" />
                      </svg>
                    </button>
                    {!list.is_default && (
                      <button
                        onClick={(e) => {
                          e.stopPropagation()
                          handleDeleteList(list.id)
                        }}
                        className="size-8 flex items-center justify-center rounded-lg text-muted-foreground hover:text-destructive hover:bg-muted transition-colors"
                        title="Delete list"
                      >
                        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                          <polyline points="3 6 5 6 21 6" />
                          <path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2" />
                        </svg>
                      </button>
                    )}
                  </div>
                )}
              </div>
            ))}

            {lists.length === 0 && (
              <div className="text-center py-16 text-muted-foreground">
                <ListIcon className="size-12 mx-auto mb-3 opacity-40" />
                <p className="text-lg font-medium">No lists yet</p>
                <p className="text-sm mt-1 mb-4">Create a list to organize your family&apos;s to-dos.</p>
                <Button onClick={handleCreateList}>+ New List</Button>
              </div>
            )}
          </div>
        </div>

        {/* Right panel: list items */}
        <div className={`flex-1 min-w-0 ${showMobileLists ? 'hidden lg:block' : ''}`}>
          {selectedList ? (
            <ListItems
              list={selectedList}
              items={items}
              setItems={setItems}
              onRefresh={refreshAll}
              householdId={household.id}
              preferredDeliveryService={preferredDeliveryService}
            />
          ) : (
            <div className="text-center py-12 text-muted-foreground">
              <p className="text-lg">Select a list</p>
              <p className="text-sm mt-1">Choose a list from the sidebar to view its items</p>
            </div>
          )}
        </div>
      </div>

      {/* List form dialog */}
      <ListFormDialog
        open={showListForm}
        onOpenChange={setShowListForm}
        list={editingList}
        onSaved={handleListSaved}
      />
    </div>
  )
}
