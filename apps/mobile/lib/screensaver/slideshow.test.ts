import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { PlaylistEntry } from './playlist'
import { MIN_INTERVAL_MS, createSlideshow, type Slideshow } from './slideshow'

const entry = (id: string, caption: string | null = null): PlaylistEntry => ({ id, fileName: `${id}.jpg`, caption })
const list = (...ids: string[]) => ids.map((i) => entry(i))

let missing: Set<string>
const resolveUri = (e: PlaylistEntry) => (missing.has(e.id) ? null : `file:///${e.fileName}`)
const make = (intervalMs = 10_000): Slideshow => createSlideshow({ resolveUri }, intervalMs)
const cur = (s: Slideshow) => s.getSnapshot().current?.id ?? null
const nxt = (s: Slideshow) => s.getSnapshot().next?.id ?? null

beforeEach(() => {
  vi.useFakeTimers()
  missing = new Set()
})
afterEach(() => {
  vi.useRealTimers()
})

describe('interval', () => {
  it('shows the first photo, prepares the second, and advances every interval', () => {
    const s = make(10_000)
    s.setEntries(list('a', 'b', 'c'))
    s.start()
    expect([cur(s), nxt(s)]).toEqual(['a', 'b'])
    vi.advanceTimersByTime(9_999)
    expect(cur(s)).toBe('a')
    vi.advanceTimersByTime(1)
    expect([cur(s), nxt(s)]).toEqual(['b', 'c'])
    vi.advanceTimersByTime(10_000)
    expect([cur(s), nxt(s)]).toEqual(['c', 'a'])
    vi.advanceTimersByTime(10_000)
    expect(cur(s)).toBe('a')
  })

  it('a changed interval applies from the next photo on', () => {
    const s = make(10_000)
    s.setEntries(list('a', 'b', 'c'))
    s.start()
    s.setIntervalMs(60_000)
    vi.advanceTimersByTime(59_999)
    expect(cur(s)).toBe('a')
    vi.advanceTimersByTime(1)
    expect(cur(s)).toBe('b')
    vi.advanceTimersByTime(60_000)
    expect(cur(s)).toBe('c')
  })

  it('never goes below the minimum interval', () => {
    const s = make(0)
    s.setEntries(list('a', 'b'))
    s.start()
    vi.advanceTimersByTime(MIN_INTERVAL_MS - 1)
    expect(cur(s)).toBe('a')
    vi.advanceTimersByTime(1)
    expect(cur(s)).toBe('b')
  })

  it('does not advance before start, and stop ends it', () => {
    const s = make()
    s.setEntries(list('a', 'b'))
    vi.advanceTimersByTime(60_000)
    expect(cur(s)).toBe('a') // set, but the first photo is ready
    s.start()
    s.stop()
    expect(vi.getTimerCount()).toBe(0)
    vi.advanceTimersByTime(60_000)
    expect(cur(s)).toBe('a')
  })

  it('one photo stays up with no timer at all', () => {
    const s = make()
    s.setEntries(list('a'))
    s.start()
    expect([cur(s), nxt(s)]).toEqual(['a', null])
    expect(vi.getTimerCount()).toBe(0)
  })
})

describe('pause and resume (overlay hidden)', () => {
  it('pause stops the timer; resume gives the photo a full interval', () => {
    const s = make(10_000)
    s.setEntries(list('a', 'b', 'c'))
    s.start()
    vi.advanceTimersByTime(8_000)
    s.pause()
    expect(vi.getTimerCount()).toBe(0)
    vi.advanceTimersByTime(3_600_000)
    expect(cur(s)).toBe('a')
    s.resume()
    vi.advanceTimersByTime(9_999)
    expect(cur(s)).toBe('a')
    vi.advanceTimersByTime(1)
    expect(cur(s)).toBe('b')
  })

  it('resume without a pause, and a second pause, change nothing', () => {
    const s = make(10_000)
    s.setEntries(list('a', 'b'))
    s.start()
    s.resume()
    expect(vi.getTimerCount()).toBe(1)
    s.pause()
    s.pause()
    expect(vi.getTimerCount()).toBe(0)
  })

  it('a pause before start keeps it quiet until both start and resume', () => {
    const s = make(10_000)
    s.pause()
    s.setEntries(list('a', 'b'))
    s.start()
    expect(vi.getTimerCount()).toBe(0)
    s.resume()
    expect(vi.getTimerCount()).toBe(1)
  })
})

