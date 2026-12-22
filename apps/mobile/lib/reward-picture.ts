/**
 * Prepare a picked reward picture: refuse one with too many pixels before any
 * decode, then shrink it to MAX_IMAGE_LONG_EDGE and re-encode as WebP, which
 * keeps transparency (a clip-art PNG stays see-through) and drops location
 * data. Pure: the native shrink is injected.
 */
import { IMAGE_UNREADABLE_MESSAGE, MAX_IMAGE_LONG_EDGE, fitLongEdge, isSourceImageTooManyPixels, sourceImagePixelsMessage } from './media-limits'

export type RewardPictureResult = { ok: true; uri: string; ext: 'webp' } | { ok: false; error: string }

export async function prepareRewardPicture(
  source: { uri: string; width: number; height: number },
  shrink: (uri: string, target: { width: number; height: number }, format: 'webp') => Promise<{ uri: string }>
): Promise<RewardPictureResult> {
  const { uri, width, height } = source
  if (!(Number.isFinite(width) && Number.isFinite(height) && width > 0 && height > 0)) return { ok: false, error: IMAGE_UNREADABLE_MESSAGE }
  if (isSourceImageTooManyPixels(width, height)) return { ok: false, error: sourceImagePixelsMessage() }
  try {
    const out = await shrink(uri, fitLongEdge(width, height, MAX_IMAGE_LONG_EDGE) ?? { width, height }, 'webp')
    return { ok: true, uri: out.uri, ext: 'webp' }
  } catch {
    return { ok: false, error: IMAGE_UNREADABLE_MESSAGE }
  }
}
