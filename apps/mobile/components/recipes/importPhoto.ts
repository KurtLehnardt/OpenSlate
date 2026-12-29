/**
 * The real platform pieces for importing a recipe from a photo: the system
 * picker or the camera, the native recogniser (Apple Vision, on the device),
 * and removing the temporary copy of the picture. The flow itself is pure and
 * lives in lib/recipe-import/photo-flow.ts.
 */
import { Linking } from 'react-native'
import * as ImagePicker from 'expo-image-picker'
import { deleteFileQuietly } from '../../lib/backup/cache-files'
import { pickedPicture, type PickedPicture } from '../../lib/media-limits'
import {
  CAMERA_DENIED_MESSAGE,
  PHOTO_UNAVAILABLE_MESSAGE,
  RECOGNISE_FAILED_MESSAGE,
  importTextFromPhoto,
  readPhotoText,
  type PhotoImportDeps,
  type PhotoImportResult,
  type PhotoRecogniser,
  type PhotoSource,
} from '../../lib/recipe-import/photo-flow'
import { createPhotoPages, type PhotoPages } from '../../lib/recipe-import/photo-pages'
import { removingLeftovers } from '../../lib/recipe-import/picker-copies'
import { IMPORT_FEATURES, withPhotoAvailability, type ImportFeatures } from '../../lib/recipe-import/sources'
import { getTextRecognition } from '../../modules/openslate-text-recognition'

/** True when this build can read text from a photo (the native module is present). */
export function photoRecognitionAvailable(): boolean {
  return getTextRecognition() !== null
}

/** The import flags for this build: photo import only where the text recognition module is present. */
export function currentImportFeatures(): ImportFeatures {
  return withPhotoAvailability(photoRecognitionAvailable(), IMPORT_FEATURES)
}

type PhotosOutcome = { kind: 'picked'; photos: PickedPicture[] } | { kind: 'cancelled' } | { kind: 'denied' }

/** Opens the camera for one photo, or the library for up to `limit` photos in the order they are tapped. */
async function pickPhotos(source: PhotoSource, limit: number): Promise<PhotosOutcome> {
  const options: ImagePicker.ImagePickerOptions = {
    mediaTypes: ['images'],
    allowsEditing: false,
    allowsMultipleSelection: false,
    exif: false,
  }
  if (source === 'camera') {
    const permission = await ImagePicker.requestCameraPermissionsAsync()
    if (!permission.granted) return { kind: 'denied' }
  }
  // The library uses the system picker, which needs no permission and shows the app only the chosen photos.
  const picked = await removingLeftovers(() =>
    source === 'camera'
      ? ImagePicker.launchCameraAsync(options)
      : ImagePicker.launchImageLibraryAsync(
          limit > 1 ? { ...options, allowsMultipleSelection: true, selectionLimit: limit, orderedSelection: true } : options
        )
  )
  const photos = picked.canceled ? [] : (picked.assets ?? []).map(pickedPicture)
  return photos.length > 0 ? { kind: 'picked', photos } : { kind: 'cancelled' }
}

let lastRead: Promise<unknown> = Promise.resolve()

/**
 * The native recogniser, one picture at a time for the whole app: a screen that was left while it read a
 * page must not share the memory of a small iPad with the next one.
 */
function oneAtATime(native: PhotoRecogniser | null): PhotoRecogniser | null {
  if (!native) return null
  return {
    recognizeAsync(uri, maxDimension) {
      const read = lastRead.then(() => native.recognizeAsync(uri, maxDimension))
      lastRead = read.catch(() => {})
      return read
    },
  }
}

const discard = (uri: string) => void deleteFileQuietly(uri)

/** Picks a photo (library or camera), reads its text on the device and removes the cache copy. */
export function pickRecipePhotoText(source: PhotoSource): Promise<PhotoImportResult> {
  const deps: PhotoImportDeps = {
    recogniser: oneAtATime(getTextRecognition()),
    pick: async (from) => {
      const picked = await pickPhotos(from, 1)
      return picked.kind === 'picked' ? { kind: 'picked', uri: picked.photos[0].uri } : picked
    },
    discard,
  }
  return importTextFromPhoto(source, deps)
}

export type PagePhotosResult =
  | { kind: 'picked'; photos: PickedPicture[] }
  | { kind: 'cancelled' }
  | { kind: 'unavailable' | 'denied' | 'error'; message: string }

/** Picks photos of recipe pages. The caller owns the returned files and hands them to the page session. Never throws. */
export async function pickPagePhotos(source: PhotoSource, limit: number): Promise<PagePhotosResult> {
  // Check before opening the picker, so nobody picks a photo that cannot be read.
  if (!getTextRecognition()) return { kind: 'unavailable', message: PHOTO_UNAVAILABLE_MESSAGE }
  try {
    const picked = await pickPhotos(source, limit)
    return picked.kind === 'denied' ? { kind: 'denied', message: CAMERA_DENIED_MESSAGE } : picked
  } catch {
    return { kind: 'error', message: RECOGNISE_FAILED_MESSAGE }
  }
}

/** Removes picked photos that no page session took. */
export function discardPagePhotos(photos: readonly PickedPicture[]): void {
  photos.forEach((p) => discard(p.uri))
}

/** A page session that reads with Apple Vision and removes the real files. `keep` says whether they stay after reading. */
export function openPhotoPages(keep?: () => boolean): PhotoPages {
  return createPhotoPages({
    read: async (uri) => {
      const recogniser = oneAtATime(getTextRecognition())
      if (!recogniser) throw new Error(PHOTO_UNAVAILABLE_MESSAGE)
      return readPhotoText(uri, recogniser)
    },
    discard,
    keep,
  })
}

/** Opens this app's page in iOS Settings (where the camera permission can be turned on). Never throws. */
export async function openAppSettings(): Promise<boolean> {
  try {
    await Linking.openSettings()
    return true
  } catch {
    return false
  }
}
