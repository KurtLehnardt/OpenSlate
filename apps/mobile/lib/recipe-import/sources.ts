/**
 * The Import menu entries and which of them are switched on.
 *
 * Entries whose work is not merged yet stay hidden. Turn one on by flipping its
 * flag in IMPORT_FEATURES (R4 does this for 'web', R7 for 'photo').
 */
export type ImportSourceId = 'paste' | 'file' | 'web' | 'photo'

export interface ImportSource {
  id: ImportSourceId
  label: string
  hint: string
}

/** Every entry in menu order, shown or not. */
export const IMPORT_SOURCES: readonly ImportSource[] = [
  { id: 'paste', label: 'Paste text', hint: 'Paste a recipe you copied' },
  { id: 'file', label: 'From a file', hint: 'Choose a plain text or Markdown file' },
  { id: 'web', label: 'From a web page or Pinterest link', hint: 'Fetch a recipe from a link' },
  { id: 'photo', label: 'From a photo', hint: 'Read a recipe from a picture' },
]

export type ImportFeatures = Readonly<Record<ImportSourceId, boolean>>

/** R4 (#150) turns on `web`; R7 turns on `photo`. */
export const IMPORT_FEATURES: ImportFeatures = {
  paste: true,
  file: true,
  web: false,
  photo: false,
}

/** The entries the menu shows, in order. */
export function visibleImportSources(features: ImportFeatures = IMPORT_FEATURES): ImportSource[] {
  return IMPORT_SOURCES.filter((s) => features[s.id])
}
