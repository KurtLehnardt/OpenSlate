/**
 * Shrink one photo with expo-image-manipulator (native; not run by vitest).
 * Bound to PhotoImportDeps.downscale by hooks/usePhotoImport.
 */
import { ImageManipulator, SaveFormat } from 'expo-image-manipulator'
import { IMAGE_JPEG_QUALITY, fitLongEdge } from './media-limits'

/**
 * Resize to `target` (the longest side is given, the other follows, so the
 * aspect ratio holds) and save a JPEG (or WebP, which keeps transparency) at IMAGE_JPEG_QUALITY in the cache
 * folder. The decoded image and the context are released before this
 * resolves or throws, so the next photo starts with the memory free again.
 */
export async function downscalePhoto(
  uri: string,
  target: { width: number; height: number },
  format: 'jpeg' | 'webp' = 'jpeg'
): Promise<{ uri: string; width: number; height: number }> {
  const context = ImageManipulator.manipulate(uri)
  let image: Awaited<ReturnType<typeof context.renderAsync>> | null = null
  try {
    context.resize(target.width >= target.height ? { width: target.width } : { height: target.height })
    image = await context.renderAsync()
    const out = await image.saveAsync({ format: format === 'webp' ? SaveFormat.WEBP : SaveFormat.JPEG, compress: IMAGE_JPEG_QUALITY })
    return { uri: out.uri, width: out.width, height: out.height }
  } finally {
    image?.release()
    context.release()
  }
}

/**
 * The photo as a new JPEG whose longer side has at most `maxSide` pixels. A smaller one keeps its size. The size is not
 * needed beforehand: the photo is decoded once, and drawn again from that.
 */
export async function shrinkPhoto(uri: string, maxSide: number): Promise<{ uri: string }> {
  const context = ImageManipulator.manipulate(uri)
  const images: Array<Awaited<ReturnType<typeof context.renderAsync>>> = []
  try {
    const whole = await context.renderAsync()
    images.push(whole)
    const target = fitLongEdge(whole.width, whole.height, maxSide)
    if (target) {
      context.resize(target.width >= target.height ? { width: target.width } : { height: target.height })
      images.push(await context.renderAsync())
    }
    return { uri: (await images[images.length - 1].saveAsync({ format: SaveFormat.JPEG, compress: IMAGE_JPEG_QUALITY })).uri }
  } finally {
    for (const image of images) image.release()
    context.release()
  }
}
