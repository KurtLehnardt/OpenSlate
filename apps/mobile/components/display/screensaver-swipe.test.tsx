// @vitest-environment jsdom
/**
 * One swipe on the screensaver, followed frame by frame: the real overlay, slideshow store and photo layers, with
 * animations that take their time and photos that take a moment to load (as on the wall iPad). Each frame notes how
 * much of the picture every photo has, so a photo that jumps in or out shows up as a big step between two frames.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createElement, useEffect } from 'react'
import { SCREENSAVER_DEFAULTS, type ScreensaverSettings } from '../../lib/screensaver/settings'
import type { PlaylistEntry } from '../../lib/screensaver/playlist'
import { byTestId, mount } from '../testing/mount'
import { livePlayers as live, players, resetPlayers } from '../testing/expo-video-mock'
import { touch } from '../testing/rn-touch'
import { layerOrder, pictureShares } from '../testing/timed-animated'

const FRAME = 16
const FADE = 1200
const INTERVAL = 20_000
/** How long a photo takes to load and decode in the hidden layer. */
const LOAD = 300

const state = vi.hoisted(() => ({ entries: [] as unknown[], load: {} as Record<string, number> }))

vi.mock('react-native', async () => {
  const { reactNativeMock } = await import('../testing/rn-dom-mock')
  const { timedAnimated } = await import('../testing/timed-animated')
  return { ...reactNativeMock, Animated: { ...reactNativeMock.Animated, ...timedAnimated } }
})
vi.mock('react-native-safe-area-context', async () => ({ SafeAreaInsetsContext: (await import('react')).createContext(null) }))
vi.mock('@expo/vector-icons', () => ({ Ionicons: () => null }))
vi.mock('expo-status-bar', () => ({ setStatusBarHidden: () => {} }))
vi.mock('expo-video', async () => ({
  ...(await import('../testing/expo-video-mock')),
  VideoView: ({ player }: { player: { source: { uri: string } } }) => createElement('i', { 'data-picture': nameOf(player.source.uri) }),
}))
/** Like the native image: it loads when its source changes, and only then (a re-render with the same source reports nothing). */
vi.mock('expo-image', () => ({
  Image: ({ source, onLoad }: { source: { uri: string }; onLoad: (e: { source: { url: string } }) => void }) => {
    useEffect(() => {
      const t = setTimeout(() => onLoad({ source: { url: source.uri } }), state.load[nameOf(source.uri)] ?? LOAD)
      return () => clearTimeout(t)
    }, [source.uri])
    return createElement('i', { 'data-picture': nameOf(source.uri) })
  },
}))
vi.mock('../../theme', () => ({
  MIN_TAP_TARGET: 44,
  useAppTheme: () => ({ colors: new Proxy({}, { get: (_t, k) => String(k) }) }),
}))
vi.mock('../../hooks/useReduceMotion', () => ({
  useReduceMotion: () => false,
  useReduceMotionState: () => ({ reduceMotion: false, ready: true }),
}))
vi.mock('../../hooks/useAppActive', () => ({ useAppActive: () => true }))
vi.mock('../../hooks/useScreensaverPlaylist', () => ({ useScreensaverPlaylist: () => ({ entries: state.entries, arrange: inOrder, loading: false }) }))
vi.mock('../../lib/media-files', () => ({ mediaFileUri: (name: string) => `file:///photos/${name}` }))
vi.mock('../../lib/photos-library/native', () => ({ libraryPort: {} }))
vi.mock('./ScreensaverCountdown', () => ({ ScreensaverCountdown: () => null }))
// The band is off here; it has its own test, today-band.test.tsx.
vi.mock('./TodayBand', () => ({ NO_BAND: { lift: 0, spoken: null }, TodayBand: () => null }))

const inOrder = (list: unknown) => list
const nameOf = (uri: string) => uri.split('/').pop()!.split('.')[0]

const { Screensaver } = await import('./Screensaver')

const photo = (id: string): PlaylistEntry => ({ id, fileName: `${id}.jpg`, caption: id, kind: 'photo', durationSeconds: null })
const video = (id: string): PlaylistEntry => ({ id, fileName: `${id}.mov`, caption: id, kind: 'video', durationSeconds: 60 })

type Frame = Record<string, number>

