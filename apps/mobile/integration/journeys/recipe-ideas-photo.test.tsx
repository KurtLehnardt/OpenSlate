/**
 * Recipe ideas (docs/specs/recipe-ideas.md 13): journey 9, a photo of the fridge on "What can I make?". No build has a
 * reader yet, so the reader and its fact are stand-ins. The picker writes real files into the harness's file system.
 */
import { act } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { FakeSpeech } from '../../components/testing/fake-speech'
import type { FoundFoods, PhotoReader } from '../../lib/recipe-ideas/photo'
import { renderApp, type App } from '../harness/app'
import { fakeFs } from '../harness/files'
import { seedHousehold } from '../harness/seed'
import type { AppStateName } from '../harness/world'

const h = vi.hoisted(() => ({ reader: null as unknown, fact: true }))
const picker = vi.hoisted(() => ({ launchImageLibraryAsync: vi.fn(), launchCameraAsync: vi.fn(), requestCameraPermissionsAsync: vi.fn() }))
vi.mock('expo-image-picker', () => picker)
vi.mock('../../lib/recipe-ideas/photo-reader', () => ({ getPhotoReader: () => h.reader }))
vi.mock('../../lib/recipe-ideas/capabilities', async (actual) => {
  const real = await actual<typeof import('../../lib/recipe-ideas/capabilities')>()
  return { ...real, DEVICE_FACTS: { ...real.DEVICE_FACTS, get appleImage() { return h.fact } } }
})

const SETTINGS = JSON.stringify({ meal_plan: { exclude_ingredients: ['shellfish'] } })
const RECIPES: Array<[string, string[]]> = [
  ['Omelet', ['2 eggs', '1 cup spinach']],
  ['Shrimp eggs', ['2 eggs', '200 g shrimp']],
]
const FOLDER = '/caches/ImagePicker'

/** Answers each photo by hand, and sees which files were there when it was asked. */
class FakeReader implements PhotoReader {
  busyText = 'Looking at your photo on this device.'
  readonly calls: Array<{ uri: string; existed: boolean; signal: AbortSignal; answer: (f: FoundFoods) => void; fail: () => void }> = []
  read = (uri: string, signal: AbortSignal) =>
    new Promise<FoundFoods>((resolve, reject) => {
      this.calls.push({ uri, existed: fakeFs().files.has(uri), signal, answer: resolve, fail: () => reject(new Error('cannot read')) })
    })
}

let reader: FakeReader
/** The photos that the picker or the camera hands over next. */
let next: string[]
const copies = () => [...fakeFs().files.keys()].filter((f) => f.startsWith(FOLDER))
const pick = async () => {
  const assets = next.map((name) => ({ uri: `${FOLDER}/${name}` }))
  for (const { uri } of assets) fakeFs().files.set(uri, 1000)
  return assets.length > 0 ? { canceled: false, assets } : { canceled: true, assets: null }
}

beforeEach(() => {
  reader = new FakeReader()
  h.reader = reader
  h.fact = true
  next = ['shelf.jpg']
  picker.launchImageLibraryAsync.mockReset().mockImplementation(pick)
  picker.launchCameraAsync.mockReset().mockImplementation(pick)
  picker.requestCameraPermissionsAsync.mockReset().mockResolvedValue({ granted: true })
})

