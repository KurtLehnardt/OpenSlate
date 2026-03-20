'use client'

import { useState, useRef, useCallback } from 'react'
import { Upload, Loader2, FileText, ImageIcon, X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { uploadAndProcessImport } from '@/app/(dashboard)/import/actions'
import { toast } from 'sonner'
import { useRouter } from 'next/navigation'

const ACCEPTED_TYPES = [
  'application/pdf',
  'image/jpeg',
  'image/jpg',
  'image/png',
  'image/gif',
  'image/webp',
]

const ACCEPTED_EXTENSIONS = '.pdf,.jpg,.jpeg,.png,.gif,.webp'
const MAX_SIZE = 10 * 1024 * 1024 // 10MB

interface UploadZoneProps {
  householdId: string
  disabled?: boolean
}

export function UploadZone({ householdId, disabled }: UploadZoneProps) {
  const router = useRouter()
  const [isDragging, setIsDragging] = useState(false)
  const [selectedFile, setSelectedFile] = useState<File | null>(null)
  const [isUploading, setIsUploading] = useState(false)
  const inputRef = useRef<HTMLInputElement>(null)

  function validateFile(file: File): string | null {
    if (!ACCEPTED_TYPES.includes(file.type) && !file.name.match(/\.(pdf|jpg|jpeg|png|gif|webp)$/i)) {
      return 'Invalid file type. Accepted: PDF, JPG, PNG, GIF, WebP'
    }
    if (file.size > MAX_SIZE) {
      return 'File too large. Maximum size is 10MB.'
    }
    return null
  }

  function handleFileSelect(file: File) {
    const error = validateFile(file)
    if (error) {
      toast.error(error)
      return
    }
    setSelectedFile(file)
  }

  function handleInputChange(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0]
    if (file) handleFileSelect(file)
    if (inputRef.current) inputRef.current.value = ''
  }

  const handleDragOver = useCallback((e: React.DragEvent) => {
    e.preventDefault()
    setIsDragging(true)
  }, [])

  const handleDragLeave = useCallback((e: React.DragEvent) => {
    e.preventDefault()
    setIsDragging(false)
  }, [])

  const handleDrop = useCallback((e: React.DragEvent) => {
    e.preventDefault()
    setIsDragging(false)
    const file = e.dataTransfer.files[0]
    if (file) handleFileSelect(file)
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  async function handleUpload() {
    if (!selectedFile) return

    setIsUploading(true)
    try {
      const formData = new FormData()
      formData.append('file', selectedFile)
      formData.append('householdId', householdId)

      const result = await uploadAndProcessImport(formData)

      if (result.error) {
        toast.error(result.error)
      } else if (result.importId) {
        toast.success('Import processed successfully')
        router.push(`/import/${result.importId}`)
      }
    } catch {
      toast.error('Failed to upload file')
    } finally {
      setIsUploading(false)
      setSelectedFile(null)
    }
  }

  const isImage = selectedFile?.type.startsWith('image/')
  const isPdf = selectedFile?.type === 'application/pdf'

  return (
    <div className="space-y-3">
      <div
        role="button"
        tabIndex={0}
        onClick={() => !disabled && !isUploading && inputRef.current?.click()}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault()
            if (!disabled && !isUploading) inputRef.current?.click()
          }
        }}
        onDragOver={handleDragOver}
        onDragLeave={handleDragLeave}
        onDrop={handleDrop}
        className={`flex flex-col items-center justify-center gap-3 rounded-xl border-2 border-dashed p-8 text-center transition-colors cursor-pointer ${
          disabled
            ? 'opacity-50 cursor-not-allowed border-muted'
            : isDragging
              ? 'border-primary bg-primary/5'
              : 'border-muted-foreground/25 hover:border-primary/50 hover:bg-muted/50'
        }`}
      >
        <Upload className="size-8 text-muted-foreground" />
        <div>
          <p className="text-sm font-medium">
            {disabled ? 'Daily limit reached' : 'Drop a file here or click to browse'}
          </p>
          <p className="text-xs text-muted-foreground mt-1">
            PDF, JPG, PNG, GIF, or WebP up to 10MB
          </p>
        </div>
      </div>

      <input
        ref={inputRef}
        type="file"
        accept={ACCEPTED_EXTENSIONS}
        className="hidden"
        onChange={handleInputChange}
        disabled={disabled || isUploading}
      />

      {selectedFile && (
        <div className="flex items-center gap-3 rounded-xl border p-3 bg-muted/30">
          {isImage ? (
            <ImageIcon className="size-5 text-muted-foreground shrink-0" />
          ) : isPdf ? (
            <FileText className="size-5 text-muted-foreground shrink-0" />
          ) : (
            <FileText className="size-5 text-muted-foreground shrink-0" />
          )}
          <div className="flex-1 min-w-0">
            <p className="text-sm font-medium truncate">{selectedFile.name}</p>
            <p className="text-xs text-muted-foreground">
              {(selectedFile.size / 1024).toFixed(0)} KB
            </p>
          </div>
          {!isUploading && (
            <Button
              variant="ghost"
              size="icon"
              onClick={() => setSelectedFile(null)}
              className="min-h-[48px] min-w-[48px]"
            >
              <X className="size-4" />
            </Button>
          )}
        </div>
      )}

      {selectedFile && (
        <Button
          onClick={handleUpload}
          disabled={isUploading}
          className="w-full min-h-[48px] gap-2"
        >
          {isUploading ? (
            <>
              <Loader2 className="size-4 animate-spin" />
              Sidekick is reading...
            </>
          ) : (
            <>
              <Upload className="size-4" />
              Upload &amp; Process
            </>
          )}
        </Button>
      )}
    </div>
  )
}
