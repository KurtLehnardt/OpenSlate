/**
 * The real platform pieces for importing a recipe from a file: the document
 * picker and the file read. The type and size checks are pure and live in
 * lib/recipe-import/file.ts.
 */
import * as DocumentPicker from 'expo-document-picker'
import { File } from 'expo-file-system'
import { deleteFileQuietly } from '../../lib/backup/cache-files'
import { checkImportFile, checkImportText } from '../../lib/recipe-import/file'

export type PickedRecipeText =
  | { kind: 'cancelled' }
  | { kind: 'error'; message: string }
  | { kind: 'text'; text: string }

/** Picks a plain text or Markdown file, checks it, reads it, and removes the cache copy. */
export async function pickRecipeText(): Promise<PickedRecipeText> {
  let uri: string | null = null
  try {
    const picked = await DocumentPicker.getDocumentAsync({
      type: ['text/plain', 'text/markdown', 'text/x-markdown', 'public.plain-text'],
      copyToCacheDirectory: true,
      multiple: false,
    })
    const asset = picked.canceled ? null : picked.assets?.[0]
    if (!asset) return { kind: 'cancelled' }
    uri = asset.uri
    const check = checkImportFile({ name: asset.name, mimeType: asset.mimeType, size: asset.size })
    if (!check.ok) return { kind: 'error', message: check.message }
    const file = new File(asset.uri)
    // The size from the picker can be missing; check the copy too before reading it.
    const sizeCheck = checkImportFile({ name: asset.name, mimeType: asset.mimeType, size: file.size })
    if (!sizeCheck.ok) return { kind: 'error', message: sizeCheck.message }
    const text = await file.text()
    const textCheck = checkImportText(text)
    if (!textCheck.ok) return { kind: 'error', message: textCheck.message }
    return { kind: 'text', text }
  } catch {
    return { kind: 'error', message: 'Could not read that file. Try another one.' }
  } finally {
    if (uri) deleteFileQuietly(uri)
  }
}