describe('missing files', () => {
  it('shows the next photo when the first file is missing', () => {
    missing.add('a')
    const s = make()
    s.setEntries(list('a', 'b', 'c'))
    s.start()
    expect([cur(s), nxt(s)]).toEqual(['b', 'c'])
  })

  it('skips a file that went missing while waiting', () => {
    const s = make(10_000)
    s.setEntries(list('a', 'b', 'c'))
    s.start()
    missing.add('b')
    vi.advanceTimersByTime(10_000)
    expect(cur(s)).toBe('c')
  })

  it('every file missing: nothing to show, no timer', () => {
    missing = new Set(['a', 'b'])
    const s = make()
    s.setEntries(list('a', 'b'))
    s.start()
    expect(s.getSnapshot()).toEqual({ current: null, next: null })
    expect(vi.getTimerCount()).toBe(0)
  })

  it('an empty playlist shows nothing', () => {
    const s = make()
    s.setEntries([])
    s.start()
    expect(cur(s)).toBeNull()
    expect(vi.getTimerCount()).toBe(0)
  })

  it('a photo that fails to decode is skipped at once and never picked again', () => {
    const s = make(10_000)
    s.setEntries(list('a', 'b', 'c'))
    s.start()
    s.reportFailed('a')
    expect([cur(s), nxt(s)]).toEqual(['b', 'c'])
    vi.advanceTimersByTime(10_000)
    expect([cur(s), nxt(s)]).toEqual(['c', 'b'])
    vi.advanceTimersByTime(10_000)
    expect(cur(s)).toBe('b')
  })

  it('a failed next photo is replaced without disturbing the current one or its timer', () => {
    const s = make(10_000)
    s.setEntries(list('a', 'b', 'c'))
    s.start()
    vi.advanceTimersByTime(4_000)
    s.reportFailed('b')
    expect([cur(s), nxt(s)]).toEqual(['a', 'c'])
    vi.advanceTimersByTime(6_000)
    expect(cur(s)).toBe('c')
  })

  it('failing the last playable photo falls back to the clock alone', () => {
    const s = make()
    s.setEntries(list('a'))
    s.start()
    s.reportFailed('a')
    expect(cur(s)).toBeNull()
  })

  it('ignores a failure for an id that is not in the playlist', () => {
    const s = make()
    s.setEntries(list('a', 'b'))
    s.start()
    const before = s.getSnapshot()
    s.reportFailed('zzz')
    expect(s.getSnapshot()).toBe(before)
  })
})

describe('the photo set changes while showing', () => {
  it('keeps the photo on screen when it is still there', () => {
    const s = make(10_000)
    s.setEntries(list('a', 'b', 'c'))
    s.start()
    vi.advanceTimersByTime(10_000) // on b
    s.setEntries(list('x', 'b', 'c', 'd'))
    expect([cur(s), nxt(s)]).toEqual(['b', 'c'])
  })

  it('moves on when the photo on screen was deleted', () => {
    const s = make(10_000)
    s.setEntries(list('a', 'b', 'c'))
    s.start()
    vi.advanceTimersByTime(10_000) // on b
    s.setEntries(list('a', 'c'))
    expect(cur(s)).toBe('c')
    expect(vi.getTimerCount()).toBe(1)
  })

  it('goes to the clock when every photo is deleted, and recovers when photos come back', () => {
    const s = make(10_000)
    s.setEntries(list('a', 'b'))
    s.start()
    s.setEntries([])
    expect(cur(s)).toBeNull()
    expect(vi.getTimerCount()).toBe(0)
    s.setEntries(list('n1', 'n2'))
    expect([cur(s), nxt(s)]).toEqual(['n1', 'n2'])
    vi.advanceTimersByTime(10_000)
    expect(cur(s)).toBe('n2')
  })

  it('an identical list does not notify or restart the timer', () => {
    const s = make(10_000)
    s.setEntries(list('a', 'b'))
    s.start()
    vi.advanceTimersByTime(7_000)
    const fn = vi.fn()
    s.subscribe(fn)
    s.setEntries(list('a', 'b'))
    expect(fn).not.toHaveBeenCalled()
    vi.advanceTimersByTime(3_000)
    expect(cur(s)).toBe('b')
  })

  it('a caption edit reaches the screen', () => {
    const s = make()
    s.setEntries([entry('a'), entry('b')])
    s.start()
    s.setEntries([entry('a', 'New caption'), entry('b')])
    expect(s.getSnapshot().current?.caption).toBe('New caption')
  })

  it('forgets failures of photos that are gone', () => {
    const s = make(10_000)
    s.setEntries(list('a', 'b', 'c'))
    s.start()
    s.reportFailed('a')
    s.setEntries(list('b', 'c'))
    s.setEntries(list('a', 'b', 'c')) // a returns (re-imported): it may play again
    const seen = new Set<string | null>()
    for (let i = 0; i < 3; i++) {
      seen.add(cur(s))
      vi.advanceTimersByTime(10_000)
    }
    expect(seen).toEqual(new Set(['a', 'b', 'c']))
  })
})

