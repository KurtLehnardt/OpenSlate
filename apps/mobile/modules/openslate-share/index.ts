/**
 * JS side of what the Share extension leaves for the app (issue #152, docs/specs/share-extension.md, section 2), iOS only.
 *
 * Only a build with OPENSLATE_SHARE=1 has the extension. In any other build, on Android and in tests `available` is false
 * or there is no module, and nothing of lib/share runs but the erase.
 */

export interface SharedItemsModule {
  /** Whether this build has the extension and can reach its folder. It does not change while the app runs. */
  available(): boolean
  /** The names of the items that wait, the oldest first. Deletes what has expired. */
  waiting(): Promise<string[]>
  /** item.json. Null: not readable now, or gone. Empty: nothing that can be used. */
  read(name: string): Promise<string | null>
  /** Takes the item out of the queue for good. The folder in the app's caches with its files, as a file address, or null when it is gone. */
  take(name: string): string | null
  drop(name: string): void
  /** False when something is left. Where `available` is false, it deletes nothing, and false says that an earlier build may have left something. */
  clear(): boolean
}

/** The number that the extension writes (SharedItems.version). */
export const SHARED_VERSION = 1
/** The kinds of files that the app knows, and their endings in the folder of an item (SharedItems.endings). */
export const FILE_ENDINGS: Readonly<Record<string, string>> = { 'image/jpeg': 'jpg', 'application/pdf': 'pdf', 'text/calendar': 'ics' }

/** The native module, or null when this build does not contain it (Expo Go, Android, web, tests). */
export function sharedItemsModule(): SharedItemsModule | null {
  try {
    return (require('expo') as typeof import('expo')).requireOptionalNativeModule<SharedItemsModule>('OpenSlateSharedItems')
  } catch {
    return null
  }
}
