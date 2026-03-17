/**
 * Client-side image compression utilities.
 * Uses the Canvas API to compress images to WebP format.
 */

function loadImage(file: File): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image()
    const url = URL.createObjectURL(file)
    img.onload = () => {
      URL.revokeObjectURL(url)
      resolve(img)
    }
    img.onerror = () => {
      URL.revokeObjectURL(url)
      reject(new Error('Failed to load image'))
    }
    img.src = url
  })
}

function canvasToBlob(canvas: HTMLCanvasElement, quality: number): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) => {
        if (blob) resolve(blob)
        else reject(new Error('Failed to convert canvas to blob'))
      },
      'image/webp',
      quality
    )
  })
}

/**
 * Compress an image file to WebP format, targeting a maximum file size.
 * Iteratively reduces quality, then dimensions if needed.
 *
 * @param file - Source image file
 * @param maxBytes - Maximum output size in bytes (default 2 MB)
 */
export async function compressToWebP(
  file: File,
  maxBytes: number = 2 * 1024 * 1024
): Promise<Blob> {
  const img = await loadImage(file)

  let width = img.naturalWidth
  let height = img.naturalHeight

  const canvas = document.createElement('canvas')
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('Canvas 2D context not available')

  // Try decreasing quality levels first
  const qualities = [0.85, 0.7, 0.5, 0.3]

  for (const quality of qualities) {
    canvas.width = width
    canvas.height = height
    ctx.drawImage(img, 0, 0, width, height)

    const blob = await canvasToBlob(canvas, quality)
    if (blob.size <= maxBytes) return blob
  }

  // Still too large — keep halving dimensions until under limit (max 5 iterations)
  for (let i = 0; i < 5; i++) {
    width = Math.round(width / 2)
    height = Math.round(height / 2)
    canvas.width = width
    canvas.height = height
    ctx.drawImage(img, 0, 0, width, height)

    const blob = await canvasToBlob(canvas, 0.3)
    if (blob.size <= maxBytes) return blob
  }

  throw new Error('Image could not be compressed under the size limit')
}

/**
 * Generate a thumbnail from an image file.
 * Resizes to fit within maxDim while maintaining aspect ratio.
 *
 * @param file - Source image file
 * @param maxDim - Maximum width or height in pixels (default 400)
 */
export async function generateThumbnail(
  file: File,
  maxDim: number = 400
): Promise<Blob> {
  const img = await loadImage(file)

  let width = img.naturalWidth
  let height = img.naturalHeight

  // Scale down to fit within maxDim
  if (width > maxDim || height > maxDim) {
    const ratio = Math.min(maxDim / width, maxDim / height)
    width = Math.round(width * ratio)
    height = Math.round(height * ratio)
  }

  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height

  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('Canvas 2D context not available')

  ctx.drawImage(img, 0, 0, width, height)

  return canvasToBlob(canvas, 0.7)
}
