'use client'

import { useState, useEffect, useCallback, useRef } from 'react'
import { Loader2, Check, Cloud, ImageIcon, FolderOpen, Info } from 'lucide-react'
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

interface PickerMediaItem {
  id: string
  type: string
  createTime: string
  mediaFile: {
    baseUrl: string
    mimeType: string
    filename: string
  }
}

/** Says how an import ended. Photos that were skipped are never a plain success. */
function announceImport(imported: number, chosen: number) {
  if (imported === 0) {
    toast.error('No photos were imported')
  } else if (imported < chosen) {
    toast.warning(`Imported ${imported} of ${chosen} photos`)
  } else {
    toast.success(`Imported ${imported} photo${imported !== 1 ? 's' : ''}`)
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
    <Tabs defaultValue="photos" className="w-full">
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
        announceImport(result.imported, selected.size)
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
                <PickerImage
                  src={`/api/import/google-docs/thumbnail?url=${encodeURIComponent(file.thumbnailLink)}`}
                  alt={file.name}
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
// Google Photos Picker (popup-based flow using Picker API)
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
  const [phase, setPhase] = useState<'idle' | 'picking' | 'selected'>('idle')
  const [mediaItems, setMediaItems] = useState<PickerMediaItem[]>([])
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [selected, setSelected] = useState<Set<string>>(new Set())
  const [importing, setImporting] = useState(false)
  const pollRef = useRef<ReturnType<typeof setInterval> | null>(null)
  const popupClosedAt = useRef<number | null>(null)

  // Cleanup polling on unmount
  useEffect(() => {
    return () => {
      if (pollRef.current) clearInterval(pollRef.current)
    }
  }, [])

  async function openPicker() {
    setError(null)
    setLoading(true)
    setMediaItems([])
    setSelected(new Set())
    popupClosedAt.current = null

    try {
      // 1. Create a picker session
      const res = await fetch(`/api/photos/google-photos/list?householdId=${householdId}&mode=create-session`)
      if (!res.ok) throw new Error('Failed to create picker session')
      const { sessionId, pickerUri } = await res.json()

      // 2. Open Google's picker UI in a popup
      const popup = window.open(pickerUri, 'google-photos-picker', 'width=900,height=700')
      setPhase('picking')
      setLoading(false)

      // 3. Poll session every 5s (Google's recommended interval) until mediaItemsSet = true
      pollRef.current = setInterval(async () => {
        try {
          const pollRes = await fetch(
            `/api/photos/google-photos/list?householdId=${householdId}&mode=poll&sessionId=${sessionId}`
          )
          if (!pollRes.ok) return
          const pollData = await pollRes.json()

          if (pollData.mediaItemsSet) {
            // Stop polling
            if (pollRef.current) clearInterval(pollRef.current)
            pollRef.current = null

            // Close popup if still open
            if (popup && !popup.closed) popup.close()

            // 4. Fetch selected media items
            setLoading(true)
            setPhase('selected')
            try {
              const itemsRes = await fetch(
                `/api/photos/google-photos/list?householdId=${householdId}&mode=items&sessionId=${sessionId}`
              )
              if (!itemsRes.ok) {
                toast.error('Failed to retrieve selected photos from Google')
                setPhase('idle')
                setLoading(false)
                return
              }
              const itemsData = await itemsRes.json()
              const items: PickerMediaItem[] = itemsData.mediaItems ?? []
              if (items.length === 0) {
                toast.info('No photos were returned by Google')
                setPhase('idle')
                setLoading(false)
                return
              }
              setMediaItems(items)
              setSelected(new Set(items.map((i) => i.id)))
              setLoading(false)
              toast.success(`${items.length} photo${items.length !== 1 ? 's' : ''} ready to import`)
            } catch (fetchErr) {
              console.error('Failed to fetch picker items:', fetchErr)
              toast.error('Failed to load selected photos')
              setPhase('idle')
              setLoading(false)
            }
            return
          }

          // If popup closed, keep polling for up to 15 more seconds
          if (popup?.closed && !pollData.mediaItemsSet) {
            if (!popupClosedAt.current) {
              popupClosedAt.current = Date.now()
            }
            if (Date.now() - popupClosedAt.current > 15000) {
              if (pollRef.current) clearInterval(pollRef.current)
              pollRef.current = null
              popupClosedAt.current = null
              toast.info('No photos selected')
              setPhase('idle')
            }
          }
        } catch (pollErr) {
          console.error('Poll error:', pollErr)
        }
      }, 5000)
    } catch (err) {
      console.error('Picker error:', err)
      setError('Failed to open Google Photos picker. Please try again.')
      setPhase('idle')
      setLoading(false)
    }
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
          baseUrl: m.mediaFile.baseUrl,
          filename: m.mediaFile.filename,
          mimeType: m.mediaFile.mimeType,
        }))
      const result = await importFromGooglePhotos(householdId, memberId, items)
      if (result.error) {
        toast.error(result.error)
      } else {
        announceImport(result.imported, items.length)
        setSelected(new Set())
        setMediaItems([])
        setPhase('idle')
        onImported()
      }
    } catch {
      toast.error('Failed to import photos')
    } finally {
      setImporting(false)
    }
  }

  // Idle state — show the pick button
  if (phase === 'idle') {
    return (
      <div className="space-y-3">
        {error && (
          <Card className="flex flex-col items-center py-6 px-6 text-center">
            <p className="text-sm text-destructive">{error}</p>
          </Card>
        )}
        <Card className="flex flex-col items-center justify-center py-12 px-6 text-center">
          <ImageIcon className="size-12 text-muted-foreground mb-4" />
          <h3 className="text-lg font-semibold mb-2">Pick from Google Photos</h3>
          <p className="text-sm text-muted-foreground mb-6 max-w-sm">
            Select photos using Google&apos;s photo picker. A popup will open where you can browse and choose photos.
          </p>
          <Button onClick={openPicker} disabled={loading} className="min-h-[48px] gap-2">
            {loading ? <Loader2 className="size-4 animate-spin" /> : <ImageIcon className="size-4" />}
            Pick Photos
          </Button>
        </Card>
      </div>
    )
  }

  // Picking state — waiting for user to finish in popup
  if (phase === 'picking') {
    return (
      <Card className="flex flex-col items-center justify-center py-12 px-6 text-center">
        <Loader2 className="size-8 animate-spin text-muted-foreground mb-4" />
        <h3 className="text-lg font-semibold mb-2">Waiting for selection...</h3>
        <p className="text-sm text-muted-foreground mb-4">
          Select your photos in the Google Photos popup, then close it to continue.
        </p>
        <Button
          variant="outline"
          onClick={() => {
            if (pollRef.current) clearInterval(pollRef.current)
            pollRef.current = null
            setPhase('idle')
          }}
          className="min-h-[44px]"
        >
          Cancel
        </Button>
      </Card>
    )
  }

  // Selected state — show thumbnails and import button
  return (
    <div className="space-y-3">
      {loading ? (
        <div className="flex items-center justify-center py-12">
          <Loader2 className="size-6 animate-spin text-muted-foreground" />
        </div>
      ) : mediaItems.length === 0 ? (
        <Card className="flex flex-col items-center py-12 px-6 text-center">
          <p className="text-sm text-muted-foreground">No photos were selected.</p>
          <Button variant="outline" onClick={() => setPhase('idle')} className="mt-4 min-h-[44px]">
            Try Again
          </Button>
        </Card>
      ) : (
        <>
          <div className="flex items-center justify-between p-2 rounded-lg border bg-muted/50">
            <span className="text-sm font-medium">{selected.size} of {mediaItems.length} selected</span>
            <div className="flex gap-2">
              <Button
                variant="outline"
                onClick={openPicker}
                className="min-h-[44px]"
              >
                Pick More
              </Button>
              <Button
                onClick={handleImport}
                disabled={importing || selected.size === 0}
                className="min-h-[44px] gap-1.5"
              >
                {importing ? <Loader2 className="size-4 animate-spin" /> : <Cloud className="size-4" />}
                Import {selected.size} Photo{selected.size !== 1 ? 's' : ''}
              </Button>
            </div>
          </div>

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
                  <PickerImage
                    src={`/api/import/google-docs/thumbnail?url=${encodeURIComponent(item.mediaFile.baseUrl + '=w200-h200-c')}`}
                    alt={item.mediaFile.filename}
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

// ---------------------------------------------------------------------------
// Thumbnail with loading spinner for cloud picker
// ---------------------------------------------------------------------------
function PickerImage({ src, alt }: { src: string; alt: string }) {
  const [loaded, setLoaded] = useState(false)
  const [error, setError] = useState(false)

  useEffect(() => {
    setLoaded(false)
    setError(false)
  }, [src])

  return (
    <div className="relative size-full">
      {!loaded && !error && (
        <div className="absolute inset-0 flex items-center justify-center bg-muted z-10">
          <Loader2 className="size-5 animate-spin text-muted-foreground" />
        </div>
      )}
      {error && (
        <div className="absolute inset-0 flex items-center justify-center bg-muted z-10">
          <ImageIcon className="size-5 text-muted-foreground/50" />
        </div>
      )}
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img
        src={src}
        alt={alt}
        className={`size-full object-cover transition-opacity duration-300 ${loaded ? 'opacity-100' : 'opacity-0'}`}
        loading="lazy"
        onLoad={() => setLoaded(true)}
        onError={() => { setError(true); setLoaded(true) }}
      />
    </div>
  )
}
