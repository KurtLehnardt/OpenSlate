/**
 * The items that the Share extension left for the app (docs/specs/share-extension.md, section 3).
 *
 * WITHOUT THE EXTENSION THERE IS NO INBOX. The native module is asked once whether this build has it (OPENSLATE_SHARE=1).
 * After a no, whoever asks gets null and does nothing.
 *
 * AN ITEM IS SHOWN ONCE. It stays in its folder until the import screen is open and takes it, which is one step for the
 * file system. If the app ends before that, the next start shows it. After that nothing shows it again.
 */
import { sharedItemsModule, type SharedItemsModule } from '../../modules/openslate-share'
import type { WidgetFileErased } from '../db/backup'
import { logWarn } from '../logger'
import { parseSharedItem, type SharedContent, type SharedContents, type SharedKind } from './item'

export interface SharedOffer {
  /** The name of the item. The route of the screen carries it. */
  id: string
  content: SharedContent
}

let native: SharedItemsModule | null | undefined
let offered: SharedOffer | null = null
/** What could not be taken since the app started. */
const failed = new Set<string>()

/** The class of an error and never its message, which can quote what was shared. */
const warn = (step: string, err: unknown): void => logWarn('share', 'shared item not handled', { step, error: err instanceof Error ? err.name : typeof err })

/** Null in a build without the extension. The answer does not change while the app runs. */
export function sharedItems(): SharedItemsModule | null {
  if (native === undefined) {
    try {
      const module = sharedItemsModule()
      native = module?.available() ? module : null
    } catch {
      native = null
    }
  }
  return native
}

const waiting = async (items: SharedItemsModule): Promise<string[]> => (await items.waiting()).filter((id) => !failed.has(id))

/** How many items wait. It reads none of them. */
export async function countSharedItems(): Promise<number> {
  const items = sharedItems()
  try {
    return items ? (await waiting(items)).length : 0
  } catch {
    return 0
  }
}

/** The oldest item that can be used. The others are deleted on the way. Null: nothing waits, or iOS does not hand it out now. */
export async function nextSharedItem(): Promise<SharedOffer | null> {
  const items = sharedItems()
  offered = null
  if (!items) return null
  try {
    for (const id of await waiting(items)) {
      const json = await items.read(id)
      if (json === null) return null
      const content = parseSharedItem(json)
      if (content) return (offered = { id, content })
      items.drop(id)
    }
  } catch (err) {
    warn('read', err)
  }
  return null
}

/** With the addresses of its files instead of their names. */
function inFolder(content: SharedContent, folder: string): SharedContent {
  if (content.kind === 'pictures') return { ...content, files: content.files.map((file) => `${folder}/${file}`) }
  return 'file' in content && typeof content.file === 'string' ? { ...content, file: `${folder}/${content.file}` } : content
}

/**
 * For the import screen that opened with `id` in its route: what was shared, and from now on nobody else gets it. Null for
 * any other id, so a link from outside cannot name one. 'failed': it could not be moved out of its folder, as on a full
 * disk. It stays there for the next start, and until then it is not offered again.
 */
export function takeSharedItem<K extends SharedKind>(id: unknown, kinds: readonly K[]): SharedContents[K] | 'failed' | null {
  const offer = offered
  if (!offer || offer.id !== id || !(kinds as readonly SharedKind[]).includes(offer.content.kind)) return null
  offered = null
  try {
    const folder = sharedItems()?.take(offer.id)
    if (folder) return inFolder(offer.content, folder.replace(/\/+$/, '')) as SharedContents[K]
  } catch (err) {
    warn('take', err)
  }
  failed.add(offer.id)
  return 'failed'
}

/** Erase all data: deletes what waits, and says what the person has to know. Never throws. */
export function eraseSharedItems(): WidgetFileErased {
  offered = null
  const items = sharedItems()
  try {
    // Without the extension nothing is deleted here. False: an earlier build had it, and its folder is out of reach.
    if ((items ?? sharedItemsModule())?.clear() !== false) return 'gone'
  } catch (err) {
    warn('erase', err)
  }
  return items ? 'left' : 'unreachable'
}
