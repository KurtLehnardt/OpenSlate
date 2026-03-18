'use client'

import { useState } from 'react'
import { Trash2, FolderInput, X, Check, Play } from 'lucide-react'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
} from '@/components/ui/dialog'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { deletePhoto, assignPhotoToAlbum } from '@/app/(dashboard)/photos/actions'
import { toast } from 'sonner'
import type { Album, Media } from '@/types/database'

interface PhotoGridProps {
  media: Media[]
  albums: Album[]
  supabaseUrl: string
  onChanged?: () => void
}

export function PhotoGrid({ media, albums, supabaseUrl, onChanged }: PhotoGridProps) {
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set())
  const [viewPhoto, setViewPhoto] = useState<Media | null>(null)
  const [isDeleting, setIsDeleting] = useState(false)
  const [confirmDelete, setConfirmDelete] = useState(false)

  const selectMode = selectedIds.size > 0

  function getUrl(item: Media, thumbnail = false): string {
    const path = thumbnail
      ? (item.thumbnail_path ?? item.storage_path)
      : item.storage_path
    return `${supabaseUrl}/storage/v1/object/public/media/${path}`
  }

  function toggleSelect(id: string) {
    setSelectedIds((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }

  function clearSelection() {
    setSelectedIds(new Set())
    setConfirmDelete(false)
  }

  async function handleBulkDelete() {
    if (!confirmDelete) {
      setConfirmDelete(true)
      return
    }

    setIsDeleting(true)
    try {
      const ids = Array.from(selectedIds)
      const results = await Promise.all(ids.map((id) => deletePhoto(id)))
      const errors = results.filter((r) => r.error)
      if (errors.length > 0) {
        toast.error(`Failed to delete ${errors.length} photo(s)`)
      } else {
        toast.success(`Deleted ${ids.length} photo(s)`)
      }
      clearSelection()
      onChanged?.()
    } catch {
      toast.error('Failed to delete photos')
    } finally {
      setIsDeleting(false)
    }
  }

  async function handleBulkAssign(albumId: string | null) {
    if (!albumId) return
    const ids = Array.from(selectedIds)
    const targetAlbumId = albumId === '__none__' ? null : albumId
    try {
      const results = await Promise.all(ids.map((id) => assignPhotoToAlbum(id, targetAlbumId)))
      const errors = results.filter((r) => r.error)
      if (errors.length > 0) {
        toast.error(`Failed to move ${errors.length} photo(s)`)
      } else {
        toast.success(`Moved ${ids.length} photo(s)`)
      }
      clearSelection()
      onChanged?.()
    } catch {
      toast.error('Failed to move photos')
    }
  }

  const isVideo = (item: Media) => item.type === 'video'

  return (
    <div className="space-y-3">
      {/* Bulk action bar */}
      {selectMode && (
        <div className="flex items-center gap-2 flex-wrap p-2 rounded-lg border bg-muted/50">
          <span className="text-sm font-medium mr-auto">
            {selectedIds.size} selected
          </span>

          {albums.length > 0 && (
            <Select onValueChange={handleBulkAssign}>
              <SelectTrigger className="h-9 min-h-[48px] w-auto gap-1">
                <FolderInput className="size-4" />
                <SelectValue placeholder="Move to album" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="__none__">No album</SelectItem>
                {albums.map((a) => (
                  <SelectItem key={a.id} value={a.id}>
                    {a.title}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          )}

          <Button
            variant={confirmDelete ? 'destructive' : 'outline'}
            size="sm"
            onClick={handleBulkDelete}
            disabled={isDeleting}
            className="min-h-[48px] gap-1"
          >
            {confirmDelete ? <Check className="size-4" /> : <Trash2 className="size-4" />}
            {confirmDelete ? 'Confirm Delete' : 'Delete'}
          </Button>

          <Button
            variant="ghost"
            size="sm"
            onClick={clearSelection}
            className="min-h-[48px]"
          >
            <X className="size-4" />
          </Button>
        </div>
      )}

      {/* Grid */}
      <div className="grid grid-cols-3 sm:grid-cols-4 md:grid-cols-5 lg:grid-cols-6 gap-1.5">
        {media.map((item) => {
          const isSelected = selectedIds.has(item.id)
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => {
                if (selectMode) {
                  toggleSelect(item.id)
                } else {
                  setViewPhoto(item)
                }
              }}
              onContextMenu={(e) => {
                e.preventDefault()
                toggleSelect(item.id)
              }}
              className={`relative aspect-square rounded-lg overflow-hidden bg-muted min-h-[48px] transition-all ${
                isSelected ? 'ring-2 ring-primary ring-offset-2' : ''
              }`}
            >
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={getUrl(item, true)}
                alt=""
                className="size-full object-cover"
                loading="lazy"
              />
              {/* Video play icon overlay */}
              {isVideo(item) && (
                <div className="absolute inset-0 flex items-center justify-center pointer-events-none">
                  <div className="size-8 rounded-full bg-black/50 flex items-center justify-center">
                    <Play className="size-4 text-white ml-0.5" fill="white" />
                  </div>
                </div>
              )}
              {isSelected && (
                <div className="absolute top-1 right-1 size-5 rounded-full bg-primary text-primary-foreground flex items-center justify-center">
                  <Check className="size-3" />
                </div>
              )}
            </button>
          )
        })}
      </div>

      {media.length === 0 && (
        <p className="text-sm text-muted-foreground text-center py-8">
          No photos yet. Upload one to get started.
        </p>
      )}

      {/* Lightbox */}
      <Dialog open={!!viewPhoto} onOpenChange={(open) => { if (!open) setViewPhoto(null) }}>
        <DialogContent className="sm:max-w-2xl p-0 overflow-hidden" showCloseButton>
          {viewPhoto && (
            isVideo(viewPhoto) ? (
              <video
                src={getUrl(viewPhoto, false)}
                className="w-full max-h-[80vh]"
                controls
                autoPlay
                playsInline
              />
            ) : (
              /* eslint-disable-next-line @next/next/no-img-element */
              <img
                src={getUrl(viewPhoto, false)}
                alt=""
                className="w-full max-h-[80vh] object-contain"
              />
            )
          )}
        </DialogContent>
      </Dialog>
    </div>
  )
}
