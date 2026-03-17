'use client'

import { useState, useRef } from 'react'
import { Upload, Loader2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { compressToWebP, generateThumbnail } from '@/lib/image-compress'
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
  const inputRef = useRef<HTMLInputElement>(null)

  async function handleFileChange(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0]
    if (!file) return

    // Show preview
    const previewUrl = URL.createObjectURL(file)
    setPreview(previewUrl)
    setIsUploading(true)

    try {
      // Compress image and generate thumbnail
      const [compressed, thumb] = await Promise.all([
        compressToWebP(file),
        generateThumbnail(file),
      ])

      const formData = new FormData()
      formData.append('file', compressed)
      formData.append('thumbnail', thumb)
      formData.append('householdId', householdId)
      formData.append('memberId', memberId)
      if (albumId) formData.append('albumId', albumId)

      const result = await uploadPhoto(formData)

      if (result.error) {
        toast.error(result.error)
      } else {
        toast.success('Photo uploaded')
        onUploaded?.()
      }
    } catch {
      toast.error('Failed to upload photo')
    } finally {
      setIsUploading(false)
      setPreview(null)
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
        accept="image/*"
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
        {isUploading ? 'Uploading...' : 'Upload Photo'}
      </Button>

      {preview && (
        <div className="size-12 rounded-lg overflow-hidden border">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={preview} alt="Preview" className="size-full object-cover" />
        </div>
      )}
    </div>
  )
}
