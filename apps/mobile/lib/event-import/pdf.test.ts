import { describe, expect, it } from 'vitest'
import { MAX_PDF_BYTES, PDF_FAILED_MESSAGE, PDF_NO_TEXT_MESSAGE, PDF_PASSWORD_MESSAGE, checkPdfFile, pdfErrorMessage, pdfPagesToText } from './pdf'

describe('checkPdfFile', () => {
  it('accepts a PDF by type or by name', () => {
    expect(checkPdfFile({ mimeType: 'application/pdf' })).toEqual({ ok: true })
    expect(checkPdfFile({ name: 'Schedule.PDF', mimeType: null })).toEqual({ ok: true })
  })
  it('refuses other files and big ones', () => {
    expect(checkPdfFile({ name: 'a.docx', mimeType: 'application/msword' })).toMatchObject({ ok: false })
    expect(checkPdfFile({ mimeType: 'application/pdf', size: MAX_PDF_BYTES + 1 })).toMatchObject({ ok: false })
  })
})

describe('pdfPagesToText', () => {
  it('joins pages with two blank lines and normalises line ends', () => {
    expect(pdfPagesToText({ pages: ['a\r\nb', '  ', 'c\n'] })).toEqual({ kind: 'text', text: 'a\nb\n\n\nc' })
  })
  it('says so when there is no text layer', () => {
    expect(pdfPagesToText({ pages: ['', ' \n '] })).toEqual({ kind: 'empty', message: PDF_NO_TEXT_MESSAGE })
  })
  it('says when the PDF had more pages than were read', () => {
    expect(pdfPagesToText({ pages: ['a', 'b'], pageCount: 45 })).toEqual({
      kind: 'text', text: 'a\n\n\nb', note: 'Only the first 2 of 45 pages were read. Import the rest from a separate PDF.',
    })
  })
})

describe('pdfErrorMessage', () => {
  it('names a password protected PDF, as the native reader words it', () => {
    expect(pdfErrorMessage(new Error("Calling the 'extractPdfTextAsync' function has failed\n→ Caused by: That PDF is password protected."))).toBe(PDF_PASSWORD_MESSAGE)
    expect(pdfErrorMessage(new Error('Could not open that PDF.'))).toBe(PDF_FAILED_MESSAGE)
    expect(pdfErrorMessage(undefined)).toBe(PDF_FAILED_MESSAGE)
  })
})
