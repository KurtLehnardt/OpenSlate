/**
 * The real platform pieces for importing events: the photo picker and camera
 * with the native recogniser (the same ones recipe import uses), the document
 * picker for a PDF, and removing the temporary copies. The checks and the
 * wording are pure and live in lib/event-import/ and lib/recipe-import/.
 */
import * as DocumentPicker from 'expo-document-picker'
import { File } from 'expo-file-system'
import { deleteFileQuietly } from '../../lib/backup/cache-files'
import {
  MAX_PDF_PAGES, PDF_UNAVAILABLE_MESSAGE, checkPdfFile, pdfErrorMessage, pdfPagesToText, type PickedPdfInfo,
} from '../../lib/event-import/pdf'
import { FEED_MAX_BYTES } from '../../lib/external-calendar/ics/fetch-feed'
import type { PhotoSource } from '../../lib/recipe-import/photo-flow'
import { getTextRecognition } from '../../modules/openslate-text-recognition'
import type { PickedPicture } from '../../lib/media-limits'
import { pickPhotos } from '../recipe-ideas/pickPhotos'
import { pickRecipePhotoText } from '../recipes/importPhoto'

export type PickedText =
  | { kind: 'cancelled' }
  | { kind: 'denied'; message: string }
  | { kind: 'unavailable' | 'empty' | 'error'; message: string }
  /** `note` says when part of the input was left out (a long PDF). */
  | { kind: 'text'; text: string; note?: string }

export const PHOTO_UNAVAILABLE = 'Reading text from a photo is not available in this version of the app. Paste the text instead.'
export const PHOTO_EMPTY = 'No text was found in that photo. Try a sharper, well lit picture, or paste the text.'
export const PHOTO_FAILED = 'Could not read text from that photo. Try another one, or paste the text.'

export const PHOTO_NOT_PICKED = 'Could not get a photo. Try again, or paste the text.'
export const CAMERA_DENIED = 'OpenSlate may not use the camera. Allow it in the Settings app, or choose a photo.'

/** Picks or takes one photo for the family's AI service. Nothing on the device reads it. The caller deletes the copy. */
export async function pickDocumentPhoto(source: PhotoSource): Promise<{ kind: 'picked'; photo: PickedPicture } | Exclude<PickedText, { kind: 'text' }>> {
  try {
    const picked = await pickPhotos(source, 1)
    if (picked.kind === 'denied') return { kind: 'denied', message: CAMERA_DENIED }
    return picked.kind === 'picked' && picked.photos.length > 0 ? { kind: 'picked', photo: picked.photos[0] } : { kind: 'cancelled' }
  } catch {
    return { kind: 'error', message: PHOTO_NOT_PICKED }
  }
}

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

const PDF_UNAVAILABLE = { kind: 'unavailable', message: PDF_UNAVAILABLE_MESSAGE } as const

/** Picks a PDF, reads its text layer on the device, and deletes the cache copy. */
export async function pickPdfText(): Promise<PickedText> {
  if (!pdfReadingAvailable()) return PDF_UNAVAILABLE
  try {
    const picked = await DocumentPicker.getDocumentAsync({
      type: 'application/pdf',
      copyToCacheDirectory: true,
      multiple: false,
    })
    const asset = picked.canceled ? null : picked.assets?.[0]
    return asset ? await readPdfText(asset) : { kind: 'cancelled' }
  } catch (err) {
    return { kind: 'error', message: pdfErrorMessage(err) }
  }
}

/** Reads the text layer of a PDF on the device, and deletes the file: a copy of the picker, or what was shared. */
export async function readPdfText({ uri, ...facts }: PickedPdfInfo & { uri: string }): Promise<PickedText> {
  try {
    const native = getTextRecognition()
    if (typeof native?.extractPdfTextAsync !== 'function') return PDF_UNAVAILABLE
    // Some pickers report no size; the cached copy knows it, so a huge file is still refused.
    let size = facts.size
    if (typeof size !== 'number') {
      try {
        size = new File(uri).size
      } catch {
        size = undefined
      }
    }
    const check = checkPdfFile({ ...facts, size })
    if (!check.ok) return { kind: 'error', message: check.message }
    const read = await native.extractPdfTextAsync(uri, MAX_PDF_PAGES)
    const text = pdfPagesToText({
      pages: Array.isArray(read?.pages) ? read.pages : [],
      pageCount: typeof read?.pageCount === 'number' ? read.pageCount : undefined,
    })
    return text.kind === 'text' ? text : { kind: 'empty', message: text.message }
  } catch (err) {
    return { kind: 'error', message: pdfErrorMessage(err) }
  } finally {
    deleteFileQuietly(uri)
  }
}

/** The text of a shared calendar file, or null when it is too large or is no text. Deletes the file. */
export async function readCalendarText(uri: string): Promise<string | null> {
  try {
    const file = new File(uri)
    return file.size > FEED_MAX_BYTES ? null : await file.text()
  } catch {
    return null
  } finally {
    deleteFileQuietly(uri)
  }
}
