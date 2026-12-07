'use client'

import { useState, useCallback, useTransition, useEffect } from 'react'
import { ChevronLeft, Plus, Check, X, Loader2, Settings, Cloud } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Tabs, TabsList, TabsTrigger, TabsContent } from '@/components/ui/tabs'
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Select, SelectTrigger, SelectContent, SelectItem, SelectValue } from '@/components/ui/select'
import { Label } from '@/components/ui/label'
import { useScreensaverContext } from '@/lib/hooks/use-screensaver'
import { updateScreensaverSettings } from '@/app/(dashboard)/household/actions'
import { IDLE_TIMEOUT_OPTIONS } from '@/lib/screensaver-idle'
import type { ScreensaverSettings } from '@/lib/screensaver-settings'
import { useRealtime } from '@/lib/hooks/use-realtime'
import { getMedia, getAlbums, assignPhotosToAlbum } from '@/app/(dashboard)/photos/actions'
import { PhotoUpload } from '@/components/photos/photo-upload'
import { CloudPhotoPicker, ApplePhotosHint } from '@/components/photos/cloud-photo-picker'
import { PhotoGrid, type MediaWithUrls } from '@/components/photos/photo-grid'
import { AlbumList } from '@/components/photos/album-list'
import { AlbumForm } from '@/components/photos/album-form'
import { toast } from 'sonner'
import type { Album } from '@/types/database'

interface PhotosViewProps {
  initialMedia: MediaWithUrls[]
  initialAlbums: Album[]
  householdId: string
  memberId: string
  driveConnected: boolean
  photosConnected: boolean
  isPremium?: boolean
  /**
   * The viewing member's role. updateScreensaverSettings() is admin-only on the
   * server, so a non-admin must never be shown the settings entry point.
   */
  role?: string
}

