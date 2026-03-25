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
  isPremium?: boolean
  onUploaded?: () => void
}

export function PhotoUpload({ householdId, memberId, albumId, isPremium = false, onUploaded }: PhotoUploadProps) {
  const [isUploading, setIsUploading] = useState(false)
  const [progress, setProgress] = useState<{ current: number; total: number } | null>(null)
  const [selectedCount, setSelectedCount] = useState(0)
  const inputRef = useRef<HTMLInputElement>(null)

  async function handleFileChange(e: React.ChangeEvent<HTMLInputElement>) {
    const files = e.target.files
    if (!files || files.length === 0) return

    const MAX_FILES = 30
    const fileList = Array.from(files).slice(0, MAX_FILES)
    if (files.length > MAX_FILES) {
      toast.error(`Maximum ${MAX_FILES} files at a time. Only the first ${MAX_FILES} will be uploaded.`)
    }
    setSelectedCount(fileList.length)
    setIsUploading(true)

    let successes = 0
    let failures = 0

    for (let i = 0; i < fileList.length; i++) {
      const file = fileList[i]
      setProgress({ current: i + 1, total: fileList.length })

      const isVideo = isVideoFile(file)

      // Validate video type and size
      if (isVideo) {
        if (!isAllowedVideoType(file.type)) {
          toast.error(`${file.name}: Invalid video type. Allowed: MP4, WebM, QuickTime.`)
          failures++
          continue
        }
        const sizeCheck = validateVideoSize(file)
        if (!sizeCheck.valid) {
          toast.error(`${file.name}: ${sizeCheck.error}`)
          failures++
          continue
        }
      }

      try {
        // Convert HEIC/HEIF to JPEG — browsers can't render HEIF natively
        const isHeif = file.type === 'image/heic' || file.type === 'image/heif' ||
          file.name.toLowerCase().endsWith('.heic') || file.name.toLowerCase().endsWith('.heif')
        let processableFile: File = file
        if (isHeif) {
          try {
            toast.info(`Converting ${file.name} to JPEG...`)
            const heic2any = (await import('heic2any')).default
            const converted = await heic2any({
              blob: file,
              toType: 'image/jpeg',
              quality: 0.85,
            })
            const jpegBlob = Array.isArray(converted) ? converted[0] : converted
            processableFile = new File(
              [jpegBlob],
              file.name.replace(/\.heic$/i, '.jpg').replace(/\.heif$/i, '.jpg'),
              { type: 'image/jpeg' }
            )
          } catch (convErr) {
            toast.error(`${file.name}: Failed to convert HEIC to JPEG. Try uploading a JPEG instead.`)
            failures++
            continue
          }
        }

        let fileToUpload: Blob
        let thumb: Blob
        let duration: number | null = null

        if (isVideo) {
          fileToUpload = file
          const [thumbnail, dur] = await Promise.all([
            extractVideoThumbnail(file),
            getVideoDuration(file),
          ])
          thumb = thumbnail
          duration = dur
        } else {
          const [compressed, thumbnail] = await Promise.all([
            compressToWebP(processableFile),
            generateThumbnail(processableFile),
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
          toast.error(`${file.name}: ${result.error}`)
          failures++
        } else {
          successes++
        }
      } catch {
        toast.error(`Failed to upload ${file.name}`)
        failures++
      }
    }

    // Summary toast
    if (failures === 0) {
      toast.success(`Uploaded ${successes} photo${successes !== 1 ? 's' : ''}`)
    } else if (successes === 0) {
      toast.error(`All ${failures} upload${failures !== 1 ? 's' : ''} failed`)
    } else {
      toast.warning(`Uploaded ${successes}, failed ${failures}`)
    }

    if (successes > 0) {
      onUploaded?.()
    }

    setIsUploading(false)
    setProgress(null)
    setSelectedCount(0)
    if (inputRef.current) inputRef.current.value = ''
  }

  const buttonLabel = isUploading && progress
    ? `Uploading ${progress.current} of ${progress.total}...`
    : selectedCount > 0
      ? `${selectedCount} files selected`
      : 'Upload'

  if (!isPremium) {
    return (
      <div className="inline-flex items-center gap-2">
        <Button
          variant="outline"
          disabled
          className="min-h-[48px] gap-2 opacity-60"
          title="Photo uploads require a premium subscription"
        >
          <Upload className="size-4" />
          Upload (Premium)
        </Button>
      </div>
    )
  }

  return (
    <div className="inline-flex items-center gap-2">
      <input
        ref={inputRef}
        type="file"
        accept="image/*,video/mp4,video/webm,video/quicktime"
        multiple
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
        {buttonLabel}
      </Button>
    </div>
  )
}
