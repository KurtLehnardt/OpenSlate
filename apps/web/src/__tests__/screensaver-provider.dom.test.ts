// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { createElement, act } from 'react'
import { createRoot, type Root } from 'react-dom/client'

vi.mock('@/lib/hooks/use-sleep-mode', () => ({
  useSleepMode: () => ({ isSleepTime: false, sleepStart: '', sleepEnd: '', manualWake: false, dismiss: () => {} }),
}))

import { HouseholdProvider } from '@/components/providers/household-provider'
import { ScreensaverProvider, useScreensaverContext, type UseScreensaverReturn } from '@/lib/hooks/use-screensaver'
import { Screensaver } from '@/components/screensaver/screensaver'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

const SECOND = 1000
const MINUTE = 60 * SECOND

function photo(id: string, v = '1') {
  return {
    id,
    type: 'photo',
    url: `https://x/${id}?v=${v}`,
    original_url: `https://x/${id}?o=${v}`,
    thumbnail_url: `https://x/${id}?t=${v}`,
    created_at: '2026-01-01T00:00:00Z',
  }
}

let ctx: UseScreensaverReturn
let root: Root
let container: HTMLDivElement
let photosResponse: ReturnType<typeof photo>[]
let settingsResponse: Record<string, unknown>
let fetchMock: ReturnType<typeof vi.fn>

function Probe() {
  ctx = useScreensaverContext()
  return null
}

async function mount(settings: Record<string, unknown>, withScreensaver = false) {
  // The database holds what the page was rendered with unless a test changes it.
  settingsResponse = settings
  const household = {
    id: 'h1',
    name: 'Home',
    timezone: 'America/Chicago',
    sleep_start: null,
    sleep_end: null,
    settings,
  }
  const children = [createElement(Probe, { key: 'p' })]
  if (withScreensaver) children.push(createElement(Screensaver, { key: 's' }))
  await act(async () => {
    root.render(
      createElement(
        HouseholdProvider,
        { household, currentMember: {}, members: [], allHouseholds: [] } as never,
        createElement(ScreensaverProvider, null, ...children)
      )
    )
  })
}

async function advance(ms: number) {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms)
  })
}

function touch() {
  return act(async () => {
    window.dispatchEvent(new Event('touchstart'))
  })
}

beforeEach(() => {
  vi.useFakeTimers()
  vi.setSystemTime(new Date('2026-01-01T12:00:00Z'))
  photosResponse = [photo('a'), photo('b')]
  settingsResponse = { screensaver_idle_timeout: MINUTE }
  fetchMock = vi.fn(async () => ({
    ok: true,
    json: async () => ({ settings: settingsResponse, photos: photosResponse }),
  }))
  vi.stubGlobal('fetch', fetchMock)
  container = document.createElement('div')
  document.body.appendChild(container)
  root = createRoot(container)
})