export function PhotosView({
  initialMedia,
  initialAlbums,
  householdId,
  memberId,
  driveConnected,
  photosConnected,
  isPremium = false,
  role,
}: PhotosViewProps) {
  const isAdmin = role === 'admin'
  const [media, setMedia] = useState<MediaWithUrls[]>(initialMedia)
  const [albums, setAlbums] = useState<Album[]>(initialAlbums)
  const [selectedAlbum, setSelectedAlbum] = useState<Album | null>(null)
  const [editingAlbum, setEditingAlbum] = useState<Album | null>(null)
  const [showAddExisting, setShowAddExisting] = useState(false)
  const [addExistingSelected, setAddExistingSelected] = useState<Set<string>>(new Set())
  const [isAddingExisting, setIsAddingExisting] = useState(false)
  const [showScreensaverSettings, setShowScreensaverSettings] = useState(false)
  const [showCloudPicker, setShowCloudPicker] = useState(false)
  const [, startTransition] = useTransition()
  const { preview: previewScreensaver, refreshPhotos: refreshScreensaverPhotos, applySettings: applyScreensaverSettings, settings: screensaverSettings } = useScreensaverContext()

  // Handle ?success=google_photos_connected search param toast
  useEffect(() => {
    const params = new URLSearchParams(window.location.search)
    if (params.get('success') === 'google_photos_connected') {
      toast.success('Google Photos connected successfully!')
      // Clean up the URL param
      const url = new URL(window.location.href)
      url.searchParams.delete('success')
      window.history.replaceState({}, '', url.pathname)
    }
  }, [])

  const refreshMedia = useCallback(() => {
    startTransition(async () => {
      const result = await getMedia(householdId)
      if (result.media) setMedia(result.media as MediaWithUrls[])
    })
  }, [householdId])

  const refreshAlbums = useCallback(() => {
    startTransition(async () => {
      const result = await getAlbums(householdId)
      if (result.albums) setAlbums(result.albums)
    })
  }, [householdId])

  const refreshAll = useCallback(() => {
    refreshMedia()
    refreshAlbums()
  }, [refreshMedia, refreshAlbums])

  useRealtime({
    table: 'media',
    filter: `household_id=eq.${householdId}`,
    onInsert: refreshMedia,
    onUpdate: refreshMedia,
    onDelete: refreshMedia,
  })

  useRealtime({
    table: 'albums',
    filter: `household_id=eq.${householdId}`,
    onInsert: refreshAlbums,
    onUpdate: refreshAlbums,
    onDelete: refreshAlbums,
  })

  function toggleAddExistingSelect(id: string) {
    setAddExistingSelected((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }

  async function handleAddExistingToAlbum() {
    if (!selectedAlbum || addExistingSelected.size === 0) return
    setIsAddingExisting(true)
    try {
      const ids = Array.from(addExistingSelected)
      const result = await assignPhotosToAlbum(ids, selectedAlbum.id, householdId)
      if (result.error) {
        toast.error(`Failed to add photos: ${result.error}`)
      } else {
        toast.success(`Added ${result.count} photo(s) to album`)
      }
      setShowAddExisting(false)
      setAddExistingSelected(new Set())
      refreshAll()
    } catch {
      toast.error('Failed to add photos to album')
    } finally {
      setIsAddingExisting(false)
    }
  }

  // Photos not in the current album (for the "Add Existing" dialog)
  const photosNotInAlbum = selectedAlbum
    ? media.filter((m) => m.album_id !== selectedAlbum.id)
    : []

  // Album detail view
  if (selectedAlbum) {
    const albumMedia = media.filter((m) => m.album_id === selectedAlbum.id)
    return (
      <div className="space-y-4 max-w-4xl mx-auto">
        <div className="flex items-center justify-between">
          <Button
            variant="outline"
            onClick={() => setSelectedAlbum(null)}
            className="min-h-[48px] gap-1"
          >
            <ChevronLeft className="size-4" />
            Back
          </Button>
          <div className="flex items-center gap-2">
            <Button
              variant="outline"
              size="sm"
              onClick={() => {
                setAddExistingSelected(new Set())
                setShowAddExisting(true)
              }}
              className="min-h-[48px] gap-1"
            >
              <Plus className="size-4" />
              Add Existing
            </Button>
            <PhotoUpload
              isPremium={isPremium}
              householdId={householdId}
              memberId={memberId}
              albumId={selectedAlbum.id}
              onUploaded={() => { refreshMedia(); refreshScreensaverPhotos() }}
            />
            <Button
              variant="outline"
              size="sm"
              onClick={() => setEditingAlbum(selectedAlbum)}
              className="min-h-[48px]"
            >
              Edit
            </Button>
          </div>
        </div>
        <h1 className="text-2xl font-bold">{selectedAlbum.title}</h1>
        <PhotoGrid
          media={albumMedia}
          albums={albums}
          householdId={householdId}
          onChanged={refreshAll}
        />
        {editingAlbum && (
          <AlbumForm
            open={!!editingAlbum}
            onOpenChange={(open) => { if (!open) setEditingAlbum(null) }}
            householdId={householdId}
            album={editingAlbum}
            onSaved={() => {
              refreshAlbums()
              // Update selected album name in case it changed
              startTransition(async () => {
                const result = await getAlbums(householdId)
                if (result.albums) {
                  setAlbums(result.albums)
                  const updated = result.albums.find((a) => a.id === selectedAlbum.id)
                  if (updated) setSelectedAlbum(updated)
                }
              })
            }}
          />
        )}

        {/* Add Existing Photos Dialog */}
        <Dialog open={showAddExisting} onOpenChange={setShowAddExisting}>
          <DialogContent className="sm:max-w-3xl max-h-[85vh] flex flex-col">
            <DialogHeader>
              <DialogTitle>Add existing photos to &ldquo;{selectedAlbum.title}&rdquo;</DialogTitle>
            </DialogHeader>
            {photosNotInAlbum.length === 0 ? (
              <p className="text-sm text-muted-foreground text-center py-8">
                No other photos available to add.
              </p>
            ) : (
              <>
                {addExistingSelected.size > 0 && (
                  <div className="flex items-center gap-2 p-2 rounded-lg border bg-muted/50">
                    <span className="text-sm font-medium mr-auto">
                      {addExistingSelected.size} selected
                    </span>
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={() => setAddExistingSelected(new Set())}
                      className="min-h-[48px]"
                    >
                      <X className="size-4" />
                    </Button>
                  </div>
                )}
                <div className="overflow-y-auto flex-1">
                  <div className="grid grid-cols-3 sm:grid-cols-4 md:grid-cols-5 gap-1.5">
                    {photosNotInAlbum.map((item) => {
                      const isSelected = addExistingSelected.has(item.id)
                      return (
                        <button
                          key={item.id}
                          type="button"
                          onClick={() => toggleAddExistingSelect(item.id)}
                          className={`relative aspect-square rounded-lg overflow-hidden bg-muted min-h-[48px] transition-all ${
                            isSelected ? 'ring-2 ring-primary ring-offset-2' : ''
                          }`}
                        >
                          {/* eslint-disable-next-line @next/next/no-img-element */}
                          <img
                            src={item.thumbnailUrl || item.url}
                            alt={`Photo from ${new Date(item.created_at).toLocaleDateString()}`}
                            className="size-full object-cover"
                            loading="lazy"
                          />
                          <div className={`absolute top-1 right-1 size-6 rounded-md border-2 flex items-center justify-center ${
                            isSelected
                              ? 'bg-primary border-primary text-primary-foreground'
                              : 'bg-black/30 border-white/70'
                          }`}>
                            {isSelected && <Check className="size-4" />}
                          </div>
                        </button>
                      )
                    })}
                  </div>
                </div>
                <div className="flex justify-end gap-2 pt-2 border-t">
                  <Button
                    variant="outline"
                    onClick={() => setShowAddExisting(false)}
                    className="min-h-[48px]"
                  >
                    Cancel
                  </Button>
                  <Button
                    onClick={handleAddExistingToAlbum}
                    disabled={addExistingSelected.size === 0 || isAddingExisting}
                    className="min-h-[48px] gap-1"
                  >
                    {isAddingExisting ? <Loader2 className="size-4 animate-spin" /> : <Plus className="size-4" />}
                    Add {addExistingSelected.size > 0 ? `${addExistingSelected.size} photo(s)` : 'to Album'}
                  </Button>
                </div>
              </>
            )}
          </DialogContent>
        </Dialog>
      </div>
    )
  }

  return (
    <div className="space-y-4 max-w-4xl mx-auto">
      <div className="flex items-center justify-between flex-wrap gap-2">
        <div className="flex items-center gap-3">
          <h1 className="text-2xl font-bold">Photos</h1>
          <span className="text-xs text-muted-foreground px-2 py-1 rounded-full bg-muted">
            {media.length}{!isPremium ? ' / 30' : ''} {isPremium ? '(Premium)' : '(Free)'}
          </span>
        </div>
        <div className="flex items-center gap-2">
          {/* Admin-only: updateScreensaverSettings() rejects non-admins server-side,
              so showing this to a `member` offers a control that can only fail. */}
          {isAdmin && (
            <Button variant="outline" size="sm" className="min-h-[44px] gap-1.5" onClick={() => setShowScreensaverSettings(true)}>
              <Settings className="h-4 w-4" />
              Screensaver Settings
            </Button>
          )}
          <Button variant="outline" size="sm" className="min-h-[44px] gap-1.5" onClick={() => setShowCloudPicker(true)}>
            <Cloud className="h-4 w-4" />
            Import from Cloud
          </Button>
          <PhotoUpload
            isPremium={isPremium}
            householdId={householdId}
            memberId={memberId}
            onUploaded={() => { refreshMedia(); refreshScreensaverPhotos() }}
          />
        </div>
      </div>

      <Tabs defaultValue="all">
        <TabsList>
          <TabsTrigger value="all">All Photos</TabsTrigger>
          <TabsTrigger value="albums">Albums</TabsTrigger>
        </TabsList>

        <TabsContent value="all">
          <PhotoGrid
            media={media}
            albums={albums}
            householdId={householdId}
            onChanged={refreshAll}
          />
        </TabsContent>

        <TabsContent value="albums">
          <AlbumList
            albums={albums}
            media={media}
            householdId={householdId}

            onSelectAlbum={setSelectedAlbum}
            onAlbumsChanged={refreshAlbums}
          />
        </TabsContent>
      </Tabs>

      <ApplePhotosHint />

      {/* Cloud Photo Picker Dialog */}
      <Dialog open={showCloudPicker} onOpenChange={setShowCloudPicker}>
        <DialogContent className="sm:max-w-2xl max-h-[85vh] flex flex-col">
          <DialogHeader>
            <DialogTitle>Import from Cloud</DialogTitle>
          </DialogHeader>
          <div className="overflow-y-auto flex-1">
            <CloudPhotoPicker
              householdId={householdId}
              memberId={memberId}
              driveConnected={driveConnected}
              photosConnected={photosConnected}
              onImported={() => {
                refreshMedia()
                refreshScreensaverPhotos()
                setShowCloudPicker(false)
              }}
            />
          </div>
        </DialogContent>
      </Dialog>

      {/* Screensaver Settings Modal */}
      {/* Mounted only while open so its fields start from the current stored
          values every time, instead of a hard-coded default. */}
      {showScreensaverSettings && (
        <ScreensaverSettingsModal
          open
          onClose={() => setShowScreensaverSettings(false)}
          householdId={householdId}
          onPreview={previewScreensaver}
          current={screensaverSettings}
          onSaved={applyScreensaverSettings}
        />
      )}
    </div>
  )
}

// ---------------------------------------------------------------------------
// Screensaver settings modal (inline to avoid circular deps)
// ---------------------------------------------------------------------------
function ScreensaverSettingsModal({
  open,
  onClose,
  householdId,
  onPreview,
  current,
  onSaved,
}: {
  open: boolean
  onClose: () => void
  householdId: string
  onPreview: () => void
  current: ScreensaverSettings
  onSaved: (partial: Partial<ScreensaverSettings>) => void
}) {
  const [idleTimeout, setIdleTimeout] = useState(String(current.screensaver_idle_timeout))
  const [cycleInterval, setCycleInterval] = useState(String(current.screensaver_cycle_interval))
  const [transition, setTransition] = useState<string>(current.screensaver_transition)
  const [photoOrder, setPhotoOrder] = useState<string>(current.screensaver_photo_order)

  // The result must be inspected, not discarded. updateScreensaverSettings() is
  // admin-only and returns { error } rather than throwing, so a floating promise
  // here meant a rejected write looked identical to a successful one: the Select
  // had already moved to the new value and nothing ever told the user it did not
  // stick. Same pattern as household/settings/settings-form.tsx.
  const save = (key: string, value: string | number) => {
    const update = {
      [key]: typeof value === 'string' && !isNaN(Number(value)) ? Number(value) : value,
    }
    updateScreensaverSettings(householdId, update)
      .then((result) => {
        if (result?.error) {
          toast.error('Failed to save')
        } else {
          // The layout's household copy is not re-rendered; tell the live timer.
          onSaved(update as Partial<ScreensaverSettings>)
          toast.success('Saved')
        }
      })
      .catch(() => toast.error('Failed to save'))
  }

  const idleLabels: Record<string, string> = Object.fromEntries(
    IDLE_TIMEOUT_OPTIONS.map((o) => [String(o.value), o.longLabel])
  )
  const cycleLabels: Record<string, string> = {
    '5000': '5 seconds', '10000': '10 seconds', '15000': '15 seconds',
    '30000': '30 seconds', '60000': '1 minute', '120000': '2 minutes',
    '300000': '5 minutes', '600000': '10 minutes',
  }

  return (
    <Dialog open={open} onOpenChange={(v) => { if (!v) onClose() }}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Screensaver Settings</DialogTitle>
        </DialogHeader>
        <div className="space-y-4 py-2">
          <div className="space-y-2">
            <Label>Idle Timeout</Label>
            <Select value={idleTimeout} onValueChange={(v: string | null) => {
              const val = v ?? '300000'
              setIdleTimeout(val)
              save('screensaver_idle_timeout', val)
            }}>
              <SelectTrigger className="h-12 w-full">
                {idleLabels[idleTimeout] ?? 'Select timeout'}
              </SelectTrigger>
              <SelectContent>
                {IDLE_TIMEOUT_OPTIONS.map((o) => (
                  <SelectItem key={o.value} value={String(o.value)}>{o.longLabel}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          <div className="space-y-2">
            <Label>Cycle Interval</Label>
            <Select value={cycleInterval} onValueChange={(v: string | null) => {
              const val = v ?? '10000'
              setCycleInterval(val)
              save('screensaver_cycle_interval', val)
            }}>
              <SelectTrigger className="h-12 w-full">
                {cycleLabels[cycleInterval] ?? 'Select interval'}
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="5000">5 seconds</SelectItem>
                <SelectItem value="10000">10 seconds</SelectItem>
                <SelectItem value="15000">15 seconds</SelectItem>
                <SelectItem value="30000">30 seconds</SelectItem>
                <SelectItem value="60000">1 minute</SelectItem>
                <SelectItem value="120000">2 minutes</SelectItem>
                <SelectItem value="300000">5 minutes</SelectItem>
                <SelectItem value="600000">10 minutes</SelectItem>
              </SelectContent>
            </Select>
          </div>

          <div className="space-y-2">
            <Label>Transition Style</Label>
            <Select value={transition} onValueChange={(v: string | null) => {
              const val = v ?? 'fade'
              setTransition(val)
              save('screensaver_transition', val)
            }}>
              <SelectTrigger className="h-12 w-full">
                <SelectValue placeholder="Select transition" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="fade">Fade</SelectItem>
                <SelectItem value="slide">Slide</SelectItem>
                <SelectItem value="ken-burns">Ken Burns</SelectItem>
              </SelectContent>
            </Select>
          </div>

          <div className="space-y-2">
            <Label>Photo Order</Label>
            <Select value={photoOrder} onValueChange={(v: string | null) => {
              const val = v ?? 'shuffle'
              setPhotoOrder(val)
              save('screensaver_photo_order', val)
            }}>
              <SelectTrigger className="h-12 w-full">
                <SelectValue placeholder="Select order" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="shuffle">Shuffle</SelectItem>
                <SelectItem value="newest">Most Recent First</SelectItem>
                <SelectItem value="oldest">Oldest First</SelectItem>
              </SelectContent>
            </Select>
          </div>

          <Button
            variant="outline"
            className="w-full min-h-[44px]"
            onClick={() => { onClose(); onPreview() }}
          >
            Preview Screensaver
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  )
}
