'use client'

import { useState } from 'react'
import { Plus, Monitor } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { AlbumForm } from '@/components/photos/album-form'
import type { Album, Media } from '@/types/database'

interface AlbumListProps {
  albums: Album[]
  media: Media[]
  householdId: string
  supabaseUrl: string
  onSelectAlbum: (album: Album) => void
  onAlbumsChanged?: () => void
}

export function AlbumList({
  albums,
  media,
  householdId,
  supabaseUrl,
  onSelectAlbum,
  onAlbumsChanged,
}: AlbumListProps) {
  const [showCreate, setShowCreate] = useState(false)

  function getCoverUrl(album: Album): string | null {
    const albumMedia = media.filter((m) => m.album_id === album.id)
    if (albumMedia.length === 0) return null
    const first = albumMedia[0]
    const path = first.thumbnail_path ?? first.storage_path
    return `${supabaseUrl}/storage/v1/object/public/media/${path}`
  }

  function getPhotoCount(album: Album): number {
    return media.filter((m) => m.album_id === album.id).length
  }

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <h2 className="text-lg font-semibold">Albums</h2>
        <Button
          onClick={() => setShowCreate(true)}
          className="min-h-[48px] gap-2"
          size="sm"
        >
          <Plus className="size-4" />
          Create Album
        </Button>
      </div>

      <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-3">
        {albums.map((album) => {
          const coverUrl = getCoverUrl(album)
          const count = getPhotoCount(album)
          return (
            <button
              key={album.id}
              type="button"
              onClick={() => onSelectAlbum(album)}
              className="group relative flex flex-col rounded-xl border bg-card overflow-hidden text-left transition-colors hover:bg-accent/50 min-h-[48px]"
            >
              <div className="aspect-square bg-muted">
                {coverUrl ? (
                  /* eslint-disable-next-line @next/next/no-img-element */
                  <img
                    src={coverUrl}
                    alt={album.title}
                    className="size-full object-cover"
                    loading="lazy"
                  />
                ) : (
                  <div className="size-full flex items-center justify-center text-muted-foreground text-xs">
                    No photos
                  </div>
                )}
              </div>
              <div className="p-2 space-y-1">
                <p className="text-sm font-medium truncate">{album.title}</p>
                <div className="flex items-center gap-2">
                  <span className="text-xs text-muted-foreground">
                    {count} {count === 1 ? 'photo' : 'photos'}
                  </span>
                  {album.is_screensaver && (
                    <Badge variant="secondary" className="text-[10px] px-1 py-0 gap-0.5">
                      <Monitor className="size-3" />
                      Screensaver
                    </Badge>
                  )}
                </div>
              </div>
            </button>
          )
        })}
      </div>

      {albums.length === 0 && (
        <p className="text-sm text-muted-foreground text-center py-8">
          No albums yet. Create one to organize your photos.
        </p>
      )}

      <AlbumForm
        open={showCreate}
        onOpenChange={setShowCreate}
        householdId={householdId}
        onSaved={onAlbumsChanged}
      />
    </div>
  )
}