afterEach(async () => {
  await act(async () => root.unmount())
  container.remove()
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe('screensaver provider -- idle start', () => {
  it('starts after the configured timeout, dismisses on touch, starts again', async () => {
    await mount({ screensaver_idle_timeout: MINUTE })
    await advance(59 * SECOND)
    expect(ctx.isActive).toBe(false)
    await advance(2 * SECOND)
    expect(ctx.isActive).toBe(true)

    await touch()
    expect(ctx.isActive).toBe(false)

    await advance(59 * SECOND)
    expect(ctx.isActive).toBe(false)
    await advance(2 * SECOND)
    expect(ctx.isActive).toBe(true)
  })

  it('does not start when the timeout is Never (0)', async () => {
    await mount({ screensaver_idle_timeout: 0 })
    await advance(60 * MINUTE)
    expect(ctx.isActive).toBe(false)
    expect(ctx.idleTimeoutMs).toBeNull()
  })

  it('uses the 5 minute default when the setting is missing', async () => {
    settingsResponse = {}
    await mount({})
    await advance(4 * MINUTE)
    expect(ctx.isActive).toBe(false)
    await advance(MINUTE + 2 * SECOND)
    expect(ctx.isActive).toBe(true)
  })
})

describe('screensaver provider -- preview then dismiss (regression)', () => {
  it('a real idle period still starts after Preview is dismissed', async () => {
    await mount({ screensaver_idle_timeout: MINUTE })

    await act(async () => ctx.preview())
    expect(ctx.isActive).toBe(true)
    await act(async () => ctx.dismiss())
    expect(ctx.isActive).toBe(false)

    await advance(59 * SECOND)
    expect(ctx.isActive).toBe(false)
    await advance(2 * SECOND)
    expect(ctx.isActive).toBe(true)
  })

  it('still starts 10 minutes after a dismissed Preview, not only the first time', async () => {
    await mount({ screensaver_idle_timeout: MINUTE })
    await act(async () => ctx.preview())
    await act(async () => ctx.dismiss())
    await advance(10 * MINUTE)
    expect(ctx.isActive).toBe(true)
    await touch()
    expect(ctx.isActive).toBe(false)
    await advance(2 * MINUTE)
    expect(ctx.isActive).toBe(true)
  })

  it('a touch on a Preview (not idle) dismisses via dismiss() and restarts the countdown', async () => {
    await mount({ screensaver_idle_timeout: MINUTE })
    await advance(30 * SECOND)
    await act(async () => ctx.preview())
    await act(async () => ctx.dismiss())
    await advance(45 * SECOND) // would have gone idle at 60s since page load if the countdown were not reset
    expect(ctx.isActive).toBe(false)
    await advance(20 * SECOND)
    expect(ctx.isActive).toBe(true)
  })
})

describe('screensaver provider -- settings changes', () => {
  it('applySettings changes the live timeout without a reload or a restart', async () => {
    await mount({ screensaver_idle_timeout: 5 * MINUTE })
    await advance(30 * SECOND)
    await act(async () => ctx.applySettings({ screensaver_idle_timeout: MINUTE }))
    expect(ctx.isActive).toBe(false)
    await advance(31 * SECOND)
    expect(ctx.isActive).toBe(true)
  })

  it('exposes the effective settings', async () => {
    await mount({ screensaver_idle_timeout: 2 * MINUTE, screensaver_transition: 'slide' })
    expect(ctx.settings.screensaver_idle_timeout).toBe(2 * MINUTE)
    expect(ctx.settings.screensaver_transition).toBe('slide')
    await act(async () => ctx.applySettings({ screensaver_idle_timeout: MINUTE }))
    expect(ctx.settings.screensaver_idle_timeout).toBe(MINUTE)
  })

  it('polls settings through GET /api/screensaver, not a server action', async () => {
    await mount({ screensaver_idle_timeout: 5 * MINUTE })
    settingsResponse = { screensaver_idle_timeout: MINUTE }
    await advance(5 * MINUTE + SECOND)
    const urls = fetchMock.mock.calls.map((c) => String(c[0]))
    expect(urls.length).toBeGreaterThan(1)
    expect(urls.every((u) => u.startsWith('/api/screensaver?householdId=h1'))).toBe(true)
    expect(ctx.settings.screensaver_idle_timeout).toBe(MINUTE)
  })

  it('a poll that started before a local save cannot overwrite it', async () => {
    await mount({ screensaver_idle_timeout: 5 * MINUTE })
    let release!: () => void
    const gate = new Promise<void>((r) => { release = r })
    fetchMock.mockImplementation(async () => {
      await gate
      return { ok: true, json: async () => ({ settings: { screensaver_idle_timeout: 30 * MINUTE } }) }
    })
    await advance(5 * MINUTE) // poll starts and hangs
    await act(async () => ctx.applySettings({ screensaver_idle_timeout: 2 * MINUTE }))
    await act(async () => { release(); await Promise.resolve() })
    await advance(0)
    expect(ctx.settings.screensaver_idle_timeout).toBe(2 * MINUTE)
  })

  it('keeps working when a poll fails', async () => {
    await mount({ screensaver_idle_timeout: MINUTE })
    fetchMock.mockRejectedValue(new Error('offline'))
    await advance(6 * MINUTE)
    expect(ctx.isActive).toBe(true)
  })
})

describe('screensaver provider -- photo list refresh', () => {
  it('loads photos on mount', async () => {
    await mount({ screensaver_idle_timeout: MINUTE })
    expect(ctx.photos.map((p) => p.id).sort()).toEqual(['a', 'b'])
  })

  it('replaces the list when photos were added or deleted and the screensaver is off', async () => {
    await mount({ screensaver_idle_timeout: 2 * 60 * MINUTE, screensaver_photo_order: 'newest' })
    photosResponse = [photo('b', '2'), photo('c', '2')] // a deleted, c added
    await advance(36 * MINUTE)
    expect(ctx.photos.map((p) => p.id).sort()).toEqual(['b', 'c'])
  })

  it('merges fresh URLs into the same set without reordering', async () => {
    await mount({ screensaver_idle_timeout: 2 * 60 * MINUTE, screensaver_photo_order: 'newest' })
    const before = ctx.photos.map((p) => p.id)
    photosResponse = [photo('b', '2'), photo('a', '2')]
    await advance(36 * MINUTE)
    expect(ctx.photos.map((p) => p.id)).toEqual(before)
    expect(ctx.photos.every((p) => p.url.endsWith('v=2'))).toBe(true)
  })

  it('does not swap URLs under a visible screensaver until they are near expiry', async () => {
    await mount({ screensaver_idle_timeout: MINUTE })
    await advance(2 * MINUTE)
    expect(ctx.isActive).toBe(true)
    fetchMock.mockClear()
    photosResponse = [photo('a', '2'), photo('b', '2')]
    await advance(20 * MINUTE) // 22 minutes since fetch: stale for an idle page, fine while showing
    const photoFetches = fetchMock.mock.calls.filter((c) => String(c[0]).includes('photos=1'))
    expect(photoFetches.length).toBe(0)
    await advance(30 * MINUTE) // past the 50 minute hard limit
    expect(ctx.photos.every((p) => p.url.endsWith('v=2'))).toBe(true)
  })

  it('applies a changed photo set once the screensaver goes away', async () => {
    await mount({ screensaver_idle_timeout: MINUTE })
    await advance(2 * MINUTE)
    expect(ctx.isActive).toBe(true)
    photosResponse = [photo('c', '2'), photo('d', '2')]
    await advance(52 * MINUTE) // hard refresh while showing: merge only
    expect(ctx.photos.map((p) => p.id).sort()).toEqual(['a', 'b'])
    await touch()
    await advance(0)
    expect(ctx.photos.map((p) => p.id).sort()).toEqual(['c', 'd'])
  })
})

describe('screensaver provider -- tap shield', () => {
  it('arms the shield when a tap dismisses the screensaver', async () => {
    await mount({ screensaver_idle_timeout: MINUTE })
    await advance(2 * MINUTE)
    expect(ctx.tapShieldUntil).toBe(0)
    await touch()
    expect(ctx.tapShieldUntil).toBeGreaterThan(Date.now())
  })

  it('renders a transparent shield for ~400ms after dismissal, then removes it', async () => {
    await mount({ screensaver_idle_timeout: MINUTE }, true)
    await advance(2 * MINUTE)
    expect(container.querySelector('[data-testid="screensaver-tap-shield"]')).toBeNull()
    await touch()
    expect(container.querySelector('[data-testid="screensaver-tap-shield"]')).not.toBeNull()
    await advance(300)
    expect(container.querySelector('[data-testid="screensaver-tap-shield"]')).not.toBeNull()
    await advance(200)
    expect(container.querySelector('[data-testid="screensaver-tap-shield"]')).toBeNull()
  })

  it('swallows a click that arrives during the shield window', async () => {
    await mount({ screensaver_idle_timeout: MINUTE }, true)
    await advance(2 * MINUTE)
    await touch()
    const below = vi.fn()
    document.body.addEventListener('click', below)
    await act(async () => { document.body.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true })) })
    expect(below).not.toHaveBeenCalled()
    await advance(500)
    await act(async () => { document.body.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true })) })
    expect(below).toHaveBeenCalledTimes(1)
    document.body.removeEventListener('click', below)
  })
})

describe('screensaver empty state and time format', () => {
  it('shows a clock and date fallback, not nothing, when there are no photos', async () => {
    photosResponse = []
    await mount({ screensaver_idle_timeout: MINUTE }, true)
    await advance(2 * MINUTE)
    const empty = container.querySelector('[data-testid="screensaver-empty-state"]')
    expect(empty).not.toBeNull()
    expect(empty!.textContent).toMatch(/\d{1,2}:\d{2}/)
  })

  it('uses the household 24h time format', async () => {
    photosResponse = []
    await mount({ screensaver_idle_timeout: MINUTE, time_format: '24h' }, true)
    await advance(2 * MINUTE)
    const text = container.querySelector('[data-testid="screensaver-empty-state"]')!.textContent!
    expect(text).not.toMatch(/\b(AM|PM)\b/)
    expect(text).toMatch(/\d{2}:\d{2}/)
  })
})