describe('subscribers', () => {
  it('notify on a change and stop after unsubscribe', () => {
    const s = make(10_000)
    const fn = vi.fn()
    const off = s.subscribe(fn)
    s.setEntries(list('a', 'b'))
    s.start()
    const n = fn.mock.calls.length
    expect(n).toBeGreaterThan(0)
    vi.advanceTimersByTime(10_000)
    expect(fn.mock.calls.length).toBe(n + 1)
    off()
    vi.advanceTimersByTime(10_000)
    expect(fn.mock.calls.length).toBe(n + 1)
  })
})

describe('long run (a wall iPad all night)', () => {
  it('eight hours at 10 s: one timer at most, the right photo each step, nothing left behind', () => {
    const photos = Array.from({ length: 500 }, (_, i) => entry(`p${i}`))
    const s = make(10_000)
    s.setEntries(photos)
    const listener = vi.fn()
    const off = s.subscribe(listener)
    s.start()
    const steps = (8 * 3600) / 10
    for (let i = 1; i <= steps; i++) {
      vi.advanceTimersByTime(10_000)
      expect(vi.getTimerCount()).toBe(1)
      expect(cur(s)).toBe(`p${i % 500}`)
      expect(nxt(s)).toBe(`p${(i + 1) % 500}`)
    }
    // One notification per advance: no extra renders.
    expect(listener.mock.calls.length).toBe(steps)
    s.stop()
    off()
    expect(vi.getTimerCount()).toBe(0)
  })

  it('survives churn: 200 pause/resume cycles, list edits and failures over simulated hours, still one timer', () => {
    const s = make(10_000)
    let photos = Array.from({ length: 50 }, (_, i) => entry(`p${i}`))
    s.setEntries(photos)
    s.start()
    for (let i = 0; i < 200; i++) {
      vi.advanceTimersByTime(25_000)
      if (i % 3 === 0) {
        s.pause()
        expect(vi.getTimerCount()).toBe(0)
        vi.advanceTimersByTime(600_000)
        s.resume()
      }
      if (i % 5 === 0) photos = photos.filter((_, j) => j !== i % photos.length).concat(entry(`n${i}`))
      s.setEntries(photos)
      if (i % 7 === 0 && cur(s)) s.reportFailed(cur(s) as string)
      expect(vi.getTimerCount()).toBeLessThanOrEqual(1)
      expect(cur(s)).not.toBeNull()
    }
    s.stop()
    expect(vi.getTimerCount()).toBe(0)
  })

  it('an interval change mid-run never leaves two timers', () => {
    const s = make(10_000)
    s.setEntries(list('a', 'b', 'c'))
    s.start()
    for (let i = 0; i < 50; i++) {
      s.setIntervalMs(i % 2 ? 10_000 : 60_000)
      vi.advanceTimersByTime(7_000)
      expect(vi.getTimerCount()).toBe(1)
    }
  })
})