async function openScreen(pantry: string[] = [], speech?: FakeSpeech): Promise<App> {
  const app = await renderApp({
    natives: (w) => {
      if (speech) w.nativeModules.OpenSlateSpeech = speech
    },
    now: '2026-10-14T11:00:00',
    seed: async (ctx) => {
      await seedHousehold(ctx)
      const household_id = (await ctx.repos.households.get())!.id
      await ctx.driver.run('UPDATE households SET settings = ?', [SETTINGS])
      for (const [title, lines] of RECIPES) {
        const ingredients = lines.map((item) => ({ item, quantity: '', unit: '' }))
        await ctx.repos.recipes.create({ household_id, title, description: null, ingredients, instructions: [], tags: [], source: 'manual' })
      }
      for (const name of pantry) await ctx.repos.pantry.upsert({ household_id, name })
    },
  })
  await app.navigate('/recipe/ideas')
  return app
}
const answer = async (app: App, found: Partial<FoundFoods>, call = reader.calls.length - 1) => {
  await act(async () => reader.calls[call].answer({ sure: [], maybe: [], ...found }))
  await app.waitForIdle()
}
const appState = async (app: App, state: AppStateName) => {
  await act(async () => {
    app.natives.appState.current = state
    for (const listener of [...app.natives.appState.listeners]) listener(state)
  })
  await app.waitForIdle()
}
const labelled = (app: App, end: string) =>
  app.screen
    .buttons()
    .filter((l) => l.endsWith(end))
    .map((l) => l.slice(0, -end.length))
const chosen = (app: App) => labelled(app, ', chosen')
const maybe = (app: App) => labelled(app, ', maybe')

describe('journey 9: a photo of the fridge', () => {
  it('chips are corrected, the photo file is gone afterwards, the pantry is unchanged', async () => {
    const app = await openScreen(['Rice'])
    await app.press('Photo')
    expect(app.screen.text()).toContain('Open the door wide and take one photo per shelf.')
    expect(reader.calls).toEqual([])

    await app.press('Take a photo')
    expect(reader.calls).toMatchObject([{ uri: `${FOLDER}/shelf.jpg`, existed: true }])
    expect(app.screen.text()).toContain('Looking at your photo on this device.')
    expect(app.screen.queryByLabel('Choose a photo')).toBeNull()
    await answer(app, { sure: ['eggs', 'grapes', 'shrimp'], maybe: ['spinach', 'cream'] })

    expect(chosen(app)).toEqual(['eggs', 'grapes', 'shrimp'])
    expect(maybe(app)).toEqual(['spinach', 'cream'])
    expect(app.screen.text()).toContain('Is this right? Tap what is wrong. Add what is missing.')
    expect(app.screen.text()).toContain('A photo cannot show whether food is still good or what is in a jar. Check labels.')
    expect(app.natives.announcements).toEqual([
      'Looking at your photo on this device.',
      'Is this right? Tap what is wrong. Add what is missing. Added: eggs, grapes, shrimp. Maybe: spinach, cream.',
    ])
    // The photo stays on the screen meanwhile, and nothing else keeps a copy of it.
    expect(copies()).toEqual([`${FOLDER}/shelf.jpg`])
    const { images } = await import('../../components/testing/expo-image-mock')
    expect(images.get(`${FOLDER}/shelf.jpg`)).toMatchObject({ cachePolicy: 'none', accessibilityLabel: 'Your photo 1 of 1' })
    expect(app.screen.text()).not.toContain('Omelet')

    await app.press('grapes, chosen')
    await app.press('spinach, maybe')
    await app.type('Add what is missing', '2 cups of milk')
    await app.press('Add')
    expect([chosen(app), maybe(app)]).toEqual([['eggs', 'shrimp', 'spinach', 'milk'], ['cream']])

    await app.press('Show ideas')
    expect(app.screen.buttons().find((l) => l.startsWith('Omelet.'))).toContain('You have everything')
    // An allergy counts as before, whatever the photo shows.
    expect(app.screen.buttons().some((l) => l.startsWith('Shrimp eggs'))).toBe(false)
    expect(app.screen.text()).toContain('Shrimp is left out by your food settings.')

    // The screen closes, and the app goes on.
    expect(copies()).toHaveLength(1)
    const { router } = await import('expo-router')
    await act(async () => router.back())
    await app.waitForIdle()
    expect(app.route().pathname).not.toBe('/recipe/ideas')
    expect(copies()).toEqual([])
    expect(app.db.all('SELECT name FROM pantry_items')).toEqual([{ name: 'Rice' }])
  })

  it('what was removed does not come back with another photo', async () => {
    const app = await openScreen()
    await app.press('Photo')
    await app.press('Choose a photo')
    await answer(app, { sure: ['eggs'], maybe: ['eggs', 'milk'] })
    await app.press('eggs, chosen')
    next = ['again.jpg']
    await app.press('Choose a photo')
    await answer(app, { sure: ['eggs', 'milk'] })
    expect([chosen(app), maybe(app)]).toEqual([['milk'], []])
  })

  it('what somebody said they do not have is only asked about', async () => {
    const speech = new FakeSpeech()
    const app = await openScreen([], speech)
    await app.press('Speak')
    speech.lastWords = 'no milk'
    await app.press('Done')
    await app.press('Photo')
    await app.press('Choose a photo')
    await answer(app, { sure: ['milk', 'eggs'] })
    expect([chosen(app), maybe(app), labelled(app, ", you don't have it")]).toEqual([['eggs'], ['milk'], ['milk']])
    await app.press('milk, maybe')
    expect([chosen(app), maybe(app), labelled(app, ", you don't have it")]).toEqual([['eggs', 'milk'], [], []])
  })

  it('a maybe that is chosen already is not asked about', async () => {
    const app = await openScreen()
    await app.type('Add an ingredient', 'milk')
    await app.press('Add')
    await app.press('Photo')
    await app.press('Choose a photo')
    await answer(app, { maybe: ['Milk', 'ham'] })
    expect([chosen(app), maybe(app)]).toEqual([['milk'], ['ham']])
  })

  it('no food in the photo: that is said', async () => {
    const app = await openScreen()
    await app.press('Photo')
    await app.press('Choose a photo')
    await answer(app, {})
    expect(app.screen.text()).toContain('No food was recognized. Try another photo, or add what you have.')
  })
})

