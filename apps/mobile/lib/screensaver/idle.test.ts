import { describe, expect, it } from 'vitest'
import {
  createIdleStore,
  initialIdleState,
  reduceIdle,
  type IdleConfig,
  type IdleEvent,
  type IdleScheduler,
  type IdleState,
} from './idle'

const MIN = 60_000
const T0 = 1_000_000
const cfg = (over: Partial<IdleConfig> = {}): IdleConfig => ({ timeoutMs: 5 * MIN, allowed: true, blocked: false, ...over })

/** Run events in order, each at its own time, with one config. */
function run(events: IdleEvent[], config: IdleConfig = cfg(), from: IdleState = initialIdleState(T0)): IdleState {
  return events.reduce((s, e) => reduceIdle(s, e, config), from)
}
const ev = (type: IdleEvent['type'], at: number): IdleEvent => ({ type, at })

function setup(config: IdleConfig = cfg()) {
  let now = T0
  let tick: (() => void) | null = null
  let cleared = 0
  const scheduler: IdleScheduler = {
    setInterval: (fn) => {
      tick = fn
      return 'h'
    },
    clearInterval: () => {
      cleared++
      tick = null
    },
  }
  let current = config
  const store = createIdleStore({ now: () => now, getConfig: () => current, scheduler })
  return {
    store,
    advance: (ms: number) => {
      now += ms
    },
    fire: () => tick?.(),
    setConfig: (c: IdleConfig) => {
      current = c
    },
    cleared: () => cleared,
  }
}

describe('reduceIdle: transitions', () => {
  it('starts active and shows nothing', () => {
    expect(initialIdleState(T0)).toEqual({
      lastActivityAt: T0,
      inBackground: false,
      idle: false,
      previewing: false,
      shown: false,
      keyboardUp: false,
      keepAwake: false,
      blocked: false,
    })
  })

  it('stays active before the timeout and goes idle at it (>=, not >)', () => {
    expect(run([ev('tick', T0 + 5 * MIN - 1)]).shown).toBe(false)
    const s = run([ev('tick', T0 + 5 * MIN)])
    expect(s.idle).toBe(true)
    expect(s.shown).toBe(true)
  })

  it('a touch resets the countdown from the touch, not from the start', () => {
    const s = run([ev('touch', T0 + 4 * MIN), ev('tick', T0 + 8 * MIN)])
    expect(s.shown).toBe(false)
    expect(run([ev('touch', T0 + 4 * MIN), ev('tick', T0 + 9 * MIN)]).shown).toBe(true)
  })

  it('a touch while idle brings the overlay down at once', () => {
    const idle = run([ev('tick', T0 + 5 * MIN)])
    const s = reduceIdle(idle, ev('touch', T0 + 5 * MIN + 10), cfg())
    expect(s).toMatchObject({ idle: false, shown: false, lastActivityAt: T0 + 5 * MIN + 10 })
  })

  it('dismiss brings the overlay down and restarts the countdown', () => {
    const idle = run([ev('tick', T0 + 5 * MIN)])
    const s = reduceIdle(idle, ev('dismiss', T0 + 6 * MIN), cfg())
    expect(s).toMatchObject({ idle: false, shown: false, lastActivityAt: T0 + 6 * MIN })
  })

  it('ticks never move lastActivityAt forward', () => {
    expect(run([ev('tick', T0 + MIN), ev('tick', T0 + 2 * MIN)]).lastActivityAt).toBe(T0)
  })

  it('a null timeout (screensaver off) never goes idle', () => {
    const s = run([ev('tick', T0 + 24 * 60 * MIN)], cfg({ timeoutMs: null }))
    expect(s.idle).toBe(false)
    expect(s.shown).toBe(false)
  })

  it('turning the screensaver off while it shows takes it down on the next tick', () => {
    const shown = run([ev('tick', T0 + 5 * MIN)])
    expect(shown.shown).toBe(true)
    const s = reduceIdle(shown, ev('tick', T0 + 5 * MIN + 1000), cfg({ timeoutMs: null }))
    expect(s).toMatchObject({ idle: false, shown: false })
  })

  it('idle outside the allowed hours is idle but not shown, and shows when the window opens', () => {
    const closed = run([ev('tick', T0 + 5 * MIN)], cfg({ allowed: false }))
    expect(closed).toMatchObject({ idle: true, shown: false })
    const opened = reduceIdle(closed, ev('tick', T0 + 6 * MIN), cfg({ allowed: true }))
    expect(opened.shown).toBe(true)
  })

  it('the window closing while the overlay shows takes it down', () => {
    const shown = run([ev('tick', T0 + 5 * MIN)])
    expect(reduceIdle(shown, ev('tick', T0 + 6 * MIN), cfg({ allowed: false })).shown).toBe(false)
  })

  it('a clock set back counts as activity instead of waiting out a negative gap', () => {
    const s = run([ev('tick', T0 - 10 * MIN)])
    expect(s.lastActivityAt).toBe(T0 - 10 * MIN)
    expect(s.shown).toBe(false)
    expect(run([ev('tick', T0 - 10 * MIN), ev('tick', T0 - 5 * MIN)]).shown).toBe(true)
  })

  it('returns the same object when a tick changes nothing', () => {
    const s = reduceIdle(initialIdleState(T0), ev('tick', T0 + 1000), cfg()) // the first tick turns keepAwake on
    expect(reduceIdle(s, ev('tick', T0 + 2000), cfg())).toBe(s)
  })
})

