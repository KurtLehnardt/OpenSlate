/**
 * Several photographed pages of one recipe (issue #532), without the platform.
 *
 * A session holds the pages in order. Each page has the picker's temporary copy
 * of its picture until it is read; the session is the owner of that file and
 * removes it once: after reading, after an error, when the page is removed or
 * replaced, and when the screen closes. Only while the family's AI service can
 * be asked to read the same pages (`keep`) do the files stay after reading, until
 * `discardRead` or one of the other ways. Pages are read one after the other, so
 * only one picture is in memory at a time.
 */
import { appendPageText, joinRecipePages } from '@skylite/shared'
import type { PickedPicture } from '../media-limits'
import { NO_TEXT_MESSAGE, RECOGNISE_FAILED_MESSAGE } from './photo-flow'

/** Most pages of one recipe. Each picture is a file of several MB until it is read. */
export const MAX_PHOTO_PAGES = 6

export interface PhotoPage {
  /** Changes when the page gets a new picture. */
  id: number
  state: 'waiting' | 'reading' | 'read' | 'empty' | 'error'
  /** The temporary picture, or null once it is removed. */
  uri: string | null
  /** The size of the picture as the picker gives it. */
  width?: number
  height?: number
  text: string
}

export interface PhotoPagesDeps {
  /** Reads one picture on the device; '' when it holds no text. May reject. */
  read(uri: string): Promise<string>
  /** Removes a temporary picture. Must not throw. */
  discard(uri: string): void
  /** Whether a picture stays after it was read. Asked after each one. */
  keep?(): boolean
}

export interface PhotoPages {
  /** The pages in order. A new array after every change. */
  get(): readonly PhotoPage[]
  subscribe(listener: () => void): () => void
  /** Adds pictures at the end. Those over the limit are removed; returns how many. */
  add(pictures: readonly PickedPicture[]): number
  /** Gives a page another picture, in the same place. */
  replace(id: number, picture: PickedPicture): void
  remove(id: number): void
  /** Reads every page that waits. A second call while one runs does nothing. */
  readWaiting(): Promise<void>
  /**
   * Removes the pictures of the pages that were read. Their text stays, and a page that waits keeps its picture. While
   * pages are read, those that are not finished lose theirs after they were read, whatever `keep` says.
   */
  discardRead(): void
  /** Gives the pages away, with their pictures, which are not removed here any more. Nothing can be added afterwards. */
  release(): readonly PhotoPage[]
  /** Takes the pages of another session, which has released them. */
  adopt(given: readonly PhotoPage[]): void
  /** Removes every picture. Nothing can be added afterwards. */
  close(): void
}

export function createPhotoPages(deps: PhotoPagesDeps): PhotoPages {
  let pages: readonly PhotoPage[] = []
  let nextId = 1
  let closed = false
  let running = false
  /** `discardRead` was called since the pages began to be read. */
  let keepNone = false
  const listeners = new Set<() => void>()

  const set = (next: readonly PhotoPage[]) => {
    pages = next
    for (const l of [...listeners]) l()
  }
  const change = (id: number, patch: Partial<PhotoPage>) => set(pages.map((p) => (p.id === id ? { ...p, ...patch } : p)))
  const waiting = (picture: PickedPicture): PhotoPage => ({ ...picture, id: nextId++, state: 'waiting', text: '' })
  const drop = (page: PhotoPage | undefined) => {
    if (page?.uri) deps.discard(page.uri)
  }

  return {
    get: () => pages,
    subscribe(listener) {
      listeners.add(listener)
      return () => void listeners.delete(listener)
    },
    add(pictures) {
      const room = closed ? 0 : Math.max(0, MAX_PHOTO_PAGES - pages.length)
      pictures.slice(room).forEach((p) => deps.discard(p.uri))
      if (room > 0 && pictures.length > 0) set([...pages, ...pictures.slice(0, room).map(waiting)])
      return Math.max(0, pictures.length - room)
    },
    replace(id, picture) {
      const old = pages.find((p) => p.id === id)
      if (closed || !old) {
        deps.discard(picture.uri)
        return
      }
      drop(old)
      set(pages.map((p) => (p.id === id ? waiting(picture) : p)))
    },
    remove(id) {
      drop(pages.find((p) => p.id === id))
      set(pages.filter((p) => p.id !== id))
    },
    async readWaiting() {
      if (running) return
      running = true
      keepNone = false
      try {
        for (;;) {
          const page = pages.find((p) => p.state === 'waiting')
          if (!page?.uri) return
          change(page.id, { state: 'reading' })
          let done: Partial<PhotoPage>
          try {
            const text = await deps.read(page.uri)
            done = text.trim() === '' ? { state: 'empty' } : { state: 'read', text }
          } catch {
            done = { state: 'error' }
          }
          // The page may be gone by now; its picture then went with it.
          const now = pages.find((p) => p.id === page.id)
          if (!now) continue
          if (keepNone || !deps.keep?.()) {
            drop(now)
            done.uri = null
          }
          change(page.id, done)
        }
      } finally {
        running = false
      }
    },
    discardRead() {
      keepNone = true
      const kept = pages.filter((p) => p.uri !== null && !isUnread(p))
      if (kept.length === 0) return
      kept.forEach(drop)
      set(pages.map((p) => (kept.includes(p) ? { ...p, uri: null } : p)))
    },
    release() {
      const given = pages
      closed = true
      set([])
      return given
    },
    adopt(given) {
      nextId = Math.max(nextId, ...given.map((p) => p.id + 1))
      if (closed) given.forEach(drop)
      else if (given.length > 0) set([...pages, ...given])
    },
    close() {
      closed = true
      pages.forEach(drop)
      set([])
    },
  }
}