describe('the photo file is deleted', () => {
  const reading = async (): Promise<App> => {
    const app = await openScreen()
    await app.press('Photo')
    await app.press('Choose a photo')
    expect(copies()).toEqual([`${FOLDER}/shelf.jpg`])
    return app
  }

  it('on Cancel, and an answer that comes later counts no more', async () => {
    const app = await reading()
    await app.press('Cancel')
    expect(copies()).toEqual([])
    expect(reader.calls[0].signal.aborted).toBe(true)
    await answer(app, { sure: ['eggs'] })
    expect(chosen(app)).toEqual([])
    expect(app.screen.text()).not.toContain('Is this right?')
  })

  it('on Cancel, and an error that comes later shows no message', async () => {
    const app = await reading()
    await app.press('Cancel')
    const screen = app.screen.text()
    await act(async () => reader.calls[0].fail())
    await app.waitForIdle()
    expect(copies()).toEqual([])
    expect(app.screen.text()).toBe(screen)
    expect(app.natives.announcements).toEqual(['Looking at your photo on this device.'])
  })

  it('when it cannot be read', async () => {
    const app = await reading()
    app.allowConsoleError(/cannot read/)
    await act(async () => reader.calls[0].fail())
    await app.waitForIdle()
    expect(copies()).toEqual([])
    expect(app.screen.text()).toContain('Could not look at that photo.')
    expect(app.natives.announcements.at(-1)).toBe('Could not look at that photo. Try another one, or type instead.')
  })

  it('in the background, while it is read and after it', async () => {
    const app = await reading()
    await appState(app, 'inactive')
    expect(copies()).toHaveLength(1)
    await appState(app, 'background')
    expect(copies()).toEqual([])
    await appState(app, 'active')
    expect(app.screen.text()).toContain('The photo was deleted, because OpenSlate was not in front.')

    await app.press('Choose a photo')
    await answer(app, { sure: ['eggs'], maybe: ['ham'] })
    await appState(app, 'background')
    await appState(app, 'active')
    expect(copies()).toEqual([])
    expect(app.screen.queryByLabel(/^Your photo/)).toBeNull()
    expect([chosen(app), maybe(app)]).toEqual([['eggs'], ['ham']])
    await app.advance(11_000)
  })

  it('when another source is chosen', async () => {
    const app = await reading()
    await answer(app, { sure: ['eggs'] })
    await app.press('Type')
    expect(copies()).toEqual([])
    expect(chosen(app)).toEqual(['eggs'])
    await app.press('Photo')
    expect(app.screen.text()).not.toContain('Is this right?')
  })

  it('when the screen closes while it is read', async () => {
    const app = await reading()
    await app.unmount()
    expect(copies()).toEqual([])
    expect(reader.calls[0].signal.aborted).toBe(true)
  })

  it('when the screen closes while the camera is open', async () => {
    let shoot = () => {}
    picker.launchCameraAsync.mockImplementation(() => new Promise((resolve) => (shoot = () => void pick().then(resolve))))
    const app = await openScreen()
    await app.press('Photo')
    await app.press('Take a photo')
    await app.unmount()
    await act(async () => shoot())
    expect(copies()).toEqual([])
    expect(reader.calls).toEqual([])
  })
})

