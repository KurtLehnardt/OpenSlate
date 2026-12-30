/** Import from photos: several pages become one recipe, and no picture stays behind. */
import { act } from 'react'
import { expect, it } from 'vitest'
import { renderApp, type App } from '../harness/app'
import { fakeFs } from '../harness/files'
import { imagePicker } from '../harness/natives'
import { longText, typeLong } from '../harness/long-text'

const LEFT = ['58 OLD SOUPS', 'Tomato soup', 'Ingredients', '2 lb tomatoes', '1 onion, chopped', '1 tsp salt']
const RIGHT = ['OLD SOUPS 59', 'Method', '1. Soften the onion in a wide pan.', '2. Add the tomatoes and simmer for 20 minutes.']
const THIRD = ['3. Blend it until smooth.', '4. Serve it hot with bread.']

const TEXTS: Record<string, string[]> = { 'left.jpg': LEFT, 'right.jpg': RIGHT, 'third.jpg': THIRD, 'blank.jpg': [] }

/** Apple Vision on this device: reads the pictures by name, and only while their file is there. */
function recogniser() {
  const state = { reads: [] as string[], now: 0, most: 0, hold: null as null | Promise<void>, broken: new Set<string>() }
  return {
    state,
    module: {
      recognizeAsync: async (uri: string) => {
        state.most = Math.max(state.most, ++state.now)
        try {
          if (!fakeFs().files.has(uri)) throw new Error('no such file')
          const name = uri.split('/').pop()!
          state.reads.push(name)
          if (state.hold) await state.hold
          if (state.broken.has(name)) throw new Error('vision failed')
          return {
            width: 3000,
            height: 4000,
            blocks: TEXTS[name].map((text, i) => ({ text, x: 0.1, y: 0.1 + i * 0.03, width: 0.8, height: 0.02 })),
          }
        } finally {
          state.now--
        }
      },
    },
  }
}

const pictures = () => [...fakeFs().files.keys()].filter((f) => f.startsWith('/cache/ImagePicker'))

async function openPhotoImport(device: 'ipad' | 'iphone' = 'ipad') {
  const vision = recogniser()
  const app = await renderApp({
    device,
    natives: (w) => {
      w.nativeModules.OpenSlateTextRecognition = vision.module
      w.pickers.camera = 'granted'
    },
  })
  await app.navigate('/recipe')
  await app.press('Import a recipe')
  await app.press('From a photo')
  expect(app.route().pathname).toBe('/recipe/import-photo')
  return { app, vision: vision.state }
}

const boxText = (app: App) => longText(app, /^Recipe text/)
const field = (app: App, label: string) =>
  /^(Ingredients|Instructions)/.test(label) ? longText(app, label) : app.screen.fields().find((f) => f.getAttribute('aria-label') === label)!.value

it.each(['ipad', 'iphone'] as const)('two pages become one review form with the text in the right order (%s)', async (device) => {
  const { app, vision } = await openPhotoImport(device)
  app.natives.pickers.photos.push(['left.jpg'], ['right.jpg'])
  await app.press('Choose photos from your library')
  // The first photo is read at once.
  expect(vision.reads).toEqual(['left.jpg'])
  expect(pictures()).toEqual([])
  expect(app.screen.getByLabel('Page 1, Read')).toBeTruthy()
  await app.press('Add another page with the camera')
  expect(app.screen.getByLabel('Page 2, Not read yet')).toBeTruthy()
  expect(app.natives.pickers.opened.map((o) => [o.from, o.options.selectionLimit])).toEqual([['library', 6], ['camera', undefined]])
  expect(vision.reads).toEqual(['left.jpg'])
  expect(pictures()).toHaveLength(1)

  await app.press('Read the page')
  expect(vision.reads).toEqual(['left.jpg', 'right.jpg'])
  expect(vision.most).toBe(1)
  expect(pictures()).toEqual([])
  // The running heads are left out, and the screen says so.
  expect(boxText(app)).not.toContain('OLD SOUPS')
  expect(app.screen.text()).toContain('Left out because it repeats on the pages: 58 OLD SOUPS; OLD SOUPS 59.')

  await app.press('Continue to review')
  expect(app.route().pathname).toBe('/recipe/new')
  expect(field(app, 'Recipe title')).toBe('Tomato soup')
  expect(field(app, 'Ingredients, one per line').split('\n')).toEqual(['2 lb tomatoes', '1 onion, chopped', '1 tsp salt'])
  expect(field(app, 'Instructions, one step per line').split('\n')).toEqual(['Soften the onion in a wide pan.', 'Add the tomatoes and simmer for 20 minutes.'])
  await app.press('Save recipe')
  expect(app.db.all('SELECT title, source FROM recipes')).toEqual([{ title: 'Tomato soup', source: 'imported' }])
})