describe('reduceIdle: preview', () => {
  it('shows without being idle', () => {
    const s = run([ev('preview', T0 + 1000)])
    expect(s).toMatchObject({ previewing: true, idle: false, shown: true })
  })

  it('shows even when the screensaver is off or outside the hours', () => {
    expect(run([ev('preview', T0 + 1000)], cfg({ timeoutMs: null, allowed: false })).shown).toBe(true)
    expect(run([ev('preview', T0 + 1000), ev('tick', T0 + 2000)], cfg({ timeoutMs: null })).shown).toBe(true)
  })

  it('a touch or dismiss ends it', () => {
    const p = run([ev('preview', T0 + 1000)])
    expect(reduceIdle(p, ev('touch', T0 + 2000), cfg())).toMatchObject({ previewing: false, shown: false })
    expect(reduceIdle(p, ev('dismiss', T0 + 2000), cfg())).toMatchObject({ previewing: false, shown: false })
  })
})

describe('reduceIdle: background and foreground', () => {
  it('never goes idle in the background, however long it stays there', () => {
    const s = run([ev('background', T0 + MIN), ev('tick', T0 + 60 * MIN)])
    expect(s).toMatchObject({ inBackground: true, idle: false, shown: false })
  })

  it('going to the background takes a showing overlay and a preview down', () => {
    const shown = run([ev('tick', T0 + 5 * MIN)])
    expect(reduceIdle(shown, ev('background', T0 + 6 * MIN), cfg()).shown).toBe(false)
    const p = run([ev('preview', T0 + 1000), ev('background', T0 + 2000)])
    expect(p).toMatchObject({ previewing: false, shown: false })
  })

  it('foreground is activity: the countdown restarts from the return, with no overlay on the way back', () => {
    const s = run([ev('background', T0 + MIN), ev('foreground', T0 + 30 * MIN)])
    expect(s).toMatchObject({ inBackground: false, idle: false, shown: false, lastActivityAt: T0 + 30 * MIN })
    // The 29 minutes spent away do not count towards the timeout.
    expect(reduceIdle(s, ev('tick', T0 + 30 * MIN + 4 * MIN), cfg()).shown).toBe(false)
    expect(reduceIdle(s, ev('tick', T0 + 30 * MIN + 5 * MIN), cfg()).shown).toBe(true)
  })

  it('foreground while the overlay shows (no background event seen) takes it down', () => {
    const shown = run([ev('tick', T0 + 5 * MIN)])
    expect(reduceIdle(shown, ev('foreground', T0 + 9 * MIN), cfg()).shown).toBe(false)
  })

  it('a touch in the background does not clear the background flag', () => {
    const s = run([ev('background', T0 + 1000), ev('touch', T0 + 2000), ev('tick', T0 + 60 * MIN)])
    expect(s.inBackground).toBe(true)
    expect(s.shown).toBe(false)
  })

  it('a preview request in the background is ignored', () => {
    expect(run([ev('background', T0 + 1000), ev('preview', T0 + 2000)]).previewing).toBe(false)
  })
})

