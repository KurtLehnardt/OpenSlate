/**
 * When the app looks for shared items, and when it shows one (docs/specs/share-extension.md, section 3.1). No React and no
 * React Native, so that tests need neither. hooks/useSharedItems.ts starts it, and only in a build with the extension.
 *
 * It looks when it starts and at each return to the screen, because nobody can share while only OpenSlate is in front.
 * Without an item that was all. While one waits, it asks again in short steps whether it may be shown, which reads no file.
 */
import type { SharedOffer } from './inbox'
import type { SharedPlace } from './places'

export const ASK_AGAIN_MS = 1500

export interface SharedItemDeps {
  /** Whether anything waits. */
  waits(): Promise<boolean>
  next(): Promise<SharedOffer | null>
  /** Whether an import screen may open now, and where. */
  place(): SharedPlace
  /** Something waits: the dark screen of sleep mode goes, as with a tapped notification. */
  wake(): void
  /** Opens the import screen. The screensaver may have to go first, so `open` is called when it has. */
  present(open: () => void): void
  show(offer: SharedOffer): void
  app: {
    state(): string
    subscribe(listener: (state: string) => void): () => void
  }
}

/** Returns what ends it. */
export function startSharedItems({ waits, next, place, wake, present, show, app }: SharedItemDeps): () => void {
  /** Changes with each return and each leave. What was begun before has nothing to say any more. */
  let visit = 0
  /** The visit in which an item was shown last. */
  let shown = 0
  let timer: ReturnType<typeof setTimeout> | null = null

  /** An import that failed stays for the rest of its visit, or the next item would take it away before anybody has read why. */
  const free = (): boolean => {
    const now = place()
    return now === 'open' || (now === 'replace' && shown !== visit)
  }

  const begin = async (): Promise<void> => {
    const mine = ++visit
    stopTimer()
    if (!(await waits()) || mine !== visit) return
    wake()
    await step(mine)
  }

  const step = async (mine: number): Promise<void> => {
    if (free()) {
      const offer = await next()
      if (mine !== visit || !offer) return
      present(() => {
        // Something may have opened while the file was read or the screensaver went.
        if (mine === visit && free()) {
          shown = mine
          show(offer)
        }
        if (mine === visit) later(mine)
      })
      return
    }
    later(mine)
  }

  const later = (mine: number): void => {
    stopTimer()
    timer = setTimeout(() => {
      timer = null
      void step(mine)
    }, ASK_AGAIN_MS)
  }

  const stopTimer = (): void => {
    if (timer !== null) clearTimeout(timer)
    timer = null
  }

  const end = (): void => {
    visit++
    stopTimer()
  }

  let active = app.state() === 'active'
  const unsubscribe = app.subscribe((state) => {
    const now = state === 'active'
    if (now === active) return
    active = now
    if (now) void begin()
    else end()
  })
  if (active) void begin()

  return () => {
    unsubscribe()
    end()
  }
}
