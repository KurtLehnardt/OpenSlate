/**
 * Shrink one photo with expo-image-manipulator (native; not run by vitest).
 * Bound to PhotoImportDeps.downscale by hooks/usePhotoImport.
 */
import { ImageManipulator, SaveFormat } from 'expo-image-manipulator'
import { IMAGE_JPEG_QUALITY } from './media-limits'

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
