/**
 * Checks and results for reading a PDF's text layer. Pure: the picker and the
 * native reader live in components/event-import/pickers.ts.
 */

/** The first pages only: a long document is a book, not a flyer. */
export const MAX_PDF_PAGES = 30
export const MAX_PDF_BYTES = 20 * 1024 * 1024

export const PDF_UNAVAILABLE_MESSAGE =
  'Reading a PDF is not available in this version of the app. Paste the text instead, or take a photo of the page.'
export const PDF_NO_TEXT_MESSAGE =
  'That PDF has no text the iPad can read, which usually means it is a scan. Take a photo of the page instead.'
export const PDF_FAILED_MESSAGE = 'Could not read that PDF. Try another one, or paste its text.'
export const PDF_TOO_LARGE_MESSAGE = 'That PDF is too large to read here (over 20 MB). Choose a smaller one.'
export const NOT_A_PDF_MESSAGE = 'That is not a PDF file.'

export interface PickedPdfInfo {
  name?: string | null
  mimeType?: string | null
  size?: number | null
}

export type PdfCheck = { ok: true } | { ok: false; message: string }

export function checkPdfFile(file: PickedPdfInfo): PdfCheck {
  const mime = (file.mimeType ?? '').toLowerCase().split(';')[0].trim()
  const name = (file.name ?? '').toLowerCase()
  if (mime !== 'application/pdf' && !name.endsWith('.pdf')) return { ok: false, message: NOT_A_PDF_MESSAGE }
  if (typeof file.size === 'number' && file.size > MAX_PDF_BYTES) return { ok: false, message: PDF_TOO_LARGE_MESSAGE }
  return { ok: true }
}

export type PdfTextResult = { kind: 'text'; text: string } | { kind: 'empty'; message: string }

/** Joins the pages of a PDF's text. Pages are separated by a blank line, which ends any date block. */
export function pdfPagesToText(result: { pages: readonly string[] }): PdfTextResult {
  const pages = result.pages
    .map((p) => (typeof p === 'string' ? p.replace(/\r\n?/g, '\n').trim() : ''))
    .filter((p) => p !== '')
  if (pages.length === 0) return { kind: 'empty', message: PDF_NO_TEXT_MESSAGE }
  return { kind: 'text', text: pages.join('\n\n') }
}
