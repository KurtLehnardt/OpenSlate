import { describe, expect, it } from 'vitest'
import { checkImportFile, checkImportText, MAX_IMPORT_FILE_BYTES } from './file'

describe('checkImportFile', () => {
  it('accepts txt and md by extension', () => {
    expect(checkImportFile({ name: 'pasta.txt', size: 1200 })).toEqual({ ok: true })
    expect(checkImportFile({ name: 'Pasta.MD', size: 10 })).toEqual({ ok: true })
    expect(checkImportFile({ name: 'a.markdown' })).toEqual({ ok: true })
  })

  it('accepts by mime type when the name has no known extension', () => {
    expect(checkImportFile({ name: 'recipe', mimeType: 'text/plain; charset=utf-8' })).toEqual({ ok: true })
    expect(checkImportFile({ name: 'recipe', mimeType: 'text/markdown' })).toEqual({ ok: true })
  })

  it('rejects word processor, pdf and image files', () => {
    for (const name of ['a.docx', 'a.pdf', 'a.jpg', 'noext']) {
      const r = checkImportFile({ name })
      expect(r.ok).toBe(false)
    }
    expect(checkImportFile({ name: 'a.pdf', mimeType: 'application/pdf' }).ok).toBe(false)
  })

  it('rejects a file over the size limit but allows the limit itself', () => {
    expect(checkImportFile({ name: 'a.txt', size: MAX_IMPORT_FILE_BYTES }).ok).toBe(true)
    const big = checkImportFile({ name: 'a.txt', size: MAX_IMPORT_FILE_BYTES + 1 })
    expect(big.ok).toBe(false)
    if (!big.ok) expect(big.message).toMatch(/too large/)
  })

  it('does not reject on a missing size', () => {
    expect(checkImportFile({ name: 'a.txt', size: null }).ok).toBe(true)
  })
})

describe('checkImportText', () => {
  it('rejects blank text', () => {
    expect(checkImportText('  \n ').ok).toBe(false)
    expect(checkImportText('Soup').ok).toBe(true)
  })
})
