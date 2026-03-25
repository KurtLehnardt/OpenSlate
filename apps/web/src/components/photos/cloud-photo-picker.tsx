'use client'

import { useState, useEffect, useCallback } from 'react'
import { Loader2, Check, Cloud, ImageIcon, FolderOpen, ChevronLeft, Info } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { Tabs, TabsList, TabsTrigger, TabsContent } from '@/components/ui/tabs'
import { toast } from 'sonner'
import { importFromGoogleDrive, importFromGooglePhotos } from '@/app/(dashboard)/photos/actions'

interface DriveFile {
  id: string
  name: string
  thumbnailLink?: string
  modifiedTime: string
  mimeType?: string
}

interface GooglePhotosAlbum {
  id: string
  title: string
  mediaItemsCount: string
  coverPhotoBaseUrl?: string
}

interface GooglePhotosMediaItem {
  id: string
  baseUrl: string
  filename: string
  mimeType: string
  mediaMetadata?: {
    width: string
    height: string
    creationTime: string
  }
}

interface CloudPhotoPickerProps {
  householdId: string
  memberId: string
  driveConnected: boolean
  photosConnected: boolean
  onImported: () => void
}

export function CloudPhotoPicker({
  householdId,
  memberId,
  driveConnected,
  photosConnected,
  onImported,
}: CloudPhotoPickerProps) {
  return (
    <Tabs defaultValue="drive" className="w-full">
      <TabsList className="w-full">
        <TabsTrigger value="drive" className="flex-1 gap-1.5">
          <FolderOpen className="size-4" />
          Google Drive
        </TabsTrigger>
        <TabsTrigger value="photos" className="flex-1 gap-1.5">
          <ImageIcon className="size-4" />
          Google Photos
        </TabsTrigger>
      </TabsList>

      <TabsContent value="drive" className="mt-4">
        {driveConnected ? (
          <div>
            <div className="flex justify-end mb-2">
              <a href={`/api/import/google-docs/disconnect?householdId=${householdId}`} className="text-xs text-muted-foreground hover:text-destructive transition-colors">
                Disconnect Google Drive
              </a>
            </div>
            <DriveImagePicker
              householdId={householdId}
              memberId={memberId}
              onImported={onImported}
            />
          </div>
        ) : (
          <ConnectPrompt
            service="Google Drive"
            connectUrl={`/api/import/google-docs/connect?householdId=${householdId}`}
          />
        )}
      </TabsContent>

      <TabsContent value="photos" className="mt-4">
        {photosConnected ? (
          <div>
            <div className="flex justify-end mb-2">
              <a href={`/api/photos/google-photos/disconnect?householdId=${householdId}`} className="text-xs text-muted-foreground hover:text-destructive transition-colors">
                Disconnect & Reconnect Google Photos
              </a>
            </div>
            <GooglePhotosPickerView
              householdId={householdId}
              memberId={memberId}
              onImported={onImported}
            />
          </div>
        ) : (
          <ConnectPrompt
            service="Google Photos"
            connectUrl={`/api/photos/google-photos/connect?householdId=${householdId}`}
          />
        )}
      </TabsContent>
    </Tabs>
  )
}

// ---------------------------------------------------------------------------
// Connect prompt for disconnected state
// ---------------------------------------------------------------------------

function ConnectPrompt({ service, connectUrl }: { service: string; connectUrl: string }) {
  return (
    <Card className="flex flex-col items-center justify-center py-12 px-6 text-center">
      <Cloud className="size-12 text-muted-foreground mb-4" />
      <h3 className="text-lg font-semibold mb-2">Connect {service}</h3>
      <p className="text-sm text-muted-foreground mb-6 max-w-sm">
        Connect your {service} account to import photos directly into your screensaver library.
      </p>
      <a href={connectUrl}>
        <Button className="min-h-[48px] gap-2">
          <Cloud className="size-4" />
          Connect {service}
        </Button>
      </a>
    </Card>
  )
}

// ---------------------------------------------------------------------------
// Google Drive image picker
// ---------------------------------------------------------------------------

