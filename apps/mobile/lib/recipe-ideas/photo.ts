/**
 * Photos of the fridge on "What can I make?" (docs/specs/recipe-ideas.md 5.4): choosing them, having them read one after
 * the other, and deleting every copy on every way out. No React and no react-native: hooks/useFridgePhotos.ts gives
 * it the picker, the files and the app's state, and the tests give it fakes.
 *
 * Who reads a photo is not decided here. Nothing on the device passed the gate of section 6.1
 * (docs/research/fridge-photo), so the one `PhotoReader` is the family's own AI service (components/recipe-ideas/PhotoSource.tsx).
 */
import { MAX_PANTRY_NAME } from '../db/repos/pantry'
import { isSourceImageTooManyPixels, sourceImagePixelsMessage, type PickedPicture } from '../media-limits'
import { addChosen, chosenKey, isChosen } from './chosen'
import { stillOnHand } from './stock'

/** One for each shelf or so. Each is read by itself, because the 6th generation iPad has 2 GB of memory. */
export const MAX_PHOTOS = 3
/** A reader can go on without end. Nobody corrects more names than this. */
export const MAX_NAMES = 60

/** Names that a reader suggests. None of them is certain: a person corrects them before anything is looked up. */
export interface FoundFoods {
  sure: readonly string[]
  /** Offered, not chosen. */
  maybe: readonly string[]
}

export interface PhotoReader {
  /** Reads the file and nothing else, and leaves no copy of it. It stops when `signal` aborts. Rejects with `PhotoNotRead` to say why. */
  read(uri: string, signal: AbortSignal): Promise<FoundFoods>
  /** What to say when somebody ends the reading now, or null for nothing. A request that is out can still be billed. */
  endedBy?(why: 'cancel' | 'background'): string | null
}

/**
 * The reader did not read this photo, and will not read the next one either: a parent said no, or the service refused. With
 * a text the screen says it.
 */
export class PhotoNotRead extends Error {
  constructor(readonly text: string | null) {
    super('The photo was not read')
  }
}

export type PhotoFrom = 'camera' | 'library'
export type PickedPhotos = { kind: 'picked'; photos: readonly PickedPicture[] } | { kind: 'cancelled' } | { kind: 'denied' }

/** `denied`: no camera. `left`: the app went to the background while a photo was read. */
export type PhotoProblem = 'denied' | 'pick' | 'read' | 'left' | { text: string }

export interface PhotoState {
  busy: 'picking' | 'reading' | null
  /** The copies that exist, in the order they were added. */
  photos: readonly string[]
  /** At least one photo was read, whatever was found. */
  read: boolean
  /** The names that were chosen because of a photo, also when somebody has removed them since. */
  sure: readonly string[]
  /** The names to ask about. */
  maybe: readonly string[]
  problem: PhotoProblem | null
}

export const NO_PHOTOS: PhotoState = { busy: null, photos: [], read: false, sure: [], maybe: [], problem: null }

export interface FridgePhotosDeps {
  reader: PhotoReader
  /** Opens the camera or the picker. `limit` is the most photos to choose. */
  pick(from: PhotoFrom, limit: number): Promise<PickedPhotos>
  /** Deletes a copy. Must not throw. */
  discard(uri: string): void
  onChange(state: PhotoState): void
  /** Names for the chosen chips. */
  onSure(names: readonly string[]): void
  /** What the person said they don't have. Their word counts more than a photo. */
  missing(): readonly string[]
  onError(error: unknown, op: string): void
}

export interface FridgePhotos {
  add(from: PhotoFrom): Promise<void>
  /** The person has it: a name of "Maybe" becomes a chosen chip. */
  accept(name: string): void
  /** The app went to the background: no copy stays on the disk meanwhile. The names stay. */
  background(): void
  /** Cancel: the same as `clear`, and says when a request is out already. */
  cancel(): void
  /** Another source, or the screen closes: the copies and the names to ask about go. */
  clear(): void
}

/** Names as chips can take them. A reader's answer is text from a picture, so it can be anything. */
export function chipNames(names: readonly string[]): readonly string[] {
  const tidy = names.map((n) => n.replace(/\s+/g, ' ').trim()).filter((n) => n.length <= MAX_PANTRY_NAME)
  return addChosen([], tidy).slice(0, MAX_NAMES)
}

