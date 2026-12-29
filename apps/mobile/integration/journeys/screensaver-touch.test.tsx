/**
 * Touches while the screensaver or the dark sleep screen is up, in the real app: the real root touch listener
 * (ScreensaverProvider) around the real overlays. A swipe changes the slide and a tap on mute toggles the sound,
 * and neither closes the screensaver; a plain tap closes it; a tap wakes the dark screen; a touch on the app
 * restarts the idle countdown. The screensaver starts after 5 minutes (its default).
 */
import { act } from 'react'
import { describe, expect, it } from 'vitest'
import { touch } from '../../components/testing/rn-touch'
import { patchScreensaverSettings } from '../../lib/screensaver/persist'
import { patchSleepSettings } from '../../lib/screensaver/sleep-persist'
import { renderApp, type App } from '../harness/app'
import { fakeFs } from '../harness/files'
import { seedHousehold, type SeedFn } from '../harness/seed'

const MINUTE = 60_000

/** Two videos in an album, newest first, told apart by their captions; the screensaver plays them in that order. */
const seedSlideshow: SeedFn = async (ctx) => {
  await seedHousehold(ctx)
  const { repos, driver } = ctx
  const { id: household_id } = (await repos.households.get())!
  const album = await repos.albums.create({ household_id, title: 'Summer' })
  for (const [file_name, caption, taken_at] of [
    ['first.mov', 'First clip', '2026-07-02T12:00:00.000Z'],
    ['second.mov', 'Second clip', '2026-07-01T12:00:00.000Z'],
  ]) {
    await repos.media.create({ household_id, album_id: album.id, type: 'video', file_name, caption, width: 4, height: 3, duration_seconds: 9, taken_at })
    // A slide whose file is missing is skipped.
    fakeFs().files.set(`/docs/photos/${file_name}`, 1)
  }
  await patchScreensaverSettings(driver, { enabled: true, source: 'photos', albumMode: 'chosen', albumIds: [album.id], shuffle: false, showCaption: true })
}

const saverUp = (app: App) => app.screen.queryByTestId('screensaver-overlay') !== null
const asleep = (app: App) => app.screen.queryByTestId('sleep-overlay') !== null
const caption = (app: App) => app.screen.getByTestId('screensaver-caption').textContent

/** One half of a touch, as its own native event: React renders before the next one. */
async function finger(app: App, el: HTMLElement, type: 'touchstart' | 'touchend', x: number, y: number) {
  await act(async () => touch(el, type, x, y))
  await app.waitForIdle()
}

/** A finger down on `el` at (600, 400) and up `dx` points to the side. The element must survive the finger going down. */
async function drag(app: App, el: HTMLElement, dx: number) {
  await finger(app, el, 'touchstart', 600, 400)
  expect(el.isConnected, 'the touched view is still on screen with the finger down').toBe(true)
  await finger(app, el, 'touchend', 600 + dx, 400)
}

/** A tap on a button: finger down, finger up, then the press. */
async function tapButton(app: App, label: string) {
  const el = app.screen.getByLabel(label)
  await drag(app, el, 0)
  await act(async () => el.click())
  await app.waitForIdle()
}

describe('the screensaver with videos', () => {
  async function upWithVideos() {
    const app = await renderApp({ seed: seedSlideshow })
    await app.advance(5 * MINUTE + 2_000)
    expect(saverUp(app)).toBe(true)
    return app
  }
  const surface = (app: App) => app.screen.getByTestId('screensaver-overlay')

  it('a swipe to either side changes the slide and keeps the screensaver', async () => {
    const app = await upWithVideos()
    expect(caption(app)).toBe('First clip')

    await drag(app, surface(app), -200)
    expect(saverUp(app)).toBe(true)
    expect(caption(app)).toBe('Second clip')

    await drag(app, surface(app), 200)
    expect(saverUp(app)).toBe(true)
    expect(caption(app)).toBe('First clip')
  })

  it('a tap on mute turns the sound on and off and keeps the screensaver', async () => {
    const app = await upWithVideos()

    await tapButton(app, 'Unmute video')
    expect(saverUp(app)).toBe(true)
    expect(app.screen.getByTestId('screensaver-mute-toggle').getAttribute('aria-label')).toBe('Mute video')

    await tapButton(app, 'Mute video')
    expect(saverUp(app)).toBe(true)
    expect(app.screen.getByTestId('screensaver-mute-toggle').getAttribute('aria-label')).toBe('Unmute video')
  })

  it('a plain tap closes it when the finger comes up, and the idle countdown starts again', async () => {
    const app = await upWithVideos()

    await drag(app, surface(app), 0)
    expect(saverUp(app)).toBe(false)

    await app.advance(5 * MINUTE - 2_000)
    expect(saverUp(app)).toBe(false)
    await app.advance(4_000)
    expect(saverUp(app)).toBe(true)
  })
})

it('a touch on the app restarts the idle countdown', async () => {
  const app = await renderApp({ seed: seedSlideshow })
  await app.advance(4 * MINUTE)
  await app.press('Lists tab')
  await app.advance(4 * MINUTE)
  expect(saverUp(app)).toBe(false)
  await app.advance(MINUTE + 2_000)
  expect(saverUp(app)).toBe(true)
})

it('a tap wakes the dark sleep screen when the finger comes up, and nothing below is pressed', async () => {
  const app = await renderApp({
    now: '2026-12-01T21:59:00',
    seed: async (ctx) => {
      await seedHousehold(ctx)
      await patchSleepSettings(ctx.driver, { enabled: true, bedtime: '22:00', wakeTime: '06:00' })
    },
  })
  const before = app.route().pathname
  await app.advance(2 * MINUTE)
  expect(asleep(app)).toBe(true)

  await drag(app, app.screen.getByTestId('sleep-overlay'), 0)
  expect(asleep(app)).toBe(false)
  expect(app.route().pathname).toBe(before)
  // Awake for the screensaver's idle time, not dark again at once.
  await app.advance(4 * MINUTE)
  expect(asleep(app)).toBe(false)
  await app.advance(2 * MINUTE)
  expect(asleep(app)).toBe(true)
})