describe('reduceIdle: keyboard', () => {
  it('never goes idle while the keyboard is up, however long it stays up', () => {
    const s = run([ev('keyboardShow', T0 + MIN), ev('tick', T0 + 60 * MIN)])
    expect(s).toMatchObject({ keyboardUp: true, idle: false, shown: false })
  })

  it('showing the keyboard is activity: the countdown restarts when it goes down', () => {
    const s = run([ev('keyboardShow', T0 + MIN), ev('keyboardHide', T0 + 30 * MIN)])
    expect(s).toMatchObject({ keyboardUp: false, lastActivityAt: T0 + 30 * MIN, shown: false })
    expect(reduceIdle(s, ev('tick', T0 + 30 * MIN + 4 * MIN), cfg()).shown).toBe(false)
    expect(reduceIdle(s, ev('tick', T0 + 30 * MIN + 5 * MIN), cfg()).shown).toBe(true)
  })

  it('touches and dismiss keep the keyboard flag as it is', () => {
    const up = run([ev('keyboardShow', T0 + 1000)])
    expect(reduceIdle(up, ev('touch', T0 + 2000), cfg()).keyboardUp).toBe(true)
    expect(reduceIdle(up, ev('dismiss', T0 + 2000), cfg()).keyboardUp).toBe(true)
  })

  it('the keyboard showing takes a showing overlay down', () => {
    const shown = run([ev('tick', T0 + 5 * MIN)])
    expect(reduceIdle(shown, ev('keyboardShow', T0 + 6 * MIN), cfg())).toMatchObject({ shown: false, keyboardUp: true })
  })

  it('background and foreground reset the flag, so a missed hide event cannot block the screensaver for good', () => {
    const up = run([ev('keyboardShow', T0 + 1000)])
    expect(reduceIdle(up, ev('background', T0 + 2000), cfg()).keyboardUp).toBe(false)
    const back = run([ev('keyboardShow', T0 + 1000), ev('background', T0 + 2000), ev('foreground', T0 + 3000)])
    expect(back.keyboardUp).toBe(false)
    expect(reduceIdle(back, ev('tick', T0 + 3000 + 5 * MIN), cfg()).shown).toBe(true)
  })

  it('keyboard events in the background do not clear the background flag', () => {
    const s = run([ev('background', T0 + 1000), ev('keyboardShow', T0 + 2000), ev('keyboardHide', T0 + 3000)])
    expect(s.inBackground).toBe(true)
  })
})

describe('reduceIdle: keepAwake (iOS Auto-Lock would beat the idle timeout)', () => {
  it('on while enabled, in the foreground and nothing is presented, whether or not idle', () => {
    expect(run([ev('tick', T0 + 1000)]).keepAwake).toBe(true)
    expect(run([ev('touch', T0 + 1000)]).keepAwake).toBe(true)
    expect(run([ev('tick', T0 + 5 * MIN)]).keepAwake).toBe(true) // while the overlay shows
  })

  it('off while the screensaver is disabled', () => {
    expect(run([ev('tick', T0 + 1000)], cfg({ timeoutMs: null })).keepAwake).toBe(false)
  })

  it('the allowed hours do not matter: a plugged-in wall iPad stays on, only the overlay waits', () => {
    const closed = run([ev('tick', T0 + 5 * MIN)], cfg({ allowed: false }))
    expect(closed).toMatchObject({ keepAwake: true, idle: true, shown: false })
    expect(run([ev('touch', T0 + 1000)], cfg({ allowed: false })).keepAwake).toBe(true)
  })

  it('off in the background, back on when the app returns', () => {
    const bg = run([ev('tick', T0 + 1000), ev('background', T0 + 2000)])
    expect(bg.keepAwake).toBe(false)
    expect(reduceIdle(bg, ev('foreground', T0 + 3000), cfg()).keepAwake).toBe(true)
  })

  it('off while something is presented, on again when it goes away', () => {
    const on = run([ev('tick', T0 + 1000)])
    const blocked = reduceIdle(on, ev('tick', T0 + 2000), cfg({ blocked: true }))
    expect(blocked.keepAwake).toBe(false)
    expect(reduceIdle(blocked, ev('tick', T0 + 3000), cfg()).keepAwake).toBe(true)
  })

  it('a Preview does not keep the screen awake by itself', () => {
    expect(run([ev('preview', T0 + 1000)], cfg({ timeoutMs: null })).keepAwake).toBe(false)
  })

  it('the store reports it, and a settings change applies on the next tick', () => {
    const h = setup(cfg({ timeoutMs: null }))
    h.store.dispatch('tick')
    expect(h.store.getSnapshot().keepAwake).toBe(false)
    h.setConfig(cfg())
    h.store.dispatch('tick')
    expect(h.store.getSnapshot().keepAwake).toBe(true)
    h.setConfig(cfg({ allowed: false })) // hours closed: still awake
    h.store.dispatch('tick')
    expect(h.store.getSnapshot().keepAwake).toBe(true)
    h.setConfig(cfg({ blocked: true }))
    h.store.dispatch('tick')
    expect(h.store.getSnapshot().keepAwake).toBe(false)
  })
})

