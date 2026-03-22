/**
 * Client-side video utilities for thumbnail extraction, duration, and size validation.
 */

const MAX_VIDEO_SIZE_BYTES = 50 * 1024 * 1024 // 50 MB

/**
 * Extract a thumbnail from a video file by seeking to 1 second and drawing to canvas.
 */
export async function extractVideoThumbnail(file: File): Promise<Blob> {
  return new Promise((resolve, reject) => {
    const video = document.createElement('video')
    video.preload = 'metadata'
    video.muted = true
    video.playsInline = true

    const url = URL.createObjectURL(file)
    video.src = url

    video.onloadedmetadata = () => {
      // Seek to 1s or 10% of duration, whichever is smaller
      video.currentTime = Math.min(1, video.duration * 0.1)
    }

    video.onseeked = () => {
      try {
        const canvas = document.createElement('canvas')
        // Cap thumbnail at 400px on longest side
        const maxDim = 400
        let width = video.videoWidth
        let height = video.videoHeight

        if (width > maxDim || height > maxDim) {
          const ratio = Math.min(maxDim / width, maxDim / height)
          width = Math.round(width * ratio)
          height = Math.round(height * ratio)
        }

        canvas.width = width
        canvas.height = height

        const ctx = canvas.getContext('2d')
        if (!ctx) {
          URL.revokeObjectURL(url)
          reject(new Error('Canvas 2D context not available'))
          return
        }

        ctx.drawImage(video, 0, 0, width, height)

        canvas.toBlob(
          (blob) => {
            URL.revokeObjectURL(url)
            if (blob) resolve(blob)
            else reject(new Error('Failed to create thumbnail blob'))
          },
          'image/webp',
          0.7
        )
      } catch (err) {
        URL.revokeObjectURL(url)
        reject(err)
      }
    }

    video.onerror = () => {
      URL.revokeObjectURL(url)
      reject(new Error('Failed to load video for thumbnail extraction'))
    }
  })
}

/**
 * Get the duration of a video file in seconds.
 */
export async function getVideoDuration(file: File): Promise<number> {
  return new Promise((resolve, reject) => {
    const video = document.createElement('video')
    video.preload = 'metadata'
    const url = URL.createObjectURL(file)
    video.src = url

    video.onloadedmetadata = () => {
      URL.revokeObjectURL(url)
      resolve(Math.round(video.duration))
    }

    video.onerror = () => {
      URL.revokeObjectURL(url)
      reject(new Error('Failed to load video metadata'))
    }
  })
}

/**
 * Validate video file size.
 */
export function validateVideoSize(file: File): { valid: boolean; error?: string } {
  if (file.size > MAX_VIDEO_SIZE_BYTES) {
    return {
      valid: false,
      error: `Video too large (${(file.size / (1024 * 1024)).toFixed(1)}MB). Maximum is 50MB.`,
    }
  }
  return { valid: true }
}

/**
 * Check if a file is a video based on MIME type.
 */
export function isVideoFile(file: File): boolean {
  return file.type.startsWith('video/')
}

/**
 * Allowed video MIME types.
 */
export const ALLOWED_VIDEO_TYPES = ['video/mp4', 'video/webm', 'video/quicktime']

/**
 * Check if a video MIME type is allowed.
 */
export function isAllowedVideoType(mimeType: string): boolean {
  return ALLOWED_VIDEO_TYPES.includes(mimeType)
}