function show(entries: PlaylistEntry[], over: Partial<ScreensaverSettings> = {}) {
  state.entries = entries
  const settings: ScreensaverSettings = { ...SCREENSAVER_DEFAULTS, enabled: true, source: 'photos', intervalSeconds: INTERVAL / 1000, showCaption: true, ...over }
  const element = () => createElement(Screensaver, { visible: true, tz: 'UTC', settings, onDismiss: () => {}, onDismissed: () => {} })
  const m = mount(element())
  const frames: Frame[] = []
  const picture = () => pictureShares(byTestId(m.host, 'slideshow-layers')!)
  const surface = () => byTestId(m.host, 'screensaver-overlay')!
  const saver = {
    picture,
    frames,
    order: () => layerOrder(byTestId(m.host, 'slideshow-layers')!),
    /** Lets time pass, one frame at a time, noting each picture. */
    run(ms: number) {
      for (let t = 0; t < ms; t += FRAME) {
        m.act(() => void vi.advanceTimersByTime(FRAME))
        frames.push(picture())
      }
    },
    /** The photo the slideshow is on, whatever the layers show. */
    chosen: () => byTestId(m.host, 'screensaver-caption')?.textContent ?? null,
    down: () => m.act(() => touch(surface(), 'touchstart', 600, 400)),
    up: (dx: number) => m.act(() => touch(surface(), 'touchend', 600 + dx, 400)),
    /** A swipe of 100 ms. */
    swipe(to: 'next' | 'previous') {
      saver.down()
      saver.run(100)
      saver.up(to === 'next' ? -200 : 200)
      frames.push(picture())
    },
    ready: (id: string) => m.act(() => players.filter((p) => !p.released && nameOf((p.source as { uri: string }).uri) === id).forEach((p) => p.emit('statusChange', { status: 'readyToPlay' }))),
    readyAll: () => m.act(() => live().forEach((p) => p.emit('statusChange', { status: 'readyToPlay' }))),
    endAll: () => m.act(() => live().forEach((p) => p.emit('playToEnd'))),
    unmount: m.unmount,
    playlist(next: PlaylistEntry[]) {
      state.entries = next
      m.rerender(element())
      frames.push(picture())
    },
  }
  // The first photo loads and fades in, the second one loads behind it.
  saver.run(LOAD + FADE + LOAD + 200)
  return saver
}

/** The biggest change of any one photo's share between two frames. */
function biggestStep(frames: Frame[]): number {
  let max = 0
  for (let i = 1; i < frames.length; i++) {
    for (const id of new Set([...Object.keys(frames[i - 1]), ...Object.keys(frames[i])])) {
      max = Math.max(max, Math.abs((frames[i][id] ?? 0) - (frames[i - 1][id] ?? 0)))
    }
  }
  return max
}

/** The photos that filled the screen, in order. */
function filled(frames: Frame[]): string[] {
  const out: string[] = []
  for (const f of frames) {
    const id = Object.keys(f).find((k) => f[k] > 0.999)
    if (id && out[out.length - 1] !== id) out.push(id)
  }
  return out
}

/** A tenth of the picture in one frame is a jump; the fastest fade here moves less than that. */
const SMOOTH = 0.1

beforeEach(() => {
  vi.useFakeTimers()
  resetPlayers()
  state.load = {}
})
afterEach(() => {
  document.body.innerHTML = ''
  vi.useRealTimers()
})

describe('a swipe while the photo is still changing', () => {
  it('a swipe on a photo at rest fades to the next one, and nothing jumps', () => {
    const s = show([photo('a'), photo('b'), photo('c')])
    s.swipe('next')
    s.run(3000)
    expect(filled(s.frames)).toEqual(['a', 'b'])
    expect(biggestStep(s.frames)).toBeLessThan(SMOOTH)
  })

  it('a second swipe during the fade does not throw the half-shown photo off the screen', () => {
    const s = show([photo('a'), photo('b'), photo('c'), photo('d')])
    s.swipe('next')
    s.run(600)
    expect(s.picture().b).toBeGreaterThan(0.3)
    s.swipe('next')
    s.run(4000)
    expect(filled(s.frames)).toEqual(['a', 'b', 'c'])
    expect(biggestStep(s.frames)).toBeLessThan(SMOOTH)
  })

  it('a swipe just after the photo changed by itself is one photo on from the new one, without a jump back', () => {
    const s = show([photo('a'), photo('b'), photo('c'), photo('d')])
    while (s.chosen() === 'a') s.run(FRAME)
    s.run(600)
    s.swipe('next')
    s.run(4000)
    expect(filled(s.frames)).toEqual(['a', 'b', 'c'])
    expect(biggestStep(s.frames)).toBeLessThan(SMOOTH)
  })

  it('a swipe back during the fade brings the old photo back, without a jump', () => {
    const s = show([photo('a'), photo('b'), photo('c')])
    s.swipe('next')
    s.run(600)
    s.swipe('previous')
    s.run(4000)
    expect(s.picture()).toEqual({ a: 1 })
    expect(biggestStep(s.frames)).toBeLessThan(SMOOTH)
  })

  it('three fast swipes end on the third photo from here, and the fade in progress is finished quickly', () => {
    const s = show([photo('a'), photo('b'), photo('c'), photo('d'), photo('e')])
    for (let i = 0; i < 3; i++) {
      s.swipe('next')
      s.run(100)
    }
    s.run(3000)
    expect(s.picture()).toEqual({ d: 1 })
    expect(biggestStep(s.frames)).toBeLessThan(SMOOTH)
  })
})

