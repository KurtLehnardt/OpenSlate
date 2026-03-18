'use client'

import { useState, useRef } from 'react'
import { Upload, Loader2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { compressToWebP, generateThumbnail } from '@/lib/image-compress'
import { isVideoFile, isAllowedVideoType, validateVideoSize, extractVideoThumbnail, getVideoDuration } from '@/lib/video-utils'
import { uploadPhoto } from '@/app/(dashboard)/photos/actions'
import { toast } from 'sonner'

interface PhotoUploadProps {
  householdId: string
  memberId: string
  albumId?: string | null
  onUploaded?: () => void
}

export function PhotoUpload({ householdId, memberId, albumId, onUploaded }: PhotoUploadProps) {
  const [isUploading, setIsUploading] = useState(false)
  const [preview, setPreview] = useState<string | null>(null)
  const [previewIsVideo, setPreviewIsVideo] = useState(false)
  const inputRef = useRef<HTMLInputElement>(null)

  async function handleFileChange(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0]
    if (!file) return

    const isVideo = isVideoFile(file)

    // Validate video type and size
    if (isVideo) {
      if (!isAllowedVideoType(file.type)) {
        toast.error('Invalid video type. Allowed: MP4, WebM, QuickTime.')
        return
      }
      const sizeCheck = validateVideoSize(file)
      if (!sizeCheck.valid) {
        toast.error(sizeCheck.error)
        return
      }
    }

    // Show preview
    const previewUrl = URL.createObjectURL(file)
    setPreview(previewUrl)
    setPreviewIsVideo(isVideo)
    setIsUploading(true)

    try {
      let fileToUpload: Blob
      let thumb: Blob
      let duration: number | null = null

      if (isVideo) {
        // For videos: upload original, extract thumbnail client-side, get duration
        fileToUpload = file
        const [thumbnail, dur] = await Promise.all([
          extractVideoThumbnail(file),
          getVideoDuration(file),
        ])
        thumb = thumbnail
        duration = dur
      } else {
        // For images: compress and generate thumbnail
        const [compressed, thumbnail] = await Promise.all([
          compressToWebP(file),
          generateThumbnail(file),
        ])
        fileToUpload = compressed
        thumb = thumbnail
      }

      const formData = new FormData()
      formData.append('file', fileToUpload)
      formData.append('thumbnail', thumb)
      formData.append('householdId', householdId)
      formData.append('memberId', memberId)
      if (albumId) formData.append('albumId', albumId)

      if (isVideo) {
        formData.append('mediaType', 'video')
        if (duration !== null) formData.append('duration', String(duration))
      }

      const result = await uploadPhoto(formData)

      if (result.error) {
        toast.error(result.error)
      } else {
        toast.success(isVideo ? 'Video uploaded' : 'Photo uploaded')
        onUploaded?.()
      }
    } catch {
      toast.error(isVideo ? 'Failed to upload video' : 'Failed to upload photo')
    } finally {
      setIsUploading(false)
      setPreview(null)
      setPreviewIsVideo(false)
      URL.revokeObjectURL(previewUrl)
      // Reset input so same file can be re-selected
      if (inputRef.current) inputRef.current.value = ''
    }
  }

  return (
    <div className="inline-flex items-center gap-2">
      <input
        ref={inputRef}
        type="file"
        accept="image/*,video/mp4,video/webm,video/quicktime"
        className="hidden"
        onChange={handleFileChange}
        disabled={isUploading}
      />
      <Button
        onClick={() => inputRef.current?.click()}
        disabled={isUploading}
        className="min-h-[48px] gap-2"
      >
        {isUploading ? (
          <Loader2 className="size-4 animate-spin" />
        ) : (
          <Upload className="size-4" />
        )}
        {isUploading ? 'Uploading...' : 'Upload'}
      </Button>

      {preview && (
        <div className="size-12 rounded-lg overflow-hidden border">
          {previewIsVideo ? (
            <video src={preview} className="size-full object-cover" muted />
          ) : (
            /* eslint-disable-next-line @next/next/no-img-element */
            <img src={preview} alt="Preview" className="size-full object-cover" />
          )}
        </div>
      )}
    </div>
  )
}
