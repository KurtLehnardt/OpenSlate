'use client'

import { useState, useCallback, useTransition } from 'react'
import { ChevronLeft, Plus, Check, X, Loader2, Settings } from 'lucide-react'
import Link from 'next/link'
import { Button } from '@/components/ui/button'
import { Tabs, TabsList, TabsTrigger, TabsContent } from '@/components/ui/tabs'
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { useRealtime } from '@/lib/hooks/use-realtime'
import { getMedia, getAlbums, assignPhotosToAlbum } from '@/app/(dashboard)/photos/actions'
import { PhotoUpload } from '@/components/photos/photo-upload'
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
}

export function PhotosView({
  initialMedia,
  initialAlbums,
  householdId,
  memberId,
}: PhotosViewProps) {
  const [media, setMedia] = useState<MediaWithUrls[]>(initialMedia)
  const [albums, setAlbums] = useState<Album[]>(initialAlbums)
  const [selectedAlbum, setSelectedAlbum] = useState<Album | null>(null)
  const [editingAlbum, setEditingAlbum] = useState<Album | null>(null)
  const [showAddExisting, setShowAddExisting] = useState(false)
  const [addExistingSelected, setAddExistingSelected] = useState<Set<string>>(new Set())
  const [isAddingExisting, setIsAddingExisting] = useState(false)
  const [, startTransition] = useTransition()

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
              householdId={householdId}
              memberId={memberId}
              albumId={selectedAlbum.id}
              onUploaded={refreshMedia}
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
      <div className="flex items-center justify-between">
        <h1 className="text-2xl font-bold">Photos</h1>
        <div className="flex items-center gap-2">
          <Link href="/household/settings#screensaver">
            <Button variant="outline" size="sm" className="min-h-[44px] gap-1.5">
              <Settings className="h-4 w-4" />
              Screensaver Settings
            </Button>
          </Link>
          <PhotoUpload
            householdId={householdId}
            memberId={memberId}
            onUploaded={refreshMedia}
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
    </div>
  )
}