describe('the end of a fade', () => {
  it('the old photo is never put above the new one: its opacity and the order may reach the screen in different frames', () => {
    const s = show([photo('a'), photo('b')])
    s.swipe('next')
    s.run(600)
    expect(s.order()).toEqual(['b', 'a'])
    s.run(2000)
    expect(s.picture()).toEqual({ b: 1 })
    expect(s.order()).toEqual(['b', 'a'])
  })
})

describe('the timer and the finger', () => {
  it('the photo does not change by itself under a finger, so one swipe is one photo', () => {
    const s = show([photo('a'), photo('b'), photo('c'), photo('d')])
    // The change is due while the finger is on the glass.
    while (s.frames.length * FRAME < INTERVAL - 60) s.run(FRAME)
    expect(s.chosen()).toBe('a')
    s.swipe('next')
    expect(s.chosen()).toBe('b')
    s.run(4000)
    expect(filled(s.frames)).toEqual(['a', 'b'])
  })

  it('after a swipe the photo stays its full time', () => {
    const s = show([photo('a'), photo('b'), photo('c')])
    s.run(10_000)
    s.swipe('next')
    s.run(INTERVAL - 200)
    expect(s.chosen()).toBe('b')
    s.run(400)
    expect(s.chosen()).toBe('c')
  })
})

describe('a playlist of two', () => {
  it('goes on changing: the photo that is already behind fades in again', () => {
    const s = show([photo('a'), photo('b')])
    s.swipe('next')
    s.run(3000)
    expect(s.picture()).toEqual({ b: 1 })
    s.swipe('next')
    s.run(3000)
    expect(s.picture()).toEqual({ a: 1 })
    s.swipe('previous')
    s.run(3000)
    expect(s.picture()).toEqual({ b: 1 })
  })
})

describe('the playlist is built again', () => {
  it('during a fade: the picture goes on, and the next photo follows from it', () => {
    const list = ['a', 'b', 'c', 'd']
    const s = show(list.map(photo))
    s.swipe('next')
    s.run(600)
    s.playlist(['new', ...list].map(photo))
    s.run(3000)
    expect(s.picture()).toEqual({ b: 1 })
    s.swipe('next')
    s.run(3000)
    expect(filled(s.frames)).toEqual(['a', 'b', 'c'])
    expect(biggestStep(s.frames)).toBeLessThan(SMOOTH)
  })
})

