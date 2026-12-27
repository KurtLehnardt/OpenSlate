import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  MODAL_ROUTES,
  createPresentationGate,
  createPresentedBinding,
  isModalRoute,
  type PresentationGate,
  type PresentationTimers,
} from './presented'

/** Timers the test drives by hand. */
function fakeTimers() {
  let now = 0
  let next = 1
  const pending = new Map<number, { at: number; fn: () => void }>()
  const timers: PresentationTimers = {
    set: (fn, ms) => {
      const id = next++
      pending.set(id, { at: now + ms, fn })
      return id
    },
    clear: (h) => {
      pending.delete(h as number)
    },
  }
  return {
    timers,
    advance(ms: number) {
      const target = now + ms
      for (;;) {
        const due = [...pending.entries()].filter(([, t]) => t.at <= target).sort((a, b) => a[1].at - b[1].at)[0]
        if (!due) break
        pending.delete(due[0])
        now = Math.max(now, due[1].at)
        due[1].fn()
      }
      now = target
    },
    pendingCount: () => pending.size,
  }
}

function setup() {
  const clock = fakeTimers()
  const gate = createPresentationGate(clock.timers, 700)
  let dismissed = 0
  gate.setDismissHandler(() => {
    dismissed++
  })
  return { gate, clock, dismissCalls: () => dismissed }
}

describe('isModalRoute', () => {
  it('matches the modal routes, ignoring groups', () => {
    expect(isModalRoute(['event', '[id]'])).toBe(true)
    expect(isModalRoute(['task', '[id]'])).toBe(true)
    expect(isModalRoute(['recipe', 'new'])).toBe(true)
    expect(isModalRoute(['(tabs)', 'event', '[id]'])).toBe(true)
  })

  it('does not match tabs, pushed screens or settings', () => {
    expect(isModalRoute([])).toBe(false)
    expect(isModalRoute(['(tabs)', 'calendar'])).toBe(false)
    expect(isModalRoute(['recipe', '[id]'])).toBe(false)
    expect(isModalRoute(['recipe', 'import'])).toBe(false)
    expect(isModalRoute(['settings', 'screensaver'])).toBe(false)
    expect(isModalRoute(['event'])).toBe(false)
    expect(isModalRoute(['event', '[id]', 'extra'])).toBe(false)
  })

  it('matches app/_layout.tsx: every route registered as a modal or form sheet is listed, and nothing else', () => {
    const layout = readFileSync(join(import.meta.dirname, '../../app/_layout.tsx'), 'utf8')
    const found: string[] = []
    const re = /<Stack\.Screen\s+name="([^"]+)"\s+options=\{\{[^}]*presentation:\s*'(?:modal|formSheet|fullScreenModal|pageSheet)'/g
    for (let m = re.exec(layout); m; m = re.exec(layout)) found.push(m[1])
    // A Screen split over lines: also catch name then options on later lines.
    const re2 = /<Stack\.Screen\s+name="([^"]+)"[\s\S]{0,80}?presentation:\s*'(?:modal|formSheet|fullScreenModal|pageSheet)'/g
    for (let m = re2.exec(layout); m; m = re2.exec(layout)) if (!found.includes(m[1])) found.push(m[1])
    expect(found.sort()).toEqual(MODAL_ROUTES.map((r) => r.join('/')).sort())
  })
})

describe('presentation gate: ref-counting', () => {
  it('is blocked while any Modal is registered and unblocks when the last one goes', () => {
    const { gate } = setup()
    expect(gate.isBlocked()).toBe(false)
    const a = gate.register()
    const b = gate.register()
    expect(gate.registeredCount()).toBe(2)
    expect(gate.isBlocked()).toBe(true)
    a()
    expect(gate.isBlocked()).toBe(true)
    b()
    expect(gate.isBlocked()).toBe(false)
    expect(gate.registeredCount()).toBe(0)
  })

  it('unregistering twice never goes below zero or frees another Modal', () => {
    const { gate } = setup()
    const a = gate.register()
    const b = gate.register()
    a()
    a()
    expect(gate.registeredCount()).toBe(1)
    expect(gate.isBlocked()).toBe(true)
    b()
    expect(gate.isBlocked()).toBe(false)
  })

  it('a modal route blocks on its own and together with Modals', () => {
    const { gate } = setup()
    gate.setRouteModal(true)
    expect(gate.isBlocked()).toBe(true)
    const a = gate.register()
    gate.setRouteModal(false)
    expect(gate.isBlocked()).toBe(true) // the Modal still holds it
    a()
    expect(gate.isBlocked()).toBe(false)
  })

  it('notifies only when the blocked answer changes', () => {
    const { gate } = setup()
    let calls = 0
    gate.subscribe(() => calls++)
    const a = gate.register() // false -> true
    const b = gate.register() // still true
    gate.setRouteModal(true) // still true
    b()
    a()
    expect(calls).toBe(1)
    gate.setRouteModal(false) // true -> false
    expect(calls).toBe(2)
    gate.setRouteModal(false)
    expect(calls).toBe(2)
  })

  it('a subscriber can unsubscribe', () => {
    const { gate } = setup()
    let calls = 0
    const off = gate.subscribe(() => calls++)
    off()
    gate.register()
    expect(calls).toBe(0)
  })
})

