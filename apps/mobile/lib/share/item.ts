/**
 * What is in an item that the Share extension left (docs/specs/share-extension.md, section 2.2). Pure.
 *
 * Nothing in it is trusted, although our own extension wrote it: version, kinds, sizes and the scheme of an address are
 * checked again. It names no file. Where a file lies follows from the place of its part, so no path is ever read from it.
 */
import { MAX_SPLIT_CHARS } from '@skylite/shared'
import { FILE_ENDINGS, SHARED_VERSION } from '../../modules/openslate-share'
import { MAX_PHOTO_PAGES } from '../recipe-import/photo-pages'
import { MAX_URL_CHARS } from '../recipe-import/url-policy'

export interface SharedContents {
  link: { kind: 'link'; url: string }
  text: { kind: 'text'; text: string }
  /** The names of the files in the folder of the item. */
  pictures: { kind: 'pictures'; files: string[] }
}
export type SharedKind = keyof SharedContents
export type SharedContent = SharedContents[SharedKind]

/** Where each kind is imported. The screen shows it for review, and nothing is saved before that. */
export const SHARED_SCREENS: Readonly<Record<SharedKind, string>> = {
  link: '/recipe/import-link',
  text: '/recipe/import',
  pictures: '/recipe/import-photo',
}

const WEB_ADDRESS = /^https?:\/\/[^\s/]\S*$/i
const isLink = (value: string): boolean => value.length <= MAX_URL_CHARS && WEB_ADDRESS.test(value)

/** The longest title that search engines show has about 60 characters. Apps put a few words of their own around it. */
const MAX_TITLE_CHARS = 120
/** A sentence and something after it. "Mrs. Lee's soup" has none. */
const SENTENCE = /\p{L}{4,}[.;]\s+\S/u
/** "2 tomatoes, 1 onion". "1,000" has none. */
const AMOUNTS = /\d[^,]*,\s[^,]*\d/

/**
 * Some apps share a page as text: its title, and the address beside it. The address is enough then, because the page has
 * everything. Any other words may be the recipe itself, and nothing may drop them: in doubt it stays a text.
 */
function linkInText(text: string): string | null {
  const url = addressInText(text)
  if (url === null) return null
  const words = text.replace(url, '\n').split('\n').map((line) => line.trim()).filter(Boolean)
  const [title = ''] = words
  return words.length <= 1 && title.length <= MAX_TITLE_CHARS && !SENTENCE.test(title) && !AMOUNTS.test(title) ? url : null
}

/** The one web address in a text. Null: there is none, or nobody can tell which one the recipe is from. */
export function addressInText(text: string): string | null {
  const found = text.split(/\s+/).filter((word) => /^https?:\/\//i.test(word))
  return found.length === 1 && isLink(found[0]) ? found[0] : null
}

/** Null when there is nothing that this version can use. A part of an unknown kind is passed over. */
export function parseSharedItem(json: string): SharedContent | null {
  let item: unknown
  try {
    item = JSON.parse(json)
  } catch {
    return null
  }
  const { version, parts } = (item ?? {}) as { version?: unknown; parts?: unknown }
  if (version !== SHARED_VERSION || !Array.isArray(parts)) return null

  let text: string | null = null
  const files: string[] = []
  for (const [i, part] of parts.entries()) {
    const { kind, url, text: words, type } = (part ?? {}) as Record<string, unknown>
    if (kind === 'link' && typeof url === 'string' && isLink(url)) return { kind: 'link', url }
    if (kind === 'text' && typeof words === 'string' && words.trim() !== '' && words.length <= MAX_SPLIT_CHARS) text ??= words
    if (kind === 'file' && typeof type === 'string' && Object.hasOwn(FILE_ENDINGS, type) && type.startsWith('image/')) files.push(`${i + 1}.${FILE_ENDINGS[type]}`)
  }
  if (text !== null) {
    const url = linkInText(text)
    return url === null ? { kind: 'text', text } : { kind: 'link', url }
  }
  return files.length > 0 && files.length <= MAX_PHOTO_PAGES ? { kind: 'pictures', files } : null
}
