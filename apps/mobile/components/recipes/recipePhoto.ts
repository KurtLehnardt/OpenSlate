/**
 * The real platform pieces for a recipe's picture: the system photo picker
 * (no permission needed; the app sees only the chosen photo) and shrinking the
 * choice on the device. The form state is pure (lib/recipe-form.ts) and the
 * stored files are lib/recipe-image-files.ts. Nothing here uses the network.
 */
import * as ImagePicker from 'expo-image-picker'
import { deleteFileQuietly } from '../../lib/backup/cache-files'
import { downscalePhoto } from '../../lib/photo-downscale'
import { isSourceImageTooBig, isSourceImageTooManyPixels, sourceImagePixelsMessage, sourceImageTooBigMessage } from '../../lib/media-limits'
import { RECIPE_IMAGE_UNREADABLE_MESSAGE, recipeImageTarget } from '../../lib/recipe-image'

export type PickRecipePhotoResult =
  | { kind: 'picked'; uri: string }
  | { kind: 'cancelled' }
  | { kind: 'error'; message: string }

/**
 * Choose one photo and shrink it to a JPEG of at most 1600 pixels on its
 * longest side (the picker's own copy is deleted). The returned uri is a
 * temporary copy the caller deletes with deleteFileQuietly once the recipe is
 * saved or the choice is dropped. Never throws. The caller holds the
 * screensaver off while the picker is up (hooks/usePresented).
 */
export async function pickRecipePhoto(): Promise<PickRecipePhotoResult> {
  let pickedUri: string | null = null
  try {
    const picked = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: ['images'],
      allowsEditing: false,
      allowsMultipleSelection: false,
      exif: false,
      quality: 1,
    })
    const asset = picked.canceled ? null : picked.assets?.[0]
    if (!asset) return { kind: 'cancelled' }
    pickedUri = asset.uri
    if (isSourceImageTooBig(asset.fileSize)) return { kind: 'error', message: sourceImageTooBigMessage() }
    const size = { width: asset.width, height: asset.height }
    if (!(size.width > 0 && size.height > 0)) return { kind: 'error', message: RECIPE_IMAGE_UNREADABLE_MESSAGE }
    if (isSourceImageTooManyPixels(size.width, size.height)) return { kind: 'error', message: sourceImagePixelsMessage() }
    // Re-encode even a small picture: it becomes a JPEG (HEIC, PNG and GIF too) and sheds its metadata.
    const target = recipeImageTarget(size.width, size.height) ?? size
    const out = await downscalePhoto(asset.uri, target)
    return { kind: 'picked', uri: out.uri }
  } catch {
    return { kind: 'error', message: RECIPE_IMAGE_UNREADABLE_MESSAGE }
  } finally {
    if (pickedUri) deleteFileQuietly(pickedUri)
  }
}
