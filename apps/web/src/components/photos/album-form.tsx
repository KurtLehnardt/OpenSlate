'use client'

import { useState } from 'react'
import { Loader2 } from 'lucide-react'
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
import { createAlbum, updateAlbum } from '@/app/(dashboard)/photos/actions'
import { toast } from 'sonner'
import type { Album } from '@/types/database'

interface AlbumFormProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  householdId: string
  album?: Album | null
  onSaved?: () => void
}

export function AlbumForm({ open, onOpenChange, householdId, album, onSaved }: AlbumFormProps) {
  const [title, setTitle] = useState(album?.title ?? '')
  const [isScreensaver, setIsScreensaver] = useState(album?.is_screensaver ?? false)
  const [isSaving, setIsSaving] = useState(false)

  const isEditing = !!album

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault()
    if (!title.trim()) return

    setIsSaving(true)
    try {
      const formData = new FormData()
      formData.append('title', title.trim())

      if (isEditing) {
        formData.append('albumId', album.id)
        formData.append('is_screensaver', String(isScreensaver))
        const result = await updateAlbum(formData)
        if (result.error) {
          toast.error(result.error)
          return
        }
        toast.success('Album updated')
      } else {
        formData.append('householdId', householdId)
        const result = await createAlbum(formData)
        if (result.error) {
          toast.error(result.error)
          return
        }
        toast.success('Album created')
      }

      onSaved?.()
      onOpenChange(false)
      setTitle('')
      setIsScreensaver(false)
    } catch {
      toast.error('Failed to save album')
    } finally {
      setIsSaving(false)
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-sm">
        <DialogHeader>
          <DialogTitle>{isEditing ? 'Edit Album' : 'Create Album'}</DialogTitle>
        </DialogHeader>
        <form onSubmit={handleSubmit} className="space-y-4">
          <div className="space-y-2">
            <Label htmlFor="album-title">Title</Label>
            <Input
              id="album-title"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="Album name"
              required
              autoFocus
            />
          </div>

          <div className="flex items-center gap-3">
            <input
              type="checkbox"
              id="is-screensaver"
              checked={isScreensaver}
              onChange={(e) => setIsScreensaver(e.target.checked)}
              className="size-5 rounded border-input accent-primary"
            />
            <Label htmlFor="is-screensaver" className="text-sm">
              Use as screensaver album
            </Label>
          </div>

          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              onClick={() => onOpenChange(false)}
              className="min-h-[48px]"
            >
              Cancel
            </Button>
            <Button type="submit" disabled={isSaving || !title.trim()} className="min-h-[48px]">
              {isSaving && <Loader2 className="size-4 animate-spin mr-2" />}
              {isEditing ? 'Save' : 'Create'}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
