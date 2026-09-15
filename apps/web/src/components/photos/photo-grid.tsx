'use client'

import { useState, useEffect, useCallback } from 'react'
import Image from 'next/image'
import { Trash2, FolderInput, X, Check, Play, CheckSquare, Loader2, ImageIcon } from 'lucide-react'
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
import { deletePhoto, assignPhotoToAlbum, assignPhotosToAlbum } from '@/app/(dashboard)/photos/actions'
import { warnTransformFallback } from '@/lib/image-transform'
import { toast } from 'sonner'
import type { Album, Media } from '@/types/database'

export interface MediaWithUrls extends Media {
  url: string
  thumbnailUrl: string
}

interface PhotoGridProps {
  media: MediaWithUrls[]
  albums: Album[]
  householdId: string
  onChanged?: () => void
}

export function PhotoGrid({ media, albums, householdId, onChanged }: PhotoGridProps) {
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set())
  const [viewPhoto, setViewPhoto] = useState<MediaWithUrls | null>(null)
  const [isDeleting, setIsDeleting] = useState(false)
  const [confirmDelete, setConfirmDelete] = useState(false)
  const [selectMode, setSelectMode] = useState(false)
  const [isAssigning, setIsAssigning] = useState(false)
  const [isMoving, setIsMoving] = useState(false)

  const hasSelection = selectedIds.size > 0

  // M3: Reset confirmDelete when selection changes
  useEffect(() => {
    setConfirmDelete(false)
  }, [selectedIds])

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
    setSelectMode(false)
  }

  function toggleSelectMode() {
    if (selectMode) {
      clearSelection()
    } else {
      setSelectMode(true)
    }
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
      const failedIds: string[] = []
      const succeededIds: string[] = []
      results.forEach((r, i) => {
        if (r.error) failedIds.push(ids[i])
        else succeededIds.push(ids[i])
      })
      if (failedIds.length > 0) {
        toast.error(`Failed to delete ${failedIds.length} photo(s)`)
        // Keep only failed items selected
        setSelectedIds(new Set(failedIds))
      } else {
        toast.success(`Deleted ${ids.length} photo(s)`)
        clearSelection()
      }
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
    setIsMoving(true)
    try {
      const result = await assignPhotosToAlbum(ids, targetAlbumId, householdId)
      if (result.error) {
        toast.error(`Failed to move photos: ${result.error}`)
        // Keep all selected on full failure
      } else {
        toast.success(`Moved ${result.count} photo(s)`)
        clearSelection()
      }
      onChanged?.()
    } catch {
      toast.error('Failed to move photos')
    } finally {
      setIsMoving(false)
    }
  }

  async function handleLightboxAssign(albumId: string | null) {
    if (!viewPhoto || albumId === null) return
    setIsAssigning(true)
    const targetAlbumId = albumId === '__none__' ? null : albumId
    try {
      const result = await assignPhotoToAlbum(viewPhoto.id, targetAlbumId)
      if (result.error) {
        toast.error('Failed to assign to album')
      } else {
        toast.success(targetAlbumId ? 'Added to album' : 'Removed from album')
        setViewPhoto(prev => prev ? { ...prev, album_id: targetAlbumId } : prev)
        onChanged?.()
      }
    } catch {
      toast.error('Failed to assign to album')
    } finally {
      setIsAssigning(false)
    }
  }

  const isVideo = (item: Media) => item.type === 'video'

  return (
    <div className="space-y-3">
      {/* Toolbar */}
      <div className="flex items-center justify-end gap-2">
        <Button
          variant={selectMode ? 'secondary' : 'outline'}
          size="sm"
          onClick={toggleSelectMode}
          className="min-h-[48px] gap-1"
        >
          <CheckSquare className="size-4" />
          {selectMode ? 'Cancel' : 'Select'}
        </Button>
      </div>

      {/* Bulk action bar */}
      {hasSelection && (
        <div className="flex items-center gap-2 flex-wrap p-2 rounded-lg border bg-muted/50">
          <span className="text-sm font-medium mr-auto">
            {selectedIds.size} selected
          </span>

          {albums.length > 0 && (
            <Select onValueChange={handleBulkAssign} disabled={isMoving}>
              <SelectTrigger className="h-9 min-h-[48px] w-auto gap-1">
                {isMoving ? <Loader2 className="size-4 animate-spin" /> : <FolderInput className="size-4" />}
                <SelectValue placeholder="Move to album" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="__none__">Remove from album</SelectItem>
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
                if (!selectMode) setSelectMode(true)
                toggleSelect(item.id)
              }}
              className={`relative aspect-square rounded-lg overflow-hidden bg-muted min-h-[48px] transition-all ${
                isSelected ? 'ring-2 ring-primary ring-offset-2' : ''
              }`}
            >
              {/*
                getMedia() now signs a 400px transformed rendition for any
                photo with no stored thumbnail, so `thumbnailUrl` is populated
                for every image and the `|| item.url` branch is a safety net
                rather than the common path.

                It is skipped for videos on purpose: there is nothing to
                transform, and `<img src={videoUrl}>` downloads the whole video
                only to fail and render the same placeholder an empty src
                gives for free.
              */}
              <LoadingImage
                src={item.thumbnailUrl || (isVideo(item) ? '' : item.url)}
                /*
                  When thumbnailUrl is a transformed rendition it depends on
                  Supabase image transformations, which are Pro-only. Fall back
                  to the untransformed original rather than a broken tile, so a
                  Free project sees today's behaviour instead of a regression.
                  Not offered for videos: there is nothing to render.
                */
                fallbackSrc={isVideo(item) ? undefined : item.url}
                alt={`Photo from ${new Date(item.created_at).toLocaleDateString()}`}
                className="size-full object-cover"
                optimizedWidth={384}
              />
              {/* Video play icon overlay */}
              {isVideo(item) && (
                <div className="absolute inset-0 flex items-center justify-center pointer-events-none">
                  <div className="size-8 rounded-full bg-black/50 flex items-center justify-center">
                    <Play className="size-4 text-white ml-0.5" fill="white" />
                  </div>
                </div>
              )}
              {/* Selection mode checkbox overlay */}
              {selectMode && (
                <div className={`absolute top-1 right-1 size-6 rounded-md border-2 flex items-center justify-center ${
                  isSelected
                    ? 'bg-primary border-primary text-primary-foreground'
                    : 'bg-black/30 border-white/70'
                }`}>
                  {isSelected && <Check className="size-4" />}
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
            <div className="flex flex-col">
              {isVideo(viewPhoto) ? (
                <video
                  src={viewPhoto.url}
                  className="w-full max-h-[70vh]"
                  controls
                  autoPlay
                  playsInline
                />
              ) : (
                <LoadingImage
                  src={viewPhoto.url}
                  alt={`Photo from ${new Date(viewPhoto.created_at).toLocaleDateString()}`}
                  className="w-full max-h-[70vh] object-contain"
                />
              )}
              {/* Lightbox action bar */}
              {albums.length > 0 && (
                <div className="p-3 border-t flex items-center gap-2">
                  <FolderInput className="size-4 text-muted-foreground shrink-0" />
                  <Select
                    value={viewPhoto.album_id ?? '__none__'}
                    onValueChange={handleLightboxAssign}
                    disabled={isAssigning}
                  >
                    <SelectTrigger className="min-h-[48px] w-full">
                      {viewPhoto.album_id
                        ? albums.find(a => a.id === viewPhoto.album_id)?.title ?? 'Choose album'
                        : 'Choose album'
                      }
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="__none__">Remove from album</SelectItem>
                      {albums.map((a) => (
                        <SelectItem key={a.id} value={a.id}>
                          {a.title}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
              )}
            </div>
          )}
        </DialogContent>
      </Dialog>
    </div>
  )
}

// ---------------------------------------------------------------------------
// Image with loading spinner — shows spinner until image fully loads
// ---------------------------------------------------------------------------
/**
 * Hosts next/image is configured to optimise (see next.config.ts
 * images.remotePatterns). Anything else falls back to a plain <img>, so a
 * misconfigured or missing remotePattern degrades to today's behaviour instead
 * of throwing on every tile.
 */
const OPTIMISABLE_HOSTS: string[] = (() => {
  const hosts = ['lh3.googleusercontent.com']
  try {
    const raw = process.env.NEXT_PUBLIC_SUPABASE_URL
    if (raw) hosts.push(new URL(raw).hostname)
  } catch {
    // Leave the Supabase host out; those tiles use the plain <img> path.
  }
  return hosts
})()

function canOptimise(src: string): boolean {
  try {
    return OPTIMISABLE_HOSTS.includes(new URL(src).hostname)
  } catch {
    return false
  }
}

function LoadingImage({
  src,
  alt,
  className,
  /**
   * Rendered width hint for the optimizer. Grid tiles are small; without this
   * a missing thumbnail_path meant downloading the full-size original (~2 MB)
   * for a ~160px square — a 200-photo grid pulled ~400 MB instead of ~7 MB.
   */
  optimizedWidth,
  /**
   * Swapped in when `src` fails to load, before giving up and showing the
   * broken placeholder. Used for transformed renditions, which depend on
   * Supabase image transformations being enabled (Pro plan and above).
   */
  fallbackSrc,
}: {
  src: string
  alt: string
  className?: string
  optimizedWidth?: number
  fallbackSrc?: string
}) {
  const [loaded, setLoaded] = useState(false)
  const [error, setError] = useState(false)
  /**
   * The src that failed, compared against the current `src` rather than held
   * as a boolean so that a new `src` prop resets it without an extra effect.
   */
  const [failedSrc, setFailedSrc] = useState<string | null>(null)

  const hasFallback = !!fallbackSrc && fallbackSrc !== src
  const activeSrc = hasFallback && failedSrc === src ? fallbackSrc : src

  function handleError() {
    if (hasFallback && failedSrc !== src) {
      // Retry once with the untransformed original instead of showing the
      // broken placeholder.
      warnTransformFallback('photo-grid')
      setFailedSrc(src)
      return
    }
    setError(true)
    setLoaded(true)
  }

  // Reset state when the rendered src changes + timeout fallback.
  // Keyed on activeSrc, not src, so swapping to the fallback restarts the
  // spinner and the 8s timeout rather than leaving a stale error showing.
  useEffect(() => {
    setLoaded(false)
    setError(false)
    // Fallback: if image hasn't loaded after 8s, show it anyway
    const timer = setTimeout(() => setLoaded(true), 8000)
    return () => clearTimeout(timer)
  }, [activeSrc])

  if (!src) {
    return (
      <div className={`flex items-center justify-center bg-muted ${className || ''}`}>
        <ImageIcon className="size-8 text-muted-foreground/50" />
      </div>
    )
  }

  return (
    <div className={`relative ${className || ''}`}>
      {/* Spinner overlay — shown while loading */}
      {!loaded && !error && (
        <div className="absolute inset-0 flex items-center justify-center bg-muted z-10">
          <Loader2 className="size-6 animate-spin text-muted-foreground" />
        </div>
      )}
      {/* Error state — show broken placeholder */}
      {error && !loaded && (
        <div className="absolute inset-0 flex items-center justify-center bg-muted z-10">
          <ImageIcon className="size-6 text-muted-foreground/50" />
        </div>
      )}
      {optimizedWidth && canOptimise(activeSrc) ? (
        <Image
          src={activeSrc}
          alt={alt}
          width={optimizedWidth}
          height={optimizedWidth}
          sizes={`${optimizedWidth}px`}
          className={`${className || ''} ${loaded ? 'opacity-100' : 'opacity-0'} transition-opacity duration-300`}
          loading="lazy"
          onLoad={() => setLoaded(true)}
          onError={handleError}
        />
      ) : (
        /* eslint-disable-next-line @next/next/no-img-element */
        <img
          src={activeSrc}
          alt={alt}
          className={`${className || ''} ${loaded ? 'opacity-100' : 'opacity-0'} transition-opacity duration-300`}
          loading="lazy"
          onLoad={() => setLoaded(true)}
          onError={handleError}
        />
      )}
    </div>
  )
}