export const isUnread = (p: PhotoPage) => p.state === 'waiting' || p.state === 'reading'
export const isUnreadable = (p: PhotoPage) => p.state === 'empty' || p.state === 'error'

/** What to say about pages that could not be read, or null when all could. */
export function unreadableMessage(pages: readonly PhotoPage[]): string | null {
  const numbers = pages.flatMap((p, i) => (isUnreadable(p) ? [i + 1] : []))
  if (numbers.length === 0) return null
  if (pages.length === 1) return pages[0].state === 'empty' ? NO_TEXT_MESSAGE : RECOGNISE_FAILED_MESSAGE
  const names = numbers.length === 1 ? `Page ${numbers[0]}` : `Pages ${numbers.slice(0, -1).join(', ')} and ${numbers[numbers.length - 1]}`
  return numbers.length === 1
    ? `${names} could not be read. Replace it with a sharper photo, or type its text below.`
    : `${names} could not be read. Replace them with sharper photos, or type their text below.`
}

/** The text that was last put in the box for the person, and the pages it came from. */
export interface AppliedPages {
  text: string
  ids: readonly number[]
}

/**
 * Everything on the pages, for the event import. The text in the box of a recipe leaves out what looks like the head or the
 * number of a page, and "Dec 12" above one schedule and "Dec 13" above the next one look like that.
 */
export const wholeText = (pages: readonly PhotoPage[]): string =>
  pages
    .filter((p) => p.state === 'read')
    .map((p) => p.text.trim())
    .join('\n\n')

export type BoxChange =
  /** Nothing new to put in the box. */
  | { kind: 'none' }
  /** The box takes this text. Nothing that the person typed is lost. */
  | { kind: 'set'; text: string; applied: AppliedPages | null; dropped: string[] }
  /** The box holds changes of the person, and the text of the pages would replace them. */
  | { kind: 'ask'; text: string; applied: AppliedPages; dropped: string[] }

/**
 * Works out what the text box shows after pages were read, removed or replaced.
 * The box follows the pages until the person changes the text. After that, the
 * text of further pages is added below, and anything else is asked first.
 */
export function boxAfterPages(box: string, applied: AppliedPages | null, pages: readonly PhotoPage[]): BoxChange {
  const read = pages.filter((p) => p.state === 'read')
  const ids = read.map((p) => p.id)
  if (ids.join() === (applied?.ids ?? []).join()) return { kind: 'none' }
  const joined = joinRecipePages(read.map((p) => p.text))
  const text = joined.pages.reduce(appendPageText, '')
  const next = { text, ids }
  const untouched = box.trim() === '' || (applied !== null && box === applied.text)
  if (untouched) return { kind: 'set', text, applied: ids.length > 0 ? next : null, dropped: joined.dropped }
  // The last page was removed: the person's own text stays.
  if (ids.length === 0) return { kind: 'set', text: box, applied: null, dropped: [] }
  const onlyMore = applied !== null && applied.ids.length > 0 && applied.ids.every((id, i) => ids[i] === id)
  if (onlyMore) {
    const more = joined.pages.slice(applied.ids.length).reduce(appendPageText, box)
    return { kind: 'set', text: more, applied: next, dropped: joined.dropped.filter((l) => !box.includes(l)) }
  }
  return { kind: 'ask', text, applied: next, dropped: joined.dropped }
}
