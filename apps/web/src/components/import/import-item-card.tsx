'use client'

import { useState, useTransition } from 'react'
import { Check, X, Loader2, Calendar, ClipboardList, ShoppingCart } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { Card, CardContent } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { reviewImportItem } from '@/app/(dashboard)/import/actions'
import { toast } from 'sonner'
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

interface Props {
  item: ImportItemRow
  onUpdate: (itemId: string, newStatus: string) => void
}

const typeConfig: Record<string, { label: string; color: string; icon: React.ElementType }> = {
  event: { label: 'Event', color: 'bg-blue-100 text-blue-800 dark:bg-blue-900/30 dark:text-blue-300', icon: Calendar },
  task: { label: 'Task', color: 'bg-amber-100 text-amber-800 dark:bg-amber-900/30 dark:text-amber-300', icon: ClipboardList },
  list_item: { label: 'List Item', color: 'bg-green-100 text-green-800 dark:bg-green-900/30 dark:text-green-300', icon: ShoppingCart },
}

function confidenceLabel(val: number | undefined): { text: string; color: string } {
  if (val === undefined || val === null || val >= 0.8) return { text: 'High', color: 'text-green-600 dark:text-green-400' }
  if (val >= 0.5) return { text: 'Medium', color: 'text-amber-600 dark:text-amber-400' }
  return { text: 'Low', color: 'text-red-600 dark:text-red-400' }
}

export function ImportItemCard({ item, onUpdate }: Props) {
  const data = item.data as Record<string, unknown>
  const [editData, setEditData] = useState<Record<string, unknown>>(data)
  const [isPending, startTransition] = useTransition()
  const isResolved = item.status === 'accepted' || item.status === 'discarded' || item.status === 'edited'

  const config = typeConfig[item.item_type] ?? typeConfig.task
  const TypeIcon = config.icon
  const confidence = confidenceLabel(data.confidence as number | undefined)

  function updateField(key: string, value: string) {
    setEditData((prev) => ({ ...prev, [key]: value }))
  }

  function hasEdits() {
    return JSON.stringify(data) !== JSON.stringify(editData)
  }

  function handleAction(action: 'accept' | 'discard') {
    startTransition(async () => {
      const edited = hasEdits() ? JSON.stringify(editData) : undefined
      const result = await reviewImportItem(item.id, action, edited)
      if (result.error) {
        toast.error(result.error)
      } else {
        const newStatus = action === 'discard' ? 'discarded' : edited ? 'edited' : 'accepted'
        onUpdate(item.id, newStatus)
        toast.success(action === 'accept' ? 'Item accepted' : 'Item discarded')
      }
    })
  }

  return (
    <Card
      className={`transition-opacity ${isResolved ? 'opacity-60' : ''}`}
    >
      <CardContent className="space-y-3">
        <div className="flex items-center gap-2 flex-wrap">
          <span className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-medium ${config.color}`}>
            <TypeIcon className="size-3" />
            {config.label}
          </span>
          <span className={`text-xs font-medium ${confidence.color}`}>
            {confidence.text} confidence
          </span>
          {isResolved && (
            <Badge variant={item.status === 'discarded' ? 'destructive' : 'secondary'}>
              {item.status}
            </Badge>
          )}
        </div>

        {item.item_type === 'event' && (
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            <div className="sm:col-span-2">
              <Label className="text-xs">Title</Label>
              <Input
                value={(editData.title as string) ?? ''}
                onChange={(e) => updateField('title', e.target.value)}
                disabled={isResolved || isPending}
                className="mt-1"
              />
            </div>
            <div>
              <Label className="text-xs">Date</Label>
              <Input
                type="date"
                value={(editData.date as string) ?? ''}
                onChange={(e) => updateField('date', e.target.value)}
                disabled={isResolved || isPending}
                className="mt-1"
              />
            </div>
            <div>
              <Label className="text-xs">Time</Label>
              <Input
                type="time"
                value={(editData.start_time as string) ?? ''}
                onChange={(e) => updateField('start_time', e.target.value)}
                disabled={isResolved || isPending}
                className="mt-1"
              />
            </div>
            <div className="sm:col-span-2">
              <Label className="text-xs">Location</Label>
              <Input
                value={(editData.location as string) ?? ''}
                onChange={(e) => updateField('location', e.target.value)}
                disabled={isResolved || isPending}
                className="mt-1"
                placeholder="Optional"
              />
            </div>
          </div>
        )}

        {item.item_type === 'task' && (
          <div className="space-y-2">
            <div>
              <Label className="text-xs">Title</Label>
              <Input
                value={(editData.title as string) ?? ''}
                onChange={(e) => updateField('title', e.target.value)}
                disabled={isResolved || isPending}
                className="mt-1"
              />
            </div>
            <div>
              <Label className="text-xs">Description</Label>
              <Input
                value={(editData.description as string) ?? ''}
                onChange={(e) => updateField('description', e.target.value)}
                disabled={isResolved || isPending}
                className="mt-1"
                placeholder="Optional"
              />
            </div>
            <div>
              <Label className="text-xs">Category</Label>
              <Input
                value={(editData.category as string) ?? ''}
                onChange={(e) => updateField('category', e.target.value)}
                disabled={isResolved || isPending}
                className="mt-1"
                placeholder="Optional"
              />
            </div>
          </div>
        )}

        {item.item_type === 'list_item' && (
          <div>
            <Label className="text-xs">Title</Label>
            <Input
              value={(editData.title as string) ?? ''}
              onChange={(e) => updateField('title', e.target.value)}
              disabled={isResolved || isPending}
              className="mt-1"
            />
          </div>
        )}

        {!isResolved && (
          <div className="flex items-center gap-2 pt-1">
            <Button
              onClick={() => handleAction('accept')}
              disabled={isPending}
              className="min-h-[48px] min-w-[48px] gap-2 flex-1"
            >
              {isPending ? (
                <Loader2 className="size-4 animate-spin" />
              ) : (
                <Check className="size-4" />
              )}
              Accept
            </Button>
            <Button
              variant="outline"
              onClick={() => handleAction('discard')}
              disabled={isPending}
              className="min-h-[48px] min-w-[48px] gap-2 flex-1"
            >
              <X className="size-4" />
              Discard
            </Button>
          </div>
        )}
      </CardContent>
    </Card>
  )
}
