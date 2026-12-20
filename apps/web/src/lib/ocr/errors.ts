export type OcrErrorCode =
  | 'cancelled'
  | 'unreadable_image'
  | 'unsupported'
  | 'no_text'
  | 'engine_failed'

/** An OCR problem with a code the UI maps to a clear message. */
export class OcrError extends Error {
  readonly code: OcrErrorCode
  constructor(code: OcrErrorCode, message: string) {
    super(message)
    this.name = 'OcrError'
    this.code = code
  }
}

/** Message shown to the user for any error thrown by the OCR pipeline. */
export function ocrErrorMessage(error: unknown): string {
  if (error instanceof OcrError) {
    switch (error.code) {
      case 'cancelled':
        return 'Scan cancelled. Nothing was saved.'
      case 'no_text':
        return 'No readable text was found in that photo. Try a sharper, well lit, flat photo of the recipe, with the whole page in frame.'
      case 'unreadable_image':
        return `That photo could not be read. ${error.message} Try a JPEG or PNG.`
      case 'unsupported':
        return error.message
      case 'engine_failed':
        return 'The text reader could not start on this device. Check your connection once and try again, or type the recipe in instead.'
    }
  }
  return 'Something went wrong while reading the photo. Try again, or type the recipe in instead.'
}