describe('presentation gate: what others have presented (the sleep overlay registers too)', () => {
  it('excludes the caller\'s own registrations', () => {
    const { gate } = setup()
    expect(gate.isBlockedExcluding(0)).toBe(false)
    const mine = gate.register()
    expect(gate.isBlockedExcluding(1)).toBe(false)
    const sheet = gate.register()
    expect(gate.isBlockedExcluding(1)).toBe(true)
    sheet()
    expect(gate.isBlockedExcluding(1)).toBe(false)
    mine()
  })
  it('counts a modal route as someone else\'s', () => {
    const { gate } = setup()
    const mine = gate.register()
    gate.setRouteModal(true)
    expect(gate.isBlockedExcluding(1)).toBe(true)
    gate.setRouteModal(false)
    mine()
  })
  it('subscribeChanges fires on every registration change, even when isBlocked does not flip', () => {
    const { gate } = setup()
    const seen: boolean[] = []
    const off = gate.subscribeChanges(() => seen.push(gate.isBlocked()))
    const a = gate.register()
    const b = gate.register()
    b()
    a()
    expect(seen).toEqual([true, true, true, false])
    off()
    gate.register()
    expect(seen).toHaveLength(4)
  })
})

describe('createPresentedBinding (a Modal\'s lifecycle)', () => {
  function bind(gate: PresentationGate) {
    const ready: boolean[] = []
    const binding = createPresentedBinding(gate, (r) => ready.push(r))
    return { binding, ready }
  }

  it('registers while visible, unregisters when hidden', () => {
    const { gate } = setup()
    const { binding, ready } = bind(gate)
    binding.set(true)
    expect(gate.isBlocked()).toBe(true)
    expect(ready).toEqual([true])
    binding.set(false)
    expect(gate.isBlocked()).toBe(false)
    expect(ready).toEqual([true, false])
  })

  it('setting visible twice registers once', () => {
    const { gate } = setup()
    const { binding } = bind(gate)
    binding.set(true)
    binding.set(true)
    expect(gate.registeredCount()).toBe(1)
    binding.set(false)
    expect(gate.registeredCount()).toBe(0)
  })

  it('unmounting while visible unregisters (no leaked block that would stop the screensaver for good)', () => {
    const { gate } = setup()
    const { binding } = bind(gate)
    binding.set(true)
    expect(gate.isBlocked()).toBe(true)
    binding.dispose()
    expect(gate.isBlocked()).toBe(false)
    binding.dispose() // a second dispose is harmless
    expect(gate.registeredCount()).toBe(0)
  })

  it('two Modals: one unmounting leaves the other holding the block', () => {
    const { gate } = setup()
    const a = bind(gate)
    const b = bind(gate)
    a.binding.set(true)
    b.binding.set(true)
    a.binding.dispose()
    expect(gate.isBlocked()).toBe(true)
    b.binding.set(false)
    expect(gate.isBlocked()).toBe(false)
  })

  it('does not report ready for a request that was cancelled before it ran', () => {
    const { gate, clock } = setup()
    gate.overlayShown()
    const { binding, ready } = bind(gate)
    binding.set(true) // queued behind the overlay
    binding.set(false) // hidden again before the overlay is gone
    gate.overlayHidden()
    gate.overlayDismissed()
    clock.advance(1)
    expect(ready).toEqual([false]) // never true
    expect(gate.registeredCount()).toBe(0)
  })

  it('disposed while queued: never reports ready', () => {
    const { gate, clock } = setup()
    gate.overlayShown()
    const { binding, ready } = bind(gate)
    binding.set(true)
    binding.dispose()
    gate.overlayHidden()
    clock.advance(1000)
    expect(ready).toEqual([])
  })
})

