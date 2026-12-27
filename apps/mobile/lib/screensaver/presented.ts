/**
 * Tracks what is presented over the app, so the screensaver never tries to
 * present on top of it.
 *
 * WHY. iOS presents one modal view controller at a time. The screensaver
 * overlay is an RN Modal; while a sheet, another RN Modal or a modal route
 * (presentation 'modal') is up, presenting it is REFUSED and nothing appears.
 * Worse, keep-awake would then hold the screen on all night with no overlay.
 * Dismissing the open presentation is not an option: it could throw away a
 * half-filled form. So while ANYTHING is presented the idle machine is
 * blocked (lib/screensaver/idle.ts): no idle period, no keep-awake, and the
 * normal iOS Auto-Lock applies. A device with "Keep the screen on" (#180) is
 * held on all the same: that is what the switch asks for.
 *
 * The reverse case: while the overlay is showing, something asks to be
 * presented (a notification deep link, the PIN prompt, the member picker).
 * That is the other refusal. requestPresent() dismisses the overlay first and
 * runs the request once it is gone (next tick after its onDismiss, or after a
 * fallback timer where onDismiss never fires: Android).
 *
 * Pure: no React, no react-native. hooks/usePresented.ts binds it to Modals.
 */
import { DISMISS_FALLBACK_MS, createAfterDismiss } from '../after-dismiss'

/**
 * Routes that app/_layout.tsx registers with presentation 'modal' (or
 * 'formSheet'), as expo-router segments without groups. presented.test.ts
 * checks this list against the layout source so it cannot drift.
 */
export const MODAL_ROUTES: readonly (readonly string[])[] = [
  ['event', '[id]'],
  ['task', '[id]'],
  ['recipe', 'new'],
]

/** Whether the focused route (expo-router useSegments(), groups like "(tabs)" ignored) is a modal route. */
export function isModalRoute(segments: readonly string[]): boolean {
  const path = segments.filter((s) => !s.startsWith('('))
  return MODAL_ROUTES.some((route) => route.length === path.length && route.every((part, i) => part === path[i]))
}

export interface PresentationTimers {
  set: (fn: () => void, ms: number) => unknown
  clear: (handle: unknown) => void
}

export interface PresentationGate {
  /** A Modal or sheet became visible. Returns its unregister function (idempotent). */
  register(): () => void
  /** The focused route is (or is not) a modal route. */
  setRouteModal(isModal: boolean): void
  /** Anything presented: a registered Modal or a modal route. */
  isBlocked(): boolean
  /** Registered Modals (not counting the route). */
  registeredCount(): number
  /** Called when isBlocked() changes. */
  subscribe(listener: () => void): () => void
  /**
   * Anything presented by someone other than the caller, who has `own`
   * registrations of its own (the sleep overlay registers one). A modal route
   * counts.
   */
  isBlockedExcluding(own: number): boolean
  /** Called on every change of what is presented (a registration, an unregistration, the route), not only when isBlocked() flips. */
  subscribeChanges(listener: () => void): () => void

  /** The overlay Modal was mounted visible. */
  overlayShown(): void
  /** The overlay Modal was set hidden (its onDismiss, or the fallback, ends the dismissal). */
  overlayHidden(): void
  /** The overlay Modal's onDismiss fired. */
  overlayDismissed(): void
  /** The overlay is up or still being dismissed: presenting now would be refused. */
  isOverlayActive(): boolean
  /** Called when isOverlayActive() changes (household sync slows its timer while the overlay is up). */
  subscribeOverlay(listener: () => void): () => void
  /** The overlay covers the app. False again as soon as it starts to fade out, when the app shows through. */
  isOverlayUp(): boolean
  /** Called when isOverlayUp() changes (the Today screen's clock stops under the overlay). */
  subscribeOverlayUp(listener: () => void): () => void
  /** How the gate takes the overlay down when a request needs the screen (the idle store's dismiss). */
  setDismissHandler(handler: (() => void) | null): void
  /**
   * Run `fn` (a presentation: a router.push, a Modal turning visible) when it
   * can be presented. At once when the overlay is not up; otherwise the
   * overlay is dismissed first and `fn` runs after it is gone. Requests run in
   * the order they were made.
   */
  requestPresent(fn: () => void): void
}

type OverlayPhase = 'none' | 'up' | 'dismissing'

