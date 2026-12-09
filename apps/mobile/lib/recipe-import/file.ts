/**
 * Checks for a recipe file picked for import. Pure: the picker and the file
 * read live in components/recipes/importFile.ts.
 */

/** A recipe is a few KB; the parser reads 100,000 characters at most. */
export const MAX_IMPORT_FILE_BYTES = 256 * 1024

const TEXT_EXTENSIONS = ['txt', 'text', 'md', 'markdown']
const TEXT_MIME_TYPES = ['text/plain', 'text/markdown', 'text/x-markdown']

export interface PickedFileInfo {
  name?: string | null
  mimeType?: string | null
  size?: number | null
}

export type FileCheck = { ok: true } | { ok: false; message: string }

function extensionOf(name: string): string {
  const dot = name.lastIndexOf('.')
  return dot < 0 ? '' : name.slice(dot + 1).toLowerCase()
}

/** Accepts plain text and Markdown only, and only small files. */
export function checkImportFile(file: PickedFileInfo): FileCheck {
  const ext = extensionOf(file.name ?? '')
  const mime = (file.mimeType ?? '').toLowerCase().split(';')[0].trim()
  const isText = TEXT_EXTENSIONS.includes(ext) || TEXT_MIME_TYPES.includes(mime)
  if (!isText) {
    return {
      ok: false,
      message: 'Only plain text (.txt) and Markdown (.md) files can be imported. Word and PDF files are not supported.',
    }
  }
  if (typeof file.size === 'number' && file.size > MAX_IMPORT_FILE_BYTES) {
    return {
      ok: false,
      message: `That file is too large for a recipe (over ${MAX_IMPORT_FILE_BYTES / 1024} KB). Choose a smaller file.`,
    }
  }
  return { ok: true }
}

/** A read result that is empty or only whitespace is not a recipe. */
export function checkImportText(text: string): FileCheck {
  return text.trim().length === 0 ? { ok: false, message: 'That file is empty.' } : { ok: true }
}
