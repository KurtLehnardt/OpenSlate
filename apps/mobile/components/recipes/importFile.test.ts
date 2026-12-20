import { beforeEach, describe, expect, it, vi } from 'vitest'

const picker = vi.hoisted(() => ({ getDocumentAsync: vi.fn() }))
const fs = vi.hoisted(() => ({ size: 100, text: vi.fn(), throwOnRead: false }))
const cache = vi.hoisted(() => ({ deleteFileQuietly: vi.fn() }))

vi.mock('expo-document-picker', () => picker)
vi.mock('expo-file-system', () => ({
  File: class {
    uri: string
    constructor(uri: string) {
      this.uri = uri
    }
    get size() {
      return fs.size
    }
    text() {
      if (fs.throwOnRead) return Promise.reject(new Error('bad bytes'))
      return fs.text()
    }
  },
}))
vi.mock('../../lib/backup/cache-files', () => cache)

import { pickRecipeText } from './importFile'

const asset = (over: Record<string, unknown> = {}) => ({
  canceled: false,
  assets: [{ uri: 'file:///cache/DocumentPicker/a.txt', name: 'a.txt', mimeType: 'text/plain', size: 100, ...over }],
})

beforeEach(() => {
  vi.clearAllMocks()
  fs.size = 100
  fs.throwOnRead = false
  fs.text.mockResolvedValue('Soup\n\nIngredients\n1 cup water')
})

describe('pickRecipeText', () => {
  it('returns the text and removes the cache copy', async () => {
    picker.getDocumentAsync.mockResolvedValue(asset())
    expect(await pickRecipeText()).toEqual({ kind: 'text', text: 'Soup\n\nIngredients\n1 cup water' })
    expect(cache.deleteFileQuietly).toHaveBeenCalledWith('file:///cache/DocumentPicker/a.txt')
  })

  it('returns cancelled without touching any file', async () => {
    picker.getDocumentAsync.mockResolvedValue({ canceled: true, assets: null })
    expect(await pickRecipeText()).toEqual({ kind: 'cancelled' })
    expect(cache.deleteFileQuietly).not.toHaveBeenCalled()
  })

  it('rejects a wrong type, removes the copy and never reads it', async () => {
    picker.getDocumentAsync.mockResolvedValue(asset({ name: 'a.pdf', mimeType: 'application/pdf' }))
    const r = await pickRecipeText()
    expect(r.kind).toBe('error')
    expect(fs.text).not.toHaveBeenCalled()
    expect(cache.deleteFileQuietly).toHaveBeenCalledTimes(1)
  })

  it('rejects a file whose real size is over the limit even when the picker reported none', async () => {
    picker.getDocumentAsync.mockResolvedValue(asset({ size: null }))
    fs.size = 10 * 1024 * 1024
    const r = await pickRecipeText()
    expect(r.kind).toBe('error')
    expect(fs.text).not.toHaveBeenCalled()
    expect(cache.deleteFileQuietly).toHaveBeenCalledTimes(1)
  })

  it('reports an empty file and cleans up', async () => {
    picker.getDocumentAsync.mockResolvedValue(asset())
    fs.text.mockResolvedValue('  \n')
    expect((await pickRecipeText()).kind).toBe('error')
    expect(cache.deleteFileQuietly).toHaveBeenCalledTimes(1)
  })

  it('turns a read failure into an error and still cleans up', async () => {
    picker.getDocumentAsync.mockResolvedValue(asset())
    fs.throwOnRead = true
    expect((await pickRecipeText()).kind).toBe('error')
    expect(cache.deleteFileQuietly).toHaveBeenCalledTimes(1)
  })

  it('turns a picker failure into an error', async () => {
    picker.getDocumentAsync.mockRejectedValue(new Error('picking in progress'))
    expect((await pickRecipeText()).kind).toBe('error')
    expect(cache.deleteFileQuietly).not.toHaveBeenCalled()
  })
})
