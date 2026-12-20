/**
 * The real platform pieces for importing events: the photo picker and camera
 * with the native recogniser (the same ones recipe import uses), the document
 * picker for a PDF, and removing the temporary copies. The checks and the
 * wording are pure and live in lib/event-import/ and lib/recipe-import/.
 */
import * as DocumentPicker from 'expo-document-picker'
import { deleteFileQuietly } from '../../lib/backup/cache-files'
import {
  MAX_PDF_PAGES, PDF_FAILED_MESSAGE, PDF_UNAVAILABLE_MESSAGE, checkPdfFile, pdfPagesToText,
} from '../../lib/event-import/pdf'
import type { PhotoSource } from '../../lib/recipe-import/photo-flow'
import { getTextRecognition } from '../../modules/openslate-text-recognition'
import { pickRecipePhotoText } from '../recipes/importPhoto'

export type PickedText =
  | { kind: 'cancelled' }
  | { kind: 'denied'; message: string }
  | { kind: 'unavailable' | 'empty' | 'error'; message: string }
  | { kind: 'text'; text: string }

export const PHOTO_UNAVAILABLE = 'Reading text from a photo is not available in this version of the app. Paste the text instead.'
export const PHOTO_EMPTY = 'No text was found in that photo. Try a sharper, well lit picture, or paste the text.'
export const PHOTO_FAILED = 'Could not read text from that photo. Try another one, or paste the text.'

/** Picks or takes a photo and reads its lines on the device. The picker's copy is deleted by the shared flow. */
export async function pickPhotoText(source: PhotoSource): Promise<PickedText> {
  const result = await pickRecipePhotoText(source)
  switch (result.kind) {
    case 'text':
    case 'cancelled':
    case 'denied':
      return result
    case 'unavailable':
      return { kind: 'unavailable', message: PHOTO_UNAVAILABLE }
    case 'empty':
      return { kind: 'empty', message: PHOTO_EMPTY }
    default:
      return { kind: 'error', message: PHOTO_FAILED }
  }
}

/** True when this build can read a PDF's text (the native module has the PDF function). */
export function pdfReadingAvailable(): boolean {
  return typeof getTextRecognition()?.extractPdfTextAsync === 'function'
}

/** Picks a PDF, reads its text layer on the device, and deletes the cache copy. */
export async function pickPdfText(): Promise<PickedText> {
  const native = getTextRecognition()
  if (!native || typeof native.extractPdfTextAsync !== 'function') {
    return { kind: 'unavailable', message: PDF_UNAVAILABLE_MESSAGE }
  }
  let uri: string | null = null
  try {
    const picked = await DocumentPicker.getDocumentAsync({
      type: 'application/pdf',
      copyToCacheDirectory: true,
      multiple: false,
    })
    const asset = picked.canceled ? null : picked.assets?.[0]
    if (!asset) return { kind: 'cancelled' }
    uri = asset.uri
    const check = checkPdfFile({ name: asset.name, mimeType: asset.mimeType, size: asset.size })
    if (!check.ok) return { kind: 'error', message: check.message }
    const read = await native.extractPdfTextAsync(uri, MAX_PDF_PAGES)
    const text = pdfPagesToText({ pages: Array.isArray(read?.pages) ? read.pages : [] })
    return text.kind === 'text' ? text : { kind: 'empty', message: text.message }
  } catch {
    return { kind: 'error', message: PDF_FAILED_MESSAGE }
  } finally {
    if (uri) deleteFileQuietly(uri)
  }
}