describe('photo to video and back', () => {
  it('a swipe from a video to a photo never shows the photo from before the video', () => {
    const s = show([photo('a'), video('v'), photo('b')])
    s.swipe('next')
    s.ready('v')
    s.run(3000)
    expect(s.picture()).toEqual({ v: 1 })
    const from = s.frames.length
    s.swipe('next')
    s.run(3000)
    expect(s.picture()).toEqual({ b: 1 })
    expect(Math.max(...s.frames.slice(from).map((f) => f.a ?? 0))).toBe(0)
    expect(biggestStep(s.frames)).toBeLessThan(SMOOTH)
  })

  it('a swipe back to the video while it fades out shows the whole video again', () => {
    const s = show([photo('a'), video('v'), photo('b')])
    s.swipe('next')
    s.ready('v')
    s.run(3000)
    s.swipe('next')
    s.run(600)
    s.swipe('previous')
    s.ready('v')
    s.run(2000)
    s.ready('v')
    s.run(2000)
    expect(s.picture()).toEqual({ v: 1 })
    expect(biggestStep(s.frames)).toBeLessThan(SMOOTH)
  })

  it('a video that comes back and is not ready yet does not count as covering: the photo after it still fades in', () => {
    const s = show([photo('a'), video('v'), photo('b')])
    s.swipe('next')
    s.ready('v')
    s.run(3000)
    s.swipe('next')
    s.run(3000)
    s.swipe('previous')
    s.run(500)
    s.swipe('previous')
    s.run(3000)
    expect(s.picture()).toEqual({ a: 1 })
    expect(biggestStep(s.frames)).toBeLessThan(SMOOTH)
  })

  it.each([200, 600, 1100, 1400])('a video that came after a video is seen again when it is swiped back to %i ms after it was left', (wait) => {
    const s = show([video('u'), video('v'), photo('b'), photo('c')])
    s.ready('u')
    s.run(3000)
    s.swipe('next')
    s.ready('v')
    s.run(3000)
    expect(s.picture()).toEqual({ v: 1 })
    const from = s.frames.length
    s.swipe('next')
    s.run(wait)
    s.swipe('previous')
    s.ready('v')
    s.run(1500)
    s.ready('v')
    s.run(3000)
    expect(s.picture()).toEqual({ v: 1 })
    expect(live().map((p) => p.playing)).toEqual([true])
    expect(biggestStep(s.frames.slice(from))).toBeLessThan(SMOOTH)
  })

  it('a video that is coming back and is left again halfway does not count as covering', () => {
    const s = show([photo('a'), video('v'), photo('b'), photo('c')])
    s.swipe('next')
    s.ready('v')
    s.run(3000)
    s.swipe('next')
    s.run(600)
    s.swipe('previous')
    s.ready('v')
    s.run(900)
    expect(s.picture().v).toBeGreaterThan(0.2)
    expect(s.picture().v).toBeLessThan(0.9)
    s.swipe('previous') // to a: b is still in front, and going back to that one is a cut (#581)
    s.run(3000)
    expect(s.picture()).toEqual({ a: 1 })
    expect(biggestStep(s.frames)).toBeLessThan(SMOOTH)
  })

  it('a video that is ready only after it was swiped away does not come up any more', () => {
    const s = show([photo('a'), video('v'), photo('b')])
    s.swipe('next')
    s.run(LOAD + 100) // the photo behind the video has loaded, the video has not
    s.swipe('next')
    s.run(300)
    s.ready('v')
    s.run(3000)
    expect(Math.max(...s.frames.map((f) => f.v ?? 0))).toBe(0)
    expect(s.picture()).toEqual({ b: 1 })
    expect(biggestStep(s.frames)).toBeLessThan(SMOOTH)
  })

  it('a swipe to a video during a fade between photos does not throw the half-shown photo off the screen', () => {
    const s = show([photo('a'), photo('b'), video('v'), photo('c')])
    s.swipe('next')
    s.run(600)
    s.swipe('next')
    s.run(2000)
    s.ready('v')
    s.run(3000)
    expect(filled(s.frames)).toEqual(['a', 'b', 'v'])
    expect(biggestStep(s.frames)).toBeLessThan(SMOOTH)
  })
})

/**
 * Random swipes, touches, video ends and playlist changes, the same ones in every run (the seeds are fixed). After a burst
 * the picture must settle on the slide the slideshow is on. With photos alone nothing may jump on the way; with videos
 * there are cuts by design (video to video), so there only the end is checked.
 */
describe('random play', () => {
  // 78 and 218 once ended with a video that played invisibly behind the photo it had been left for.
  const SEEDS = [...Array.from({ length: 24 }, (_, i) => i + 1), 78, 218]

  it.each(SEEDS)('settles on the slide asked for, and leaves nothing behind (seed %i)', (seed) => {
    let x = seed * 7919
    const random = () => (x = (x * 1103515245 + 12345) % 2147483648) / 2147483648
    const pick = <T,>(from: readonly T[]) => from[Math.floor(random() * from.length)]
    const withVideos = seed % 2 === 0
    const ids = ['a', 'b', 'c', 'd', 'e'].slice(0, 2 + Math.floor(random() * 4))
    let list = ids.map((id) => (withVideos && random() < 0.35 ? video(`v${id}`) : photo(id)))
    for (const id of ids) state.load[id] = pick([50, 300, 900, 2500])
    const s = show(list)
    const log: string[] = []
    for (let i = 0; i < 25; i++) {
      const q = random()
      if (q < 0.3) s.swipe('next')
      else if (q < 0.5) s.swipe('previous')
      else if (q < 0.62) s.readyAll()
      else if (q < 0.68) s.endAll()
      else if (q < 0.72) s.down()
      else if (q < 0.76 && list.length > 2) s.playlist((list = random() < 0.5 ? list.slice(1) : [...list.slice(1), list[0]]))
      const wait = pick([30, 150, 400, 900, 1300, 4000])
      s.run(wait)
      log.push(`${q.toFixed(2)}/${wait}`)
      if (random() >= 0.25) continue
      let settled = false
      for (let w = 0; w < 24 && !settled; w++) {
        s.run(480)
        s.readyAll()
        settled = (s.picture()[s.chosen()!] ?? 0) > 0.999
      }
      expect(settled, `wants ${s.chosen()}, shows ${JSON.stringify(s.picture())} after ${log.join(' ')}`).toBe(true)
    }
    if (!withVideos) expect(biggestStep(s.frames.slice(Math.ceil((LOAD + FADE + LOAD + 200) / FRAME))), log.join(' ')).toBeLessThan(SMOOTH)
    s.unmount()
    expect(vi.getTimerCount()).toBe(0)
    expect(live()).toHaveLength(0)
  })
})