function DriveImagePicker({
  householdId,
  memberId,
  onImported,
}: {
  householdId: string
  memberId: string
  onImported: () => void
}) {
  const [files, setFiles] = useState<DriveFile[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [selected, setSelected] = useState<Set<string>>(new Set())
  const [importing, setImporting] = useState(false)
  const [nextPageToken, setNextPageToken] = useState<string | undefined>()

  const fetchImages = useCallback(async (pageToken?: string) => {
    setLoading(true)
    setError(null)
    try {
      const params = new URLSearchParams({ mimeType: 'image' })
      if (pageToken) params.set('pageToken', pageToken)
      const res = await fetch(`/api/import/google-docs/images?${params}`)
      if (!res.ok) throw new Error('Failed to load images')
      const data = await res.json()
      if (pageToken) {
        setFiles((prev) => [...prev, ...data.files])
      } else {
        setFiles(data.files ?? [])
      }
      setNextPageToken(data.nextPageToken)
    } catch {
      setError('Failed to load images from Google Drive')
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    fetchImages()
  }, [fetchImages])

  function toggleSelect(id: string) {
    setSelected((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }

  async function handleImport() {
    if (selected.size === 0) return
    setImporting(true)
    try {
      const result = await importFromGoogleDrive(householdId, memberId, Array.from(selected))
      if (result.error) {
        toast.error(result.error)
      } else {
        toast.success(`Imported ${result.imported} photo${result.imported !== 1 ? 's' : ''}`)
        setSelected(new Set())
        onImported()
      }
    } catch {
      toast.error('Failed to import photos')
    } finally {
      setImporting(false)
    }
  }

  if (loading && files.length === 0) {
    return (
      <div className="flex items-center justify-center py-12">
        <Loader2 className="size-6 animate-spin text-muted-foreground" />
      </div>
    )
  }

  if (error) {
    return (
      <Card className="flex flex-col items-center py-12 px-6 text-center">
        <p className="text-sm text-destructive mb-4">{error}</p>
        <Button variant="outline" onClick={() => fetchImages()} className="min-h-[48px]">
          Retry
        </Button>
      </Card>
    )
  }

  if (files.length === 0) {
    return (
      <Card className="flex flex-col items-center py-12 px-6 text-center">
        <ImageIcon className="size-10 text-muted-foreground mb-3" />
        <p className="text-sm text-muted-foreground">No images found in your Google Drive.</p>
      </Card>
    )
  }

  return (
    <div className="space-y-3">
      {selected.size > 0 && (
        <div className="flex items-center justify-between p-2 rounded-lg border bg-muted/50">
          <span className="text-sm font-medium">
            {selected.size} selected
          </span>
          <Button
            onClick={handleImport}
            disabled={importing}
            className="min-h-[44px] gap-1.5"
          >
            {importing ? <Loader2 className="size-4 animate-spin" /> : <Cloud className="size-4" />}
            Import Selected
          </Button>
        </div>
      )}

      <div className="grid grid-cols-3 sm:grid-cols-4 gap-1.5 max-h-[50vh] overflow-y-auto">
        {files.map((file) => {
          const isSelected = selected.has(file.id)
          return (
            <button
              key={file.id}
              type="button"
              onClick={() => toggleSelect(file.id)}
              className={`relative aspect-square rounded-lg overflow-hidden bg-muted min-h-[48px] transition-all ${
                isSelected ? 'ring-2 ring-primary ring-offset-2' : ''
              }`}
            >
              {file.thumbnailLink ? (
                /* eslint-disable-next-line @next/next/no-img-element */
                <img
                  src={`/api/import/google-docs/thumbnail?url=${encodeURIComponent(file.thumbnailLink)}`}
                  alt={file.name}
                  className="size-full object-cover"
                  loading="lazy"
                />
              ) : (
                <div className="size-full flex items-center justify-center">
                  <ImageIcon className="size-8 text-muted-foreground" />
                </div>
              )}
              <div
                className={`absolute top-1 right-1 size-6 rounded-md border-2 flex items-center justify-center ${
                  isSelected
                    ? 'bg-primary border-primary text-primary-foreground'
                    : 'bg-black/30 border-white/70'
                }`}
              >
                {isSelected && <Check className="size-4" />}
              </div>
              <div className="absolute bottom-0 inset-x-0 bg-black/50 px-1.5 py-0.5 truncate">
                <span className="text-[10px] text-white">{file.name}</span>
              </div>
            </button>
          )
        })}
      </div>

      {nextPageToken && (
        <div className="flex justify-center pt-2">
          <Button
            variant="outline"
            onClick={() => fetchImages(nextPageToken)}
            disabled={loading}
            className="min-h-[44px]"
          >
            {loading ? <Loader2 className="size-4 animate-spin mr-2" /> : null}
            Load More
          </Button>
        </div>
      )}
    </div>
  )
}

// ---------------------------------------------------------------------------
// Google Photos picker (album browser + photo grid)
// ---------------------------------------------------------------------------

function GooglePhotosPickerView({
  householdId,
  memberId,
  onImported,
}: {
  householdId: string
  memberId: string
  onImported: () => void
}) {
  const [view, setView] = useState<'albums' | 'album-detail' | 'recent'>('albums')
  const [albums, setAlbums] = useState<GooglePhotosAlbum[]>([])
  const [selectedAlbum, setSelectedAlbum] = useState<GooglePhotosAlbum | null>(null)
  const [mediaItems, setMediaItems] = useState<GooglePhotosMediaItem[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [selected, setSelected] = useState<Set<string>>(new Set())
  const [importing, setImporting] = useState(false)
  const [nextPageToken, setNextPageToken] = useState<string | undefined>()

  // Load albums on mount
  useEffect(() => {
    async function loadAlbums() {
      setLoading(true)
      setError(null)
      try {
        const res = await fetch(`/api/photos/google-photos/list?householdId=${householdId}&mode=albums`)
        if (!res.ok) throw new Error('Failed to load albums')
        const data = await res.json()
        setAlbums(data.albums ?? [])
      } catch {
        setError('Failed to load Google Photos albums. You may need to reconnect.')
      } finally {
        setLoading(false)
      }
    }
    loadAlbums()
  }, [householdId])

  const loadAlbumPhotos = useCallback(async (albumId: string, pageToken?: string) => {
    setLoading(true)
    setError(null)
    try {
      const params = new URLSearchParams({ householdId, albumId })
      if (pageToken) params.set('pageToken', pageToken)
      const res = await fetch(`/api/photos/google-photos/list?${params}`)
      if (!res.ok) throw new Error('Failed to load photos')
      const data = await res.json()
      if (pageToken) {
        setMediaItems((prev) => [...prev, ...(data.mediaItems ?? [])])
      } else {
        setMediaItems(data.mediaItems ?? [])
      }
      setNextPageToken(data.nextPageToken)
    } catch {
      setError('Failed to load photos from album')
    } finally {
      setLoading(false)
    }
  }, [])

  const loadRecentPhotos = useCallback(async (pageToken?: string) => {
    setLoading(true)
    setError(null)
    try {
      const params = new URLSearchParams({ householdId, recent: 'true' })
      if (pageToken) params.set('pageToken', pageToken)
      const res = await fetch(`/api/photos/google-photos/list?${params}`)
      if (!res.ok) throw new Error('Failed to load photos')
      const data = await res.json()
      if (pageToken) {
        setMediaItems((prev) => [...prev, ...(data.mediaItems ?? [])])
      } else {
        setMediaItems(data.mediaItems ?? [])
      }
      setNextPageToken(data.nextPageToken)
    } catch {
      setError('Failed to load recent photos')
    } finally {
      setLoading(false)
    }
  }, [])

  function openAlbum(album: GooglePhotosAlbum) {
    setSelectedAlbum(album)
    setView('album-detail')
    setSelected(new Set())
    setMediaItems([])
    setNextPageToken(undefined)
    loadAlbumPhotos(album.id)
  }

  function openRecent() {
    setView('recent')
    setSelected(new Set())
    setMediaItems([])
    setNextPageToken(undefined)
    loadRecentPhotos()
  }

  function backToAlbums() {
    setView('albums')
    setSelectedAlbum(null)
    setMediaItems([])
    setSelected(new Set())
    setNextPageToken(undefined)
  }

  function toggleSelect(id: string) {
    setSelected((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }

  async function handleImport() {
    if (selected.size === 0) return
    setImporting(true)
    try {
      const items = mediaItems
        .filter((m) => selected.has(m.id))
        .map((m) => ({
          id: m.id,
          baseUrl: m.baseUrl,
          filename: m.filename,
          mimeType: m.mimeType,
        }))
      const result = await importFromGooglePhotos(householdId, memberId, items)
      if (result.error) {
        toast.error(result.error)
      } else {
        toast.success(`Imported ${result.imported} photo${result.imported !== 1 ? 's' : ''}`)
        setSelected(new Set())
        onImported()
      }
    } catch {
      toast.error('Failed to import photos')
    } finally {
      setImporting(false)
    }
  }

  // Album list view
  if (view === 'albums') {
    if (loading) {
      return (
        <div className="flex items-center justify-center py-12">
          <Loader2 className="size-6 animate-spin text-muted-foreground" />
        </div>
      )
    }

    if (error) {
      return (
        <Card className="flex flex-col items-center py-12 px-6 text-center">
          <p className="text-sm text-destructive mb-4">{error}</p>
        </Card>
      )
    }

    return (
      <div className="space-y-3">
        {/* Recent photos shortcut */}
        <button
          type="button"
          onClick={openRecent}
          className="w-full flex items-center gap-3 p-3 rounded-lg border hover:bg-muted/50 transition-colors min-h-[48px]"
        >
          <div className="size-12 rounded-md bg-muted flex items-center justify-center shrink-0">
            <ImageIcon className="size-6 text-muted-foreground" />
          </div>
          <div className="text-left">
            <p className="text-sm font-medium">All Photos</p>
            <p className="text-xs text-muted-foreground">Browse recent photos</p>
          </div>
        </button>

        {albums.length === 0 ? (
          <p className="text-sm text-muted-foreground text-center py-4">
            No albums found. Try &quot;All Photos&quot; above.
          </p>
        ) : (
          <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
            {albums.map((album) => (
              <button
                key={album.id}
                type="button"
                onClick={() => openAlbum(album)}
                className="relative aspect-square rounded-lg overflow-hidden bg-muted min-h-[48px] hover:ring-2 hover:ring-primary/50 transition-all"
              >
                {album.coverPhotoBaseUrl ? (
                  /* eslint-disable-next-line @next/next/no-img-element */
                  <img
                    src={`${album.coverPhotoBaseUrl}=w300-h300-c`}
                    alt={album.title}
                    className="size-full object-cover"
                    loading="lazy"
                  />
                ) : (
                  <div className="size-full flex items-center justify-center">
                    <FolderOpen className="size-8 text-muted-foreground" />
                  </div>
                )}
                <div className="absolute bottom-0 inset-x-0 bg-black/60 px-2 py-1.5">
                  <p className="text-xs text-white font-medium truncate">{album.title}</p>
                  <p className="text-[10px] text-white/70">{album.mediaItemsCount} items</p>
                </div>
              </button>
            ))}
          </div>
        )}
      </div>
    )
  }

  // Photo grid view (album detail or recent)
  return (
    <div className="space-y-3">
      <div className="flex items-center gap-2">
        <Button variant="outline" size="sm" onClick={backToAlbums} className="min-h-[44px] gap-1">
          <ChevronLeft className="size-4" />
          Back
        </Button>
        <span className="text-sm font-medium truncate">
          {view === 'album-detail' ? selectedAlbum?.title : 'All Photos'}
        </span>
      </div>

      {selected.size > 0 && (
        <div className="flex items-center justify-between p-2 rounded-lg border bg-muted/50">
          <span className="text-sm font-medium">{selected.size} selected</span>
          <Button
            onClick={handleImport}
            disabled={importing}
            className="min-h-[44px] gap-1.5"
          >
            {importing ? <Loader2 className="size-4 animate-spin" /> : <Cloud className="size-4" />}
            Import Selected
          </Button>
        </div>
      )}

      {loading && mediaItems.length === 0 ? (
        <div className="flex items-center justify-center py-12">
          <Loader2 className="size-6 animate-spin text-muted-foreground" />
        </div>
      ) : error ? (
        <Card className="flex flex-col items-center py-12 px-6 text-center">
          <p className="text-sm text-destructive">{error}</p>
        </Card>
      ) : mediaItems.length === 0 ? (
        <Card className="flex flex-col items-center py-12 px-6 text-center">
          <p className="text-sm text-muted-foreground">No photos found.</p>
        </Card>
      ) : (
        <>
          <div className="grid grid-cols-3 sm:grid-cols-4 gap-1.5 max-h-[50vh] overflow-y-auto">
            {mediaItems.map((item) => {
              const isSelected = selected.has(item.id)
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => toggleSelect(item.id)}
                  className={`relative aspect-square rounded-lg overflow-hidden bg-muted min-h-[48px] transition-all ${
                    isSelected ? 'ring-2 ring-primary ring-offset-2' : ''
                  }`}
                >
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    src={`${item.baseUrl}=w200-h200-c`}
                    alt={item.filename}
                    className="size-full object-cover"
                    loading="lazy"
                  />
                  <div
                    className={`absolute top-1 right-1 size-6 rounded-md border-2 flex items-center justify-center ${
                      isSelected
                        ? 'bg-primary border-primary text-primary-foreground'
                        : 'bg-black/30 border-white/70'
                    }`}
                  >
                    {isSelected && <Check className="size-4" />}
                  </div>
                </button>
              )
            })}
          </div>

          {nextPageToken && (
            <div className="flex justify-center pt-2">
              <Button
                variant="outline"
                onClick={() => {
                  if (view === 'album-detail' && selectedAlbum) {
                    loadAlbumPhotos(selectedAlbum.id, nextPageToken)
                  } else {
                    loadRecentPhotos(nextPageToken)
                  }
                }}
                disabled={loading}
                className="min-h-[44px]"
              >
                {loading ? <Loader2 className="size-4 animate-spin mr-2" /> : null}
                Load More
              </Button>
            </div>
          )}
        </>
      )}
    </div>
  )
}

// ---------------------------------------------------------------------------
// Apple Photos hint
// ---------------------------------------------------------------------------

export function ApplePhotosHint() {
  return (
    <div className="flex items-start gap-2 p-3 rounded-lg bg-muted/50 text-xs text-muted-foreground">
      <Info className="size-4 shrink-0 mt-0.5" />
      <span>On iPhone or Mac, tap &quot;Upload&quot; to access your Photos library directly.</span>
    </div>
  )
}