describe('reduceIdle: blocked (a sheet, a Modal or a modal route is presented)', () => {
  it('never goes idle or shows while blocked, however long', () => {
    const s = run([ev('tick', T0 + 60 * MIN)], cfg({ blocked: true }))
    expect(s).toMatchObject({ blocked: true, idle: false, shown: false, keepAwake: false })
  })

  it('takes a showing overlay down', () => {
    const shown = run([ev('tick', T0 + 5 * MIN)])
    expect(shown.shown).toBe(true)
    expect(reduceIdle(shown, ev('tick', T0 + 6 * MIN), cfg({ blocked: true }))).toMatchObject({ shown: false, idle: false })
  })

  it('restarts the countdown when it unblocks: the time spent blocked does not count', () => {
    let s = run([ev('tick', T0 + 1000)])
    s = reduceIdle(s, ev('tick', T0 + 2 * MIN), cfg({ blocked: true }))
    s = reduceIdle(s, ev('tick', T0 + 90 * MIN), cfg({ blocked: true }))
    // The sheet closes at minute 90: no overlay at once, none after 4 minutes, one after 5.
    s = reduceIdle(s, ev('tick', T0 + 90 * MIN + 1000), cfg())
    expect(s).toMatchObject({ blocked: false, idle: false, shown: false, lastActivityAt: T0 + 90 * MIN + 1000 })
    expect(reduceIdle(s, ev('tick', T0 + 94 * MIN), cfg()).shown).toBe(false)
    expect(reduceIdle(s, ev('tick', T0 + 90 * MIN + 1000 + 5 * MIN), cfg()).shown).toBe(true)
  })

  it('a touch while blocked stays blocked (and idle-free)', () => {
    const s = run([ev('touch', T0 + 1000)], cfg({ blocked: true }))
    expect(s).toMatchObject({ blocked: true, shown: false })
  })

  it('a Preview is ignored while blocked', () => {
    expect(run([ev('preview', T0 + 1000)], cfg({ blocked: true })).previewing).toBe(false)
  })

  it('a Preview shown when something is presented over it goes away', () => {
    const p = run([ev('preview', T0 + 1000)])
    expect(reduceIdle(p, ev('tick', T0 + 2000), cfg({ blocked: true }))).toMatchObject({ previewing: false, shown: false })
  })

  it('blocked, then background, then foreground with the sheet gone: a fresh countdown', () => {
    let s = run([ev('tick', T0 + MIN)], cfg({ blocked: true }))
    s = reduceIdle(s, ev('background', T0 + 2 * MIN), cfg({ blocked: true }))
    s = reduceIdle(s, ev('foreground', T0 + 30 * MIN), cfg())
    expect(s).toMatchObject({ blocked: false, shown: false, keepAwake: true, lastActivityAt: T0 + 30 * MIN })
  })

  it('not blocked: the transitions are the ones from before (idle at the timeout)', () => {
    expect(run([ev('tick', T0 + 5 * MIN)]).shown).toBe(true)
  })

  it('the store: a presentation hides the overlay, unblocking restarts the timer', () => {
    const h = setup()
    h.store.start()
    h.advance(5 * MIN)
    h.fire()
    expect(h.store.getSnapshot().shown).toBe(true)
    h.setConfig(cfg({ blocked: true }))
    h.fire()
    expect(h.store.getSnapshot()).toEqual({ shown: false, previewing: false, keepAwake: false })
    h.advance(30 * MIN)
    h.fire()
    h.setConfig(cfg())
    h.fire()
    expect(h.store.getSnapshot().shown).toBe(false)
    h.advance(5 * MIN)
    h.fire()
    expect(h.store.getSnapshot().shown).toBe(true)
  })
})

