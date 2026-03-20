'use client'

import { useState, useTransition, useEffect } from 'react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogFooter,
} from '@/components/ui/dialog'
import { useHousehold } from '@/lib/hooks/use-household'
import { createList, updateList } from '@/app/(dashboard)/lists/actions'
import type { List } from '@/types/database'

interface ListFormDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  list?: List
  onSaved: () => void
}

export function ListFormDialog({ open, onOpenChange, list, onSaved }: ListFormDialogProps) {
  const { household } = useHousehold()
  const [name, setName] = useState('')
  const [isPending, startTransition] = useTransition()

  const isEditing = !!list

  useEffect(() => {
    if (open) {
      setName(list?.name ?? '')
    }
  }, [open, list])

  function handleSubmit(e: React.FormEvent) {
    e.preventDefault()
    if (!name.trim()) return

    startTransition(async () => {
      const formData = new FormData()

      if (isEditing) {
        formData.set('listId', list!.id)
        formData.set('name', name)
        const result = await updateList(formData)
        if (result.error) {
          alert(result.error)
          return
        }
      } else {
        formData.set('householdId', household.id)
        formData.set('name', name)
        const result = await createList(formData)
        if (result.error) {
          alert(result.error)
          return
        }
      }

      onSaved()
      onOpenChange(false)
    })
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{isEditing ? 'Rename List' : 'New List'}</DialogTitle>
        </DialogHeader>
        <form onSubmit={handleSubmit}>
          <div className="space-y-4 py-2">
            <div className="space-y-2">
              <Label htmlFor="list-name">Name</Label>
              <Input
                id="list-name"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="e.g. Grocery List"
                className="min-h-[44px]"
                autoFocus
              />
            </div>
          </div>
          <DialogFooter>
            <Button
              type="submit"
              disabled={!name.trim() || isPending}
              className="min-h-[48px] w-full sm:w-auto"
            >
              {isPending ? 'Saving...' : isEditing ? 'Save' : 'Create List'}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
