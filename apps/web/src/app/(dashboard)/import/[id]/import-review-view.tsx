'use client'

import { useState, useTransition } from 'react'
import Link from 'next/link'
import { ArrowLeft, CheckCheck, Loader2, AlertCircle } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { ImportItemCard } from '@/components/import/import-item-card'
import { acceptAllImportItems } from '../actions'
import { toast } from 'sonner'
import { useRouter } from 'next/navigation'
import type { Json } from '@/types/database'

interface ImportItemRow {
  id: string
  import_id: string
  item_type: string
  data: Json
  status: string
  target_id: string | null
  created_at: string
}

interface ImportRow {
  id: string
  household_id: string
  uploaded_by: string | null
  source: string
  storage_path: string | null
  original_filename: string | null
  status: string
  error_message: string | null
  extracted_data: Json | null
  created_at: string
  updated_at: string
  import_items: ImportItemRow[]
}

interface Props {
  importData: ImportRow
}

const statusColors: Record<string, 'default' | 'secondary' | 'destructive' | 'outline'> = {
  pending: 'outline',
  processing: 'secondary',
  ready: 'default',
  completed: 'secondary',
  failed: 'destructive',
}

export function ImportReviewView({ importData }: Props) {
  const router = useRouter()
  const [isPending, startTransition] = useTransition()
  const [localItems, setLocalItems] = useState(importData.import_items)

  const events = localItems.filter((i) => i.item_type === 'event')
  const tasks = localItems.filter((i) => i.item_type === 'task')
  const listItems = localItems.filter((i) => i.item_type === 'list_item')

  const pendingItems = localItems.filter((i) => i.status === 'pending')

  function handleItemUpdate(itemId: string, newStatus: string) {
    setLocalItems((prev) =>
      prev.map((item) => (item.id === itemId ? { ...item, status: newStatus } : item))
    )
  }

  function handleAcceptAll() {
    startTransition(async () => {
      const result = await acceptAllImportItems(importData.id)
      if (result.error) {
        toast.error(result.error)
      } else {
        toast.success(`Accepted ${result.accepted} items`)
        setLocalItems((prev) =>
          prev.map((item) =>
            item.status === 'pending' ? { ...item, status: 'accepted' } : item
          )
        )
        router.refresh()
      }
    })
  }

  const createdDate = new Date(importData.created_at).toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  })

  return (
    <>
      <div className="flex items-center gap-3">
        <Link href="/import">
          <Button variant="ghost" size="icon" className="min-h-[48px] min-w-[48px]">
            <ArrowLeft className="size-5" />
          </Button>
        </Link>
        <div className="flex-1 min-w-0">
          <h1 className="text-xl font-bold truncate">
            {importData.original_filename ?? 'Import'}
          </h1>
          <div className="flex items-center gap-2 mt-1">
            <Badge variant="secondary">{importData.source}</Badge>
            <Badge variant={statusColors[importData.status] ?? 'outline'}>
              {importData.status}
            </Badge>
            <span className="text-xs text-muted-foreground">{createdDate}</span>
          </div>
        </div>
      </div>

      {importData.status === 'processing' && (
        <div className="flex items-center gap-3 rounded-xl border p-4 bg-muted/50">
          <Loader2 className="size-5 animate-spin text-muted-foreground" />
          <p className="text-sm text-muted-foreground">Sidekick is reading your file...</p>
        </div>
      )}

      {importData.status === 'failed' && (
        <div className="flex items-center gap-3 rounded-xl border border-destructive/50 p-4 bg-destructive/5">
          <AlertCircle className="size-5 text-destructive" />
          <div>
            <p className="text-sm font-medium text-destructive">Import failed</p>
            {importData.error_message && (
              <p className="text-xs text-muted-foreground mt-1">{importData.error_message}</p>
            )}
          </div>
        </div>
      )}

      {(importData.status === 'ready' || importData.status === 'completed') && (
        <>
          {pendingItems.length > 0 && (
            <div className="flex justify-end">
              <Button
                onClick={handleAcceptAll}
                disabled={isPending}
                className="min-h-[48px] gap-2"
              >
                {isPending ? (
                  <Loader2 className="size-4 animate-spin" />
                ) : (
                  <CheckCheck className="size-4" />
                )}
                Accept All ({pendingItems.length})
              </Button>
            </div>
          )}

          {events.length > 0 && (
            <section className="space-y-3">
              <h2 className="text-lg font-semibold">Events ({events.length})</h2>
              {events.map((item) => (
                <ImportItemCard
                  key={item.id}
                  item={item}
                  onUpdate={handleItemUpdate}
                />
              ))}
            </section>
          )}

          {tasks.length > 0 && (
            <section className="space-y-3">
              <h2 className="text-lg font-semibold">Tasks ({tasks.length})</h2>
              {tasks.map((item) => (
                <ImportItemCard
                  key={item.id}
                  item={item}
                  onUpdate={handleItemUpdate}
                />
              ))}
            </section>
          )}

          {listItems.length > 0 && (
            <section className="space-y-3">
              <h2 className="text-lg font-semibold">List Items ({listItems.length})</h2>
              {listItems.map((item) => (
                <ImportItemCard
                  key={item.id}
                  item={item}
                  onUpdate={handleItemUpdate}
                />
              ))}
            </section>
          )}

          {localItems.length === 0 && (
            <p className="text-sm text-muted-foreground text-center py-8">
              No items were extracted from this file.
            </p>
          )}
        </>
      )}
    </>
  )
}