describe('dismiss never blocks the next idle (web bug, PR #137)', () => {
  // The web kept a "dismissed" flag that was cleared only on an idle -> active
  // transition. A Preview is never idle, so after Preview -> dismiss the flag
  // stayed set and the next real idle period was swallowed.
  it('Preview, dismiss, then the timeout: it shows again', () => {
    let s = run([ev('preview', T0 + 1000), ev('dismiss', T0 + 2000)])
    expect(s.shown).toBe(false)
    s = reduceIdle(s, ev('tick', T0 + 2000 + 5 * MIN), cfg())
    expect(s.shown).toBe(true)
  })

  it('idle, dismiss, idle again, dismiss, idle again', () => {
    let s = initialIdleState(T0)
    let t = T0
    for (let round = 0; round < 3; round++) {
      t += 5 * MIN
      s = reduceIdle(s, ev('tick', t), cfg())
      expect(s.shown, `round ${round} shows`).toBe(true)
      t += 1000
      s = reduceIdle(s, ev('dismiss', t), cfg())
      expect(s.shown, `round ${round} dismissed`).toBe(false)
    }
  })

  it('dismiss with nothing showing changes nothing but the countdown start', () => {
    const s = reduceIdle(initialIdleState(T0), ev('dismiss', T0 + MIN), cfg())
    expect(s).toMatchObject({ idle: false, shown: false, previewing: false, lastActivityAt: T0 + MIN })
    expect(reduceIdle(s, ev('tick', T0 + MIN + 5 * MIN), cfg()).shown).toBe(true)
  })

  it('dismiss while idle outside the hours, then the hours open: it still shows after the next full timeout', () => {
    let s = run([ev('tick', T0 + 5 * MIN)], cfg({ allowed: false }))
    s = reduceIdle(s, ev('dismiss', T0 + 6 * MIN), cfg({ allowed: false }))
    s = reduceIdle(s, ev('tick', T0 + 11 * MIN), cfg({ allowed: true }))
    expect(s.shown).toBe(true)
  })

  it('dismiss in the background, foreground, timeout: it shows', () => {
    let s = run([ev('background', T0 + 1000), ev('dismiss', T0 + 2000), ev('foreground', T0 + 3000)])
    s = reduceIdle(s, ev('tick', T0 + 3000 + 5 * MIN), cfg())
    expect(s.shown).toBe(true)
  })

  it('the state has no field that could outlive a dismissal', () => {
    const idle = run([ev('tick', T0 + 5 * MIN)])
    const dismissed = reduceIdle(idle, ev('dismiss', T0 + 6 * MIN), cfg())
    // Exactly the state a touch at the same moment (or a fresh start) gives.
    expect(dismissed).toEqual(reduceIdle(initialIdleState(0), ev('touch', T0 + 6 * MIN), cfg()))
  })
})

describe('createIdleStore', () => {
  it('notifies only when the snapshot changes, and the snapshot object is stable otherwise', () => {
    const h = setup()
    let calls = 0
    h.store.subscribe(() => calls++)
    h.store.start()
    h.advance(MIN)
    h.fire() // the first tick turns keepAwake on
    expect(calls).toBe(1)
    const first = h.store.getSnapshot()
    h.advance(MIN)
    h.fire()
    h.store.dispatch('touch')
    expect(calls).toBe(1)
    expect(h.store.getSnapshot()).toBe(first)
    h.advance(5 * MIN)
    h.fire()
    expect(calls).toBe(2)
    expect(h.store.getSnapshot()).toEqual({ shown: true, previewing: false, keepAwake: true })
    h.fire() // nothing changed
    expect(calls).toBe(2)
  })

  it('the tick shows the overlay, a touch hides it, the next timeout shows it again', () => {
    const h = setup()
    h.store.start()
    h.advance(5 * MIN)
    h.fire()
    expect(h.store.getSnapshot().shown).toBe(true)
    h.store.dispatch('touch')
    expect(h.store.getSnapshot().shown).toBe(false)
    h.advance(5 * MIN)
    h.fire()
    expect(h.store.getSnapshot().shown).toBe(true)
  })

  it('reads the config on every event, so a settings change applies without a restart', () => {
    const h = setup(cfg({ timeoutMs: 10 * MIN }))
    h.store.start()
    h.advance(5 * MIN)
    h.fire()
    expect(h.store.getSnapshot().shown).toBe(false)
    h.setConfig(cfg({ timeoutMs: 5 * MIN }))
    h.fire()
    expect(h.store.getSnapshot().shown).toBe(true)
  })

  it('a suspended interval delays the overlay but a foreground event catches up at once', () => {
    const h = setup()
    h.store.start()
    h.store.dispatch('background')
    h.advance(60 * MIN) // no tick fires at all
    h.store.dispatch('foreground')
    expect(h.store.getSnapshot().shown).toBe(false)
    h.advance(5 * MIN)
    h.fire()
    expect(h.store.getSnapshot().shown).toBe(true)
  })

  it('start is idempotent and stop clears the interval', () => {
    const h = setup()
    h.store.start()
    h.store.start()
    h.store.stop()
    h.store.stop()
    expect(h.cleared()).toBe(1)
  })

  it('preview and dismiss through the store', () => {
    const h = setup(cfg({ timeoutMs: null }))
    h.store.dispatch('preview')
    expect(h.store.getSnapshot()).toEqual({ shown: true, previewing: true, keepAwake: false })
    h.store.dispatch('dismiss')
    expect(h.store.getSnapshot()).toEqual({ shown: false, previewing: false, keepAwake: false })
  })
})