describe('presentation gate: a request while the overlay is showing (deep link, PIN prompt, member picker)', () => {
  it('runs at once when the overlay is not up', () => {
    const { gate, dismissCalls } = setup()
    let ran = 0
    gate.requestPresent(() => ran++)
    expect(ran).toBe(1)
    expect(dismissCalls()).toBe(0)
  })

  it('dismisses the overlay first and presents only after it is gone, on the next tick', () => {
    const { gate, clock, dismissCalls } = setup()
    gate.overlayShown()
    const order: string[] = []
    gate.requestPresent(() => order.push('push'))
    expect(order).toEqual([]) // not in the same moment
    expect(dismissCalls()).toBe(1) // asked the overlay to go
    gate.overlayHidden() // the idle store hid it
    expect(order).toEqual([])
    gate.overlayDismissed() // iOS onDismiss
    expect(order).toEqual([]) // still not inside the native callback
    clock.advance(0)
    expect(order).toEqual(['push'])
    expect(gate.isOverlayActive()).toBe(false)
  })

  it('falls back to a timer when onDismiss never fires (Android)', () => {
    const { gate, clock } = setup()
    gate.overlayShown()
    let ran = 0
    gate.requestPresent(() => ran++)
    gate.overlayHidden()
    clock.advance(699)
    expect(ran).toBe(0)
    clock.advance(1)
    expect(ran).toBe(1)
  })

  it('runs each request once, in order, even when onDismiss and the fallback both fire', () => {
    const { gate, clock } = setup()
    gate.overlayShown()
    const order: number[] = []
    gate.requestPresent(() => order.push(1))
    gate.requestPresent(() => order.push(2))
    gate.overlayHidden()
    gate.overlayDismissed()
    clock.advance(5000)
    expect(order).toEqual([1, 2])
  })

  it('a request made while the overlay is already being dismissed waits for it and does not ask again', () => {
    const { gate, clock, dismissCalls } = setup()
    gate.overlayShown()
    gate.overlayHidden() // e.g. a touch dismissed it
    let ran = 0
    gate.requestPresent(() => ran++)
    expect(ran).toBe(0)
    expect(dismissCalls()).toBe(0)
    gate.overlayDismissed()
    clock.advance(0)
    expect(ran).toBe(1)
  })

  it('the overlay coming back before the queue ran dismisses it again', () => {
    const { gate, clock, dismissCalls } = setup()
    gate.overlayShown()
    let ran = 0
    gate.requestPresent(() => ran++)
    gate.overlayHidden()
    gate.overlayShown() // idle again inside the dismissal window
    expect(dismissCalls()).toBe(2)
    clock.advance(5000)
    expect(ran).toBe(0) // the old fallback was cancelled; nothing presented over the overlay
    gate.overlayHidden()
    gate.overlayDismissed()
    clock.advance(0)
    expect(ran).toBe(1)
  })

  it('a stray onDismiss with no dismissal in progress does nothing', () => {
    const { gate, clock } = setup()
    gate.overlayDismissed()
    clock.advance(1000)
    expect(gate.isOverlayActive()).toBe(false)
    expect(clock.pendingCount()).toBe(0)
  })

  it('the deep-link path end to end: a notification tap while the overlay shows', () => {
    const { gate, clock } = setup()
    const nav: string[] = []
    gate.overlayShown()
    gate.requestPresent(() => nav.push('/event/42'))
    // The overlay is taken down (the idle store dismisses it) and iOS reports it gone.
    gate.overlayHidden()
    expect(nav).toEqual([])
    gate.overlayDismissed()
    clock.advance(0)
    expect(nav).toEqual(['/event/42'])
    // A second tap with nothing showing goes straight through.
    gate.requestPresent(() => nav.push('/task/7'))
    expect(nav).toEqual(['/event/42', '/task/7'])
  })
})

describe('subscribeOverlay (household sync, #330 N3)', () => {
  it('tells its listeners when the overlay starts and stops being active, not on every step of the dismissal', () => {
    const { gate, clock } = setup()
    const seen: boolean[] = []
    const off = gate.subscribeOverlay(() => seen.push(gate.isOverlayActive()))
    gate.overlayShown()
    expect(seen).toEqual([true])
    // Hidden but still being dismissed: still active, no call.
    gate.overlayHidden()
    expect(seen).toEqual([true])
    gate.overlayDismissed()
    clock.advance(1)
    expect(seen).toEqual([true, false])
    // Shown again; the fallback ends a dismissal whose onDismiss never comes.
    gate.overlayShown()
    gate.overlayHidden()
    clock.advance(700)
    expect(seen).toEqual([true, false, true, false])
    off()
    gate.overlayShown()
    expect(seen).toEqual([true, false, true, false])
  })

  it('a listener that throws stops neither the others nor the presentations waiting for the overlay to go (#341 N3)', () => {
    const { gate, clock } = setup()
    const errors: unknown[] = []
    const original = console.error
    console.error = (...args: unknown[]) => void errors.push(args)
    try {
      const seen: string[] = []
      gate.subscribeOverlay(() => {
        throw new Error('listener bug')
      })
      gate.subscribeOverlay(() => seen.push('second'))
      gate.overlayShown()
      gate.requestPresent(() => seen.push('presented'))
      gate.overlayHidden()
      gate.overlayDismissed()
      clock.advance(1)
      expect(seen).toEqual(['second', 'second', 'presented'])
      expect(errors).toHaveLength(2)
    } finally {
      console.error = original
    }
  })
})

describe('isOverlayUp: the app is covered', () => {
  it('false again when the overlay starts to fade, while the overlay still counts as active', () => {
    const { gate, clock } = setup()
    const told: boolean[] = []
    const stop = gate.subscribeOverlayUp(() => told.push(gate.isOverlayUp()))
    expect(gate.isOverlayUp()).toBe(false)
    gate.overlayShown()
    expect(gate.isOverlayUp()).toBe(true)
    gate.overlayHidden()
    expect([gate.isOverlayUp(), gate.isOverlayActive()]).toEqual([false, true])
    clock.advance(5000)
    expect([gate.isOverlayUp(), gate.isOverlayActive()]).toEqual([false, false])
    expect(told).toEqual([true, false])
    stop()
    gate.overlayShown()
    expect(told).toHaveLength(2)
  })
})
