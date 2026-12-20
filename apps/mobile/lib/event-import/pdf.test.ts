import { describe, expect, it } from 'vitest'
import { MAX_PDF_BYTES, PDF_NO_TEXT_MESSAGE, checkPdfFile, pdfPagesToText } from './pdf'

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
  it('joins pages with a blank line and normalises line ends', () => {
    expect(pdfPagesToText({ pages: ['a\r\nb', '  ', 'c\n'] })).toEqual({ kind: 'text', text: 'a\nb\n\nc' })
  })
  it('says so when there is no text layer', () => {
    expect(pdfPagesToText({ pages: ['', ' \n '] })).toEqual({ kind: 'empty', message: PDF_NO_TEXT_MESSAGE })
  })
})