it('several photos come from the library at once, and a page is removed before it is read', async () => {
  const { app, vision } = await openPhotoImport()
  app.natives.pickers.photos.push(['left.jpg', 'blank.jpg', 'right.jpg'])
  await app.press('Choose photos from your library')
  await app.press('Remove page 2')
  expect(pictures()).toEqual(['/cache/ImagePicker/left.jpg', '/cache/ImagePicker/right.jpg'])
  expect(app.screen.queryByLabel('Page 3, Not read yet')).toBeNull()
  await app.press('Read 2 pages')
  expect(vision.reads).toEqual(['left.jpg', 'right.jpg'])
  // A page that was read can be taken out as well; its text goes with it.
  await app.press('Remove page 1')
  expect(boxText(app)).not.toContain('tomatoes\n')
  expect(boxText(app)).toContain('Soften the onion')
})

it('a page that cannot be read is named, the others stay, and a new photo takes its place', async () => {
  const { app, vision } = await openPhotoImport()
  vision.broken.add('right.jpg')
  app.natives.pickers.photos.push(['left.jpg', 'right.jpg', 'third.jpg'])
  await app.press('Choose photos from your library')
  await app.press('Read 3 pages')
  expect(app.screen.text()).toContain('Page 2 could not be read.')
  expect(app.screen.getByLabel('Page 2, Could not be read')).toBeTruthy()
  expect(boxText(app)).toContain('Tomato soup')
  expect(boxText(app)).toContain('Blend it until smooth.')
  expect(pictures()).toEqual([])

  vision.broken.clear()
  app.natives.pickers.photos.push(['right.jpg'])
  await app.press('Replace page 2')
  await app.press('Take a photo of page 2')
  await app.press('Read the page')
  expect(app.screen.text()).not.toContain('could not be read')
  expect(boxText(app).indexOf('Soften the onion')).toBeGreaterThan(boxText(app).indexOf('Tomato soup'))
  expect(boxText(app).indexOf('Blend it')).toBeGreaterThan(boxText(app).indexOf('Soften the onion'))
  expect(pictures()).toEqual([])
})

it('one photo is read at once and gives the text for one page', async () => {
  const { app } = await openPhotoImport()
  app.natives.pickers.photos.push(['left.jpg'])
  await app.press('Take a photo of the recipe')
  expect(app.screen.buttons()).not.toContain('Read the page')
  expect(boxText(app)).toContain('58 OLD SOUPS')
  expect(app.screen.text()).toContain('Check the text below against your photo and fix any mistakes')
  expect(pictures()).toEqual([])
})

it('a photo without text says so and leaves nothing behind', async () => {
  const { app } = await openPhotoImport()
  app.natives.pickers.photos.push(['blank.jpg'])
  await app.press('Take a photo of the recipe')
  expect(app.screen.text()).toContain('No text was found in that photo.')
  // VoiceOver on iOS does not read a live region, so the message is spoken.
  expect(app.natives.announcements.join('\n')).toContain('No text was found in that photo.')
  expect(pictures()).toEqual([])
})

it('leaving the screen deletes the pictures that wait', async () => {
  const { app, vision } = await openPhotoImport()
  app.natives.pickers.photos.push(['left.jpg', 'right.jpg'])
  await app.press('Choose photos from your library')
  // A picker that is cancelled changes nothing.
  await app.press('Add another page from your library')
  expect(pictures()).toHaveLength(2)
  await app.press('Back')
  expect(app.route().pathname).toBe('/recipe')
  expect(pictures()).toEqual([])
  expect(vision.reads).toEqual([])
})