describe('the camera and the picker', () => {
  it('without the camera permission there is a way to Settings, and the picker still works', async () => {
    picker.requestCameraPermissionsAsync.mockResolvedValue({ granted: false })
    const app = await openScreen()
    await app.press('Photo')
    await app.press('Take a photo')
    expect(app.screen.text()).toContain('OpenSlate may not use the camera.')
    await app.press('Open Settings')
    expect(app.natives.openedUrls).toHaveLength(1)
    await app.press('Choose a photo')
    expect(app.screen.text()).not.toContain('OpenSlate may not use the camera.')
    expect(reader.calls).toHaveLength(1)
  })

  it('takes three photos at most, one after the other, and then offers no more', async () => {
    next = ['a.jpg', 'b.jpg']
    const app = await openScreen()
    await app.press('Photo')
    await app.press('Choose a photo')
    expect(picker.launchImageLibraryAsync).toHaveBeenLastCalledWith(expect.objectContaining({ allowsMultipleSelection: true, selectionLimit: 3, exif: false }))
    expect(reader.calls).toHaveLength(1)
    await answer(app, { sure: ['eggs'] })
    expect(reader.calls).toHaveLength(2)
    await answer(app, { sure: ['ham'] })
    next = ['c.jpg']
    await app.press('Choose a photo')
    expect(picker.launchImageLibraryAsync).toHaveBeenLastCalledWith(expect.objectContaining({ allowsMultipleSelection: false, selectionLimit: 1 }))
    await answer(app, {})
    expect(chosen(app)).toEqual(['eggs', 'ham'])
    expect(app.screen.queryByLabel('Choose a photo')).toBeNull()
    expect(app.screen.queryByLabel('Take a photo')).toBeNull()
  })

  it('the screensaver waits while the camera is open', async () => {
    let shoot = () => {}
    picker.launchCameraAsync.mockImplementation(() => new Promise((resolve) => (shoot = () => void pick().then(resolve))))
    const app = await openScreen()
    const { presentation } = await import('../../lib/screensaver/presented')
    await app.press('Photo')
    await app.press('Take a photo')
    expect(presentation.isBlocked()).toBe(true)
    await act(async () => shoot())
    await app.waitForIdle()
    expect(presentation.isBlocked()).toBe(false)
  })
})

describe('the button is absent', () => {
  it('without a reader, and without the fact', async () => {
    h.reader = null
    const app = await openScreen()
    expect(app.screen.queryByLabel('Photo')).toBeNull()
    await app.unmount()
    h.reader = reader
    h.fact = false
    const other = await openScreen()
    expect(other.screen.queryByLabel('Photo')).toBeNull()
  })
})