export function createPresentationGate(
  timers: PresentationTimers = { set: (fn, ms) => setTimeout(fn, ms), clear: (h) => clearTimeout(h as ReturnType<typeof setTimeout>) },
  fallbackMs: number = DISMISS_FALLBACK_MS
): PresentationGate {
  let count = 0
  let routeModal = false
  let phase: OverlayPhase = 'none'
  let dismissHandler: (() => void) | null = null
  const queue: Array<() => void> = []
  const listeners = new Set<() => void>()
  const changeListeners = new Set<() => void>()
  const overlayListeners = new Set<() => void>()
  const overlayUpListeners = new Set<() => void>()
  let lastBlocked = false

  /** Move the overlay to `next`, telling the overlay listeners when it starts or stops being active. */
  const setPhase = (next: OverlayPhase) => {
    const [was, wasUp] = [phase !== 'none', phase === 'up']
    phase = next
    // One listener that throws never stops the others, nor the queued presentations finish() runs next.
    const tell = (listener: () => void) => {
      try {
        listener()
      } catch (err) {
        console.error('presentation overlay listener failed', err)
      }
    }
    if (wasUp !== (next === 'up')) overlayUpListeners.forEach(tell)
    if (was !== (next !== 'none')) overlayListeners.forEach(tell)
  }

  const blocked = () => count > 0 || routeModal
  const notifyIfChanged = () => {
    changeListeners.forEach((l) => l())
    const now = blocked()
    if (now === lastBlocked) return
    lastBlocked = now
    listeners.forEach((l) => l())
  }

  const afterDismiss = createAfterDismiss(fallbackMs, {
    set: timers.set as typeof setTimeout,
    clear: timers.clear as typeof clearTimeout,
  })

  function finish() {
    if (phase !== 'dismissing') return
    setPhase('none')
    const pending = queue.splice(0)
    for (const fn of pending) fn()
  }

  return {
    register() {
      count++
      notifyIfChanged()
      let done = false
      return () => {
        if (done) return
        done = true
        count = Math.max(0, count - 1)
        notifyIfChanged()
      }
    },
    setRouteModal(isModal) {
      routeModal = isModal
      notifyIfChanged()
    },
    isBlocked: blocked,
    isBlockedExcluding: (own) => count > own || routeModal,
    subscribeChanges(listener) {
      changeListeners.add(listener)
      return () => {
        changeListeners.delete(listener)
      }
    },
    registeredCount: () => count,
    subscribe(listener) {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },

    overlayShown() {
      setPhase('up')
      afterDismiss.cancel()
      // Requests that arrived while it was coming back: take it down again.
      if (queue.length > 0) dismissHandler?.()
    },
    overlayHidden() {
      if (phase !== 'up') return
      setPhase('dismissing')
      afterDismiss.arm(finish)
    },
    overlayDismissed() {
      if (phase !== 'dismissing') return
      // The next tick, not inside the native callback.
      timers.set(() => afterDismiss.dismissed(), 0)
    },
    isOverlayActive: () => phase !== 'none',
    subscribeOverlay(listener) {
      overlayListeners.add(listener)
      return () => {
        overlayListeners.delete(listener)
      }
    },
    isOverlayUp: () => phase === 'up',
    subscribeOverlayUp(listener) {
      overlayUpListeners.add(listener)
      return () => {
        overlayUpListeners.delete(listener)
      }
    },
    setDismissHandler(handler) {
      dismissHandler = handler
    },
    requestPresent(fn) {
      if (phase === 'none') {
        fn()
        return
      }
      queue.push(fn)
      if (phase === 'up') dismissHandler?.()
    },
  }
}

/** The app's one gate. */
export const presentation: PresentationGate = createPresentationGate()

/**
 * The lifecycle of one Modal's registration, apart from React so it can be
 * tested: `set(true)` registers (once) and asks to present; `set(false)` and
 * `dispose()` (the component unmounting while visible) unregister. `onReady`
 * is told when the Modal may actually turn visible.
 */
export function createPresentedBinding(gate: PresentationGate, onReady: (ready: boolean) => void) {
  let unregister: (() => void) | null = null
  let epoch = 0
  return {
    set(visible: boolean) {
      const mine = ++epoch
      if (!visible) {
        unregister?.()
        unregister = null
        onReady(false)
        return
      }
      if (!unregister) unregister = gate.register()
      gate.requestPresent(() => {
        if (epoch === mine) onReady(true)
      })
    },
    dispose() {
      epoch++
      unregister?.()
      unregister = null
    },
  }
}