it('leaving while a page is read deletes every picture, and the rest is not read', async () => {
  const { app, vision } = await openPhotoImport()
  let go = () => {}
  vision.hold = new Promise((resolve) => (go = resolve))
  app.natives.pickers.photos.push(['left.jpg', 'right.jpg'])
  await app.press('Choose photos from your library')
  await app.press('Read 2 pages')
  expect(app.screen.text()).toContain('Reading page 1 of 2...')
  await app.press('Back')
  expect(pictures()).toEqual([])
  go()
  await app.waitForIdle()
  expect(vision.reads).toEqual(['left.jpg'])
  expect(pictures()).toEqual([])
})

it('a picker that fails leaves the pages that are there', async () => {
  const { app } = await openPhotoImport()
  app.natives.pickers.photos.push(['left.jpg', 'right.jpg'], new Error('no copy'))
  await app.press('Choose photos from your library')
  await app.press('Add another page from your library')
  expect(app.screen.text()).toContain('Could not read text from that photo.')
  expect(pictures()).toEqual(['/cache/ImagePicker/left.jpg', '/cache/ImagePicker/right.jpg'])
  await app.press('Back')
  expect(pictures()).toEqual([])
})

it('corrected text is kept when a page is added, and replaced only after a question', async () => {
  const { app } = await openPhotoImport()
  app.natives.pickers.photos.push(['left.jpg'], ['right.jpg'])
  await app.press('Choose photos from your library')
  await typeLong(app, 'Recipe text read from the photo', boxText(app).replace('2 lb', '3 lb'))
  await app.press('Add another page from your library')

  // A page that is not read yet is not left out in silence.
  await app.press('Continue to review')
  await app.answerAlert('Stay here')
  await app.press('Read the page')
  expect(boxText(app)).toContain('3 lb tomatoes')
  expect(boxText(app)).toContain('Soften the onion')

  await app.press('Remove page 2')
  await app.answerAlert('Keep mine')
  expect(boxText(app)).toContain('3 lb tomatoes')
  await app.press('Continue to review')
  expect(field(app, 'Ingredients, one per line')).toContain('3 lb tomatoes')
  await app.press('Cancel import and discard')
  await app.answerAlert('Discard')
})

it('six pages are the most', async () => {
  const { app } = await openPhotoImport()
  app.natives.pickers.photos.push(['left.jpg', 'right.jpg', 'third.jpg', 'blank.jpg'], ['left2.jpg', 'left3.jpg', 'left4.jpg'])
  await app.press('Choose photos from your library')
  await app.press('Add another page from your library')
  expect(app.natives.pickers.opened[1].options.selectionLimit).toBe(2)
  expect(app.screen.text()).toContain('1 photo was left out.')
  expect(app.screen.text()).toContain('6 pages is the most for one recipe.')
  expect(app.screen.buttons()).not.toContain('Add another page from your library')
  expect(pictures()).toHaveLength(6)
})

it('a page added after corrections goes below them, also when it is read before the others', async () => {
  const { app, vision } = await openPhotoImport()
  app.natives.pickers.photos.push(['left.jpg'], ['right.jpg'], ['third.jpg'])
  await app.press('Take a photo of the recipe')
  await typeLong(app, 'Recipe text read from the photo', `${boxText(app)}\n1 basil leaf`)
  await app.press('Add another page with the camera')
  await app.press('Add another page with the camera')
  await app.press('Read 2 pages')
  expect(vision.reads).toEqual(['left.jpg', 'right.jpg', 'third.jpg'])
  const at = ['Tomato soup', '1 basil leaf', 'Soften the onion', 'Blend it until smooth'].map((t) => boxText(app).indexOf(t))
  expect(at.every((x) => x >= 0)).toBe(true)
  expect([...at].sort((a, b) => a - b)).toEqual(at)
})

it('pictures that arrive after the screen is closed are deleted', async () => {
  const { app, vision } = await openPhotoImport()
  let go = () => {}
  const wait = new Promise<void>((resolve) => (go = resolve))
  const real = imagePicker.launchImageLibraryAsync
  imagePicker.launchImageLibraryAsync = async (options) => {
    await wait
    return real(options)
  }
  try {
    app.natives.pickers.photos.push(['left.jpg', 'right.jpg'])
    await app.press('Choose photos from your library')
    await app.press('Back')
    await act(async () => go())
    await app.waitForIdle()
    expect(app.natives.pickers.photos).toEqual([])
    expect(pictures()).toEqual([])
    expect(vision.reads).toEqual([])
  } finally {
    imagePicker.launchImageLibraryAsync = real
  }
})
