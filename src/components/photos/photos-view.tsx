'use client'

import { useState, useCallback, useTransition } from 'react'
import { ChevronLeft } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Tabs, TabsList, TabsTrigger, TabsContent } from '@/components/ui/tabs'
import { useRealtime } from '@/lib/hooks/use-realtime'
import { getMedia, getAlbums } from '@/app/(dashboard)/photos/actions'
import { PhotoUpload } from '@/components/photos/photo-upload'
import { PhotoGrid } from '@/components/photos/photo-grid'
import { AlbumList } from '@/components/photos/album-list'
import { AlbumForm } from '@/components/photos/album-form'
import type { Album, Media } from '@/types/database'

interface PhotosViewProps {
  initialMedia: Media[]
  initialAlbums: Album[]
  householdId: string
  memberId: string
  supabaseUrl: string
}

export function PhotosView({
  initialMedia,
  initialAlbums,
  householdId,
  memberId,
  supabaseUrl,
}: PhotosViewProps) {
  const [media, setMedia] = useState<Media[]>(initialMedia)
  const [albums, setAlbums] = useState<Album[]>(initialAlbums)
  const [selectedAlbum, setSelectedAlbum] = useState<Album | null>(null)
  const [editingAlbum, setEditingAlbum] = useState<Album | null>(null)
  const [, startTransition] = useTransition()

  const refreshMedia = useCallback(() => {
    startTransition(async () => {
      const result = await getMedia(householdId)
      if (result.media) setMedia(result.media)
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
          supabaseUrl={supabaseUrl}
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
      </div>
    )
  }

  return (
    <div className="space-y-4 max-w-4xl mx-auto">
      <div className="flex items-center justify-between">
        <h1 className="text-2xl font-bold">Photos</h1>
        <PhotoUpload
          householdId={householdId}
          memberId={memberId}
          onUploaded={refreshMedia}
        />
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
            supabaseUrl={supabaseUrl}
            onChanged={refreshAll}
          />
        </TabsContent>

        <TabsContent value="albums">
          <AlbumList
            albums={albums}
            media={media}
            householdId={householdId}
            supabaseUrl={supabaseUrl}
            onSelectAlbum={setSelectedAlbum}
            onAlbumsChanged={refreshAlbums}
          />
        </TabsContent>
      </Tabs>
    </div>
  )
}
