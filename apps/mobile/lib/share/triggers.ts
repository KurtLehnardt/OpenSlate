/**
 * When the app looks for shared items, and when it shows one (docs/specs/share-extension.md, section 3.1). No React and no
 * React Native, so that tests need neither. hooks/useSharedItems.tsx starts it, and only in a build with the extension.
 *
 * It looks when it starts and at each return to the screen, because nobody can share while only OpenSlate is in front.
 * Without an item that was all. While one waits, it asks again in short steps whether it may be shown, which reads no file.
 * Where an item may not open by itself, a notice says that it waits, and a tap on it opens the item.
 */
import type { SharedOffer } from './inbox'
import type { SharedPlace } from './places'

export const ASK_AGAIN_MS = 1500

export interface SharedItemDeps {
  /** How many items wait. */
  count(): Promise<number>
  next(): Promise<SharedOffer | null>
  /** Whether an import screen may open now, and where. */
  place(): SharedPlace
  /** Something waits: the dark screen of sleep mode goes, as with a tapped notification. */
  wake(): void
  /** Opens the import screen. The screensaver may have to go first, so `open` is called when it has. */
  present(open: () => void): void
  show(offer: SharedOffer): void
  /** Shows that so many items wait. 0: takes the notice away. */
  notice(count: number): void
  app: {
    state(): string
    subscribe(listener: (state: string) => void): () => void
  }
}

export interface SharedItemLoop {
  /** The person tapped the notice. */
  open(): void
  /** The person wants it gone. It comes back with the next return to the app. */
  dismiss(): void
  /** Another screen or a sheet is open now, where the notice may be in the way. */
  moved(): void
  end(): void
}

export function startSharedItems({ count, next, place, wake, present, show, notice, app }: SharedItemDeps): SharedItemLoop {
  /** Changes with each return and each leave. What was begun before has nothing to say any more. */
  let visit = 0
  /** The visit in which an item was shown last. */
  let shown = 0
  /** The visit in which the person put the notice away. */
  let dismissed = 0
  let noticed = false
  let timer: ReturnType<typeof setTimeout> | null = null

  /** An import that failed stays for the rest of its visit, or the next item would take it away before anybody has read why. */
  const may = (): SharedPlace['may'] => {
    const now = place()
    return now.may === 'open' && now.replace && shown === visit ? 'ask' : now.may
  }

  const setNotice = (n: number): void => {
    if (n === 0 && !noticed) return
    noticed = n > 0
    notice(n)
  }

  const begin = async (): Promise<void> => {
    const mine = ++visit
    stopTimer()
    if ((await count()) === 0 || mine !== visit) return
    wake()
    await step(mine)
  }

  const step = async (mine: number): Promise<void> => {
    const now = may()
    if (now !== 'ask') setNotice(0)
    if (now === 'open') return showNext(mine, () => may() === 'open')
    if (now === 'ask' && !noticed && dismissed !== mine) {
      const n = await count()
      if (mine !== visit || n === 0) return
      if (may() === 'ask' && dismissed !== mine) setNotice(n)
    }
    later(mine)
  }

  const showNext = async (mine: number, still: () => boolean): Promise<void> => {
    const offer = await next()
    if (mine !== visit || !offer) return
    present(() => {
      if (mine !== visit) return
      // Something may have opened while the file was read or the screensaver went.
      if (still()) {
        shown = mine
        show(offer)
      }
      later(mine)
    })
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

  const leave = (): void => {
    visit++
    stopTimer()
    setNotice(0)
  }

  let active = app.state() === 'active'
  const unsubscribe = app.subscribe((state) => {
    const now = state === 'active'
    if (now === active) return
    active = now
    if (now) void begin()
    else leave()
  })
  if (active) void begin()

  return {
    open() {
      if (!noticed) return
      setNotice(0)
      if (may() === 'wait') return
      stopTimer()
      void showNext(visit, () => may() !== 'wait')
    },
    dismiss() {
      dismissed = visit
      setNotice(0)
    },
    moved() {
      if (noticed && may() !== 'ask') setNotice(0)
    },
    end() {
      unsubscribe()
      leave()
    },
  }
}
