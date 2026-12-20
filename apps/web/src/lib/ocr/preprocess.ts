/**
 * Browser side photo preparation for OCR: decode, fix orientation, downscale,
 * grayscale and normalise contrast. Everything happens on the device; the
 * pixel math lives in image-math.ts (unit tested).
 */
import { JPEG_HEADER_BYTES, readJpegInfo } from './jpeg-info'
import { normalizeGrayscaleContrast, orientationToApply, planCanvas, MAX_OCR_SIDE } from './image-math'
import { OcrError } from './errors'

/** Phone photos are big; OCR runs locally so this is far above the 10 MB AI upload cap. */
export const MAX_PHOTO_BYTES = 40 * 1024 * 1024

export interface PreparedImage {
  blob: Blob
  width: number
  height: number
  /** Size of the decoded photo before scaling. */
  originalWidth: number
  originalHeight: number
}

function loadImage(file: Blob): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file)
    const img = new Image()
    img.onload = () => {
      URL.revokeObjectURL(url)
      resolve(img)
    }
    img.onerror = () => {
      URL.revokeObjectURL(url)
      reject(new OcrError('unreadable_image', 'The image could not be opened.'))
    }
    img.src = url
  })
}

function canvasToBlob(canvas: HTMLCanvasElement): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (blob) resolve(blob)
      else reject(new OcrError('unreadable_image', 'The image could not be prepared (out of memory?).'))
    }, 'image/png')
  })
}

export async function prepareImageForOcr(file: File, maxSide: number = MAX_OCR_SIDE): Promise<PreparedImage> {
  if (!file.type.startsWith('image/')) {
    throw new OcrError('unsupported', 'That file is not an image.')
  }
  if (file.size > MAX_PHOTO_BYTES) {
    throw new OcrError('unsupported', 'That photo is too large. Try a smaller one (under 40 MB).')
  }

  let stored: ReturnType<typeof readJpegInfo> = null
  try {
    stored = readJpegInfo(await file.slice(0, JPEG_HEADER_BYTES).arrayBuffer())
  } catch {
    stored = null
  }

  const img = await loadImage(file)
  const sourceWidth = img.naturalWidth
  const sourceHeight = img.naturalHeight
  if (!sourceWidth || !sourceHeight) {
    throw new OcrError('unreadable_image', 'The image has no pixels.')
  }

  const orientation = orientationToApply(
    stored?.orientation,
    stored ?? undefined,
    { width: sourceWidth, height: sourceHeight }
  )
  const plan = planCanvas(sourceWidth, sourceHeight, orientation, maxSide)

  const canvas = document.createElement('canvas')
  canvas.width = plan.canvasWidth
  canvas.height = plan.canvasHeight
  const ctx = canvas.getContext('2d', { willReadFrequently: true })
  if (!ctx) throw new OcrError('engine_failed', 'Canvas is not available in this browser.')

  ctx.fillStyle = '#ffffff'
  ctx.fillRect(0, 0, canvas.width, canvas.height)
  ctx.setTransform(...plan.matrix)
  ctx.drawImage(img, 0, 0, plan.drawWidth, plan.drawHeight)
  ctx.setTransform(1, 0, 0, 1, 0, 0)

  const pixels = ctx.getImageData(0, 0, canvas.width, canvas.height)
  normalizeGrayscaleContrast(pixels.data)
  ctx.putImageData(pixels, 0, 0)

  const blob = await canvasToBlob(canvas)
  const result: PreparedImage = {
    blob,
    width: plan.canvasWidth,
    height: plan.canvasHeight,
    originalWidth: sourceWidth,
    originalHeight: sourceHeight,
  }
  // Release the backing store early; phone photos are large.
  canvas.width = 0
  canvas.height = 0
  return result
}