export function createFridgePhotos(deps: FridgePhotosDeps): FridgePhotos {
  let state = NO_PHOTOS
  /** What is being picked or read counts only while this stays the same. */
  let run = 0
  let reading: AbortController | null = null

  const set = (next: Partial<PhotoState>) => {
    state = { ...state, ...next }
    deps.onChange(state)
  }
  const stop = () => {
    run++
    reading?.abort()
    reading = null
  }
  const discardAll = () => {
    for (const uri of state.photos) deps.discard(uri)
  }
  const clear = () => {
    stop()
    discardAll()
    if (state !== NO_PHOTOS) {
      state = NO_PHOTOS
      deps.onChange(state)
    }
  }

  /** A name is chosen because of a photo once. After that a person has decided, and another photo does not bring it back. */
  const keep = (found: FoundFoods) => {
    // "No milk" covers "whole milk" too, as it does for the pantry.
    const notDenied = stillOnHand(deps.missing())
    const names = chipNames(found.sure).filter((n) => !isChosen(state.sure, n))
    const sure = names.filter(notDenied)
    const chosen = addChosen(state.sure, sure)
    const asked = [...state.maybe, ...names, ...chipNames(found.maybe)].filter((n) => !isChosen(chosen, n))
    set({ read: true, sure: chosen, maybe: addChosen([], asked).slice(0, MAX_NAMES) })
    if (sure.length > 0) deps.onSure(sure)
  }

  const add = async (from: PhotoFrom) => {
    const room = MAX_PHOTOS - state.photos.length
    if (state.busy || room <= 0) return
    const mine = run
    set({ busy: 'picking', problem: null })
    let picked: PickedPhotos
    try {
      picked = await deps.pick(from, room)
    } catch (error) {
      deps.onError(error, 'pick-photo')
      if (mine === run) set({ busy: null, problem: 'pick' })
      return
    }
    const photos = picked.kind === 'picked' ? picked.photos : []
    // Nobody waits for them any more, or there are more than were asked for.
    const wanted = mine === run ? photos.slice(0, room) : []
    // Before a photo is on the screen, because showing it decodes it.
    const tooLarge = wanted.filter((p) => isSourceImageTooManyPixels(p.width, p.height))
    const taken = wanted.filter((p) => !tooLarge.includes(p)).map((p) => p.uri)
    for (const { uri } of [...photos.slice(wanted.length), ...tooLarge]) deps.discard(uri)
    if (mine !== run) return
    let problem: PhotoProblem | null = tooLarge.length > 0 ? { text: sourceImagePixelsMessage() } : null
    if (taken.length === 0) return set({ busy: null, problem: picked.kind === 'denied' ? 'denied' : problem })

    const { signal } = (reading = new AbortController())
    set({ busy: 'reading', photos: [...state.photos, ...taken] })
    for (const [i, uri] of taken.entries()) {
      try {
        const found = await deps.reader.read(uri, signal)
        if (mine !== run) return
        keep(found)
      } catch (error) {
        if (mine !== run) return
        if (error instanceof PhotoNotRead) {
          problem = error.text === null ? null : { text: error.text }
          const rest = taken.slice(i)
          rest.forEach(deps.discard)
          set({ photos: state.photos.filter((p) => !rest.includes(p)) })
          break
        }
        deps.onError(error, 'read-photo')
        problem = 'read'
        deps.discard(uri)
        set({ photos: state.photos.filter((p) => p !== uri) })
      }
    }
    reading = null
    set({ busy: null, problem })
  }

  return {
    add,
    accept: (name) => {
      const key = chosenKey(name)
      if (!state.maybe.some((n) => chosenKey(n) === key)) return
      set({ sure: addChosen(state.sure, [name]), maybe: state.maybe.filter((n) => chosenKey(n) !== key) })
      deps.onSure([name])
    },
    background: () => {
      if (state.photos.length === 0) return
      const wasReading = state.busy === 'reading'
      const text = wasReading ? deps.reader.endedBy?.('background') : null
      if (wasReading) stop()
      discardAll()
      set({ photos: [], ...(wasReading ? { busy: null, problem: text ? { text } : ('left' as const) } : {}) })
    },
    cancel: () => {
      const text = state.busy === 'reading' ? deps.reader.endedBy?.('cancel') : null
      clear()
      if (text) set({ problem: { text } })
    },
    clear,
  }
}
