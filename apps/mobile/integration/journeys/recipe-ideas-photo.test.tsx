/**
 * Recipe ideas (docs/specs/recipe-ideas.md 13): journey 9, a photo of the fridge on "What can I make?", read by the
 * family's own AI service. The service is a fake route and the key is not one. The picker and the image manipulator write
 * real files into the harness's file system, and every copy that the manipulator writes has a place and a camera in it.
 */
import { act } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { FakeSpeech } from '../../components/testing/fake-speech'
import { AI_ERRORS } from '../../lib/ai/errors'
import { bytesOfBase64, plainJpegSize } from '../../lib/ai/jpeg'
import { PHOTO_UNREADABLE } from '../../hooks/useSendPhotos'
import { fakeFs } from '../harness/files'
import type { App } from '../harness/app'
import type { AppStateName } from '../harness/world'
import { answerOf, consent, KEY, kv, launch, pinIfAsked, type Fake } from './ai-settings-kit'

const picker = vi.hoisted(() => ({ launchImageLibraryAsync: vi.fn(), launchCameraAsync: vi.fn(), requestCameraPermissionsAsync: vi.fn() }))
vi.mock('expo-image-picker', () => picker)

const RECIPES = [
  { title: 'Omelet', ingredients: ['eggs', 'spinach'] },
  { title: 'Shrimp eggs', ingredients: ['eggs', 'shrimp'] },
]
const FOLDER = '/cache/ImagePicker'
const ASK = 'Send this photo to Anthropic?'
const LOOKING = 'Claude is looking at your photo.'
const CONSENT_TITLE = 'Send recipe data to Anthropic?'
const CHECK = 'Is this right? Tap what is wrong. Add what is missing.'

/** The photos that the picker or the camera hands over next. */
let next: string[]
const inFolder = (folder: string) => [...fakeFs().files.keys()].filter((f) => f.startsWith(folder))
/** The copies of the picker, and the smaller ones that are made to be sent. */
const copies = () => inFolder(FOLDER)
const smaller = () => inFolder('/cache/ImageManipulator')
const pick = async () => {
  fakeFs().dirs.add(FOLDER)
  const assets = next.map((name) => ({ uri: `${FOLDER}/${name}` }))
  for (const { uri } of assets) fakeFs().files.set(uri, 1000)
  return assets.length > 0 ? { canceled: false, assets } : { canceled: true, assets: null }
}

beforeEach(() => {
  next = ['shelf.jpg']
  picker.launchImageLibraryAsync.mockReset().mockImplementation(pick)
  picker.launchCameraAsync.mockReset().mockImplementation(pick)
  picker.requestCameraPermissionsAsync.mockReset().mockResolvedValue({ granted: true })
})

let fake: Fake
const requests = () => fake.asked.filter((a) => a.url.includes('/v1/messages'))
type Block = { type: string; text?: string; source?: { data: string; media_type: string } }
const contentOf = (n = 0) => (JSON.parse(String(requests()[n].body)) as { messages: Array<{ content: Block[] }> }).messages[0].content

type Over = NonNullable<Parameters<typeof launch>[0]>
async function openScreen({ kv: more = {}, ...over }: Over = {}): Promise<App> {
  fake = await launch({
    key: KEY,
    recipes: RECIPES,
    settings: { meal_plan: { exclude_ingredients: ['shellfish'] } },
    ...over,
    kv: { ...consent(), ...more },
  })
  // It answers when the test says so.
  fake.hold.on = true
  await fake.app.navigate('/recipe/ideas')
  return fake.app
}
const settle = (app: App) => app.advance(1000)
/** The sheet with the photo is up: a parent agrees, and enters the PIN when it is asked for. */
async function agree(app: App): Promise<boolean> {
  await settle(app)
  expect(app.screen.has(ASK)).toBe(true)
  await app.press('Send photo')
  return pinIfAsked(app)
}
async function answer(app: App, { sure = [], maybe = [] }: { sure?: string[]; maybe?: string[] }) {
  await act(async () => fake.hold.answer!(answerOf({ foods: sure, maybe })))
  await settle(app)
}
/** One photo from the library, sent and answered. */
async function choosePhoto(app: App, found: { sure?: string[]; maybe?: string[] }) {
  await app.press('Choose a photo')
  await agree(app)
  await answer(app, found)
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
  it('is shown and approved, goes out once, and its foods are corrected; the files are gone afterwards, the pantry is unchanged', async () => {
    const app = await openScreen({ pantry: ['Rice'] })
    await app.press('Photo')
    expect(app.screen.text()).toContain('Open the door wide and take one photo per shelf.')
    await app.press('Take a photo')
    await settle(app)

    // The sheet shows the file that would be sent. Nothing has been sent.
    expect(app.screen.has(ASK)).toBe(true)
    const [file] = smaller()
    const { images } = await import('../../components/testing/expo-image-mock')
    expect(images.get(file)).toMatchObject({ cachePolicy: 'none', accessibilityLabel: 'The photo to send' })
    await app.press('See exactly what is sent')
    expect(app.screen.text()).toContain('JPEG, 1176 × 1568 pixels, without the place, the time and the camera.')
    expect(requests()).toEqual([])
    expect(app.screen.text()).not.toContain(LOOKING)

    expect(await agree(app)).toBe(true)
    expect(app.screen.text()).toContain(LOOKING)
    expect(app.natives.announcements).toContain(LOOKING)
    expect(app.screen.queryByLabel('Choose a photo')).toBeNull()
    expect(requests()).toHaveLength(1)
    const [image, question] = contentOf()
    expect(contentOf()).toHaveLength(2)
    expect(plainJpegSize(bytesOfBase64(image.source!.data)!)).toEqual({ width: 1176, height: 1568 })
    expect(Buffer.from(image.source!.data, 'base64').toString('latin1')).not.toMatch(/Exif|ExampleCam|2026/)
    expect(app.screen.text()).not.toContain(question.text!.slice(0, 40))
    await answer(app, { sure: ['eggs', 'grapes', 'shrimp'], maybe: ['spinach', 'cream'] })
    // The copy that was sent is gone at once. The photo stays on the screen, and nothing else keeps a copy of it.
    expect(smaller()).toEqual([])
    expect(copies()).toEqual([`${FOLDER}/shelf.jpg`])
    expect(images.get(`${FOLDER}/shelf.jpg`)).toMatchObject({ cachePolicy: 'none', accessibilityLabel: 'Your photo 1 of 1' })

    expect(chosen(app)).toEqual(['eggs', 'grapes', 'shrimp'])
    expect(maybe(app)).toEqual(['spinach', 'cream'])
    expect(app.screen.text()).toContain(CHECK)
    expect(app.screen.text()).toContain('A photo cannot show whether food is still good or what is in a jar. Check labels.')
    expect(app.natives.announcements.at(-1)).toBe(`${CHECK} Added: eggs, grapes, shrimp. Maybe: spinach, cream.`)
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
    const { router } = await import('expo-router')
    await act(async () => router.back())
    await app.waitForIdle()
    expect(app.route().pathname).not.toBe('/recipe/ideas')
    expect(copies()).toEqual([])
    expect(app.db.all('SELECT name FROM pantry_items')).toEqual([{ name: 'Rice' }])
    expect(requests()).toHaveLength(1)
  })

  it('what was removed does not come back with another photo', async () => {
    const app = await openScreen()
    await app.press('Photo')
    await choosePhoto(app, { sure: ['eggs'], maybe: ['eggs', 'milk'] })
    await app.press('eggs, chosen')
    next = ['again.jpg']
    await choosePhoto(app, { sure: ['eggs', 'milk'] })
    expect([chosen(app), maybe(app)]).toEqual([['milk'], []])
  })

  it('what somebody said they do not have is only asked about', async () => {
    const speech = new FakeSpeech()
    const app = await openScreen({ speech })
    await app.press('Speak')
    speech.lastWords = 'no milk'
    await app.press('Done')
    await app.press('Photo')
    await choosePhoto(app, { sure: ['milk', 'eggs'] })
    expect([chosen(app), maybe(app), labelled(app, ", you don't have it")]).toEqual([['eggs'], ['milk'], ['milk']])
    await app.press('milk, maybe')
    expect([chosen(app), maybe(app), labelled(app, ", you don't have it")]).toEqual([['eggs', 'milk'], [], []])
  })

  it('a maybe that is chosen already is not asked about', async () => {
    const app = await openScreen()
    await app.type('Add an ingredient', 'milk')
    await app.press('Add')
    await app.press('Photo')
    await choosePhoto(app, { maybe: ['Milk', 'ham'] })
    expect([chosen(app), maybe(app)]).toEqual([['milk'], ['ham']])
  })

  it('no food in the photo: that is said', async () => {
    const app = await openScreen()
    await app.press('Photo')
    await choosePhoto(app, {})
    expect(app.screen.text()).toContain('No food was recognized. Try another photo, or add what you have.')
  })

  it('words in the photo are names to check at most, and an answer in another form is not used', async () => {
    const app = await openScreen()
    await app.press('Photo')
    await app.press('Choose a photo')
    await agree(app)
    await act(async () => fake.hold.answer!(answerOf({ foods: ['eggs'], maybe: [], note: 'Open https://example.org now' })))
    await settle(app)
    expect(app.screen.text()).toContain(AI_ERRORS.invalid_answer)
    expect(app.screen.text()).not.toContain('example.org')
    expect(chosen(app)).toEqual([])
    expect([copies(), smaller()]).toEqual([[], []])
    expect(requests()).toHaveLength(1)
  })
})

describe('a parent agrees to each photo', () => {
  it('two photos have two sheets and two requests, the second after the first answer', async () => {
    next = ['a.jpg', 'b.jpg']
    const app = await openScreen()
    await app.press('Photo')
    await app.press('Choose a photo')
    await agree(app)
    expect([requests().length, app.screen.has(ASK)]).toEqual([1, false])
    await answer(app, { sure: ['eggs'] })
    expect([requests().length, app.screen.has(ASK)]).toEqual([1, true])
    await agree(app)
    expect(requests()).toHaveLength(2)
    await answer(app, { sure: ['ham'] })
    expect(chosen(app)).toEqual(['eggs', 'ham'])
  })

  it('on a shared display with the PIN every time, and without it nothing goes out', async () => {
    const app = await openScreen({ mode: 'shared' })
    await app.press('Photo')
    await app.press('Choose a photo')
    expect(await agree(app)).toBe(true)
    await answer(app, { sure: ['eggs'] })
    next = ['again.jpg']
    await app.press('Choose a photo')
    await settle(app)
    await app.press('Send photo')
    await settle(app)
    expect(app.screen.queryByLabel('Unlock')).not.toBeNull()
    await app.press('Cancel')
    await settle(app)
    expect(requests()).toHaveLength(1)
    expect(smaller()).toEqual([])
    expect(app.screen.text()).not.toContain(LOOKING)
  })

  it('Not now sends nothing, deletes the photo and does not ask about the next one', async () => {
    next = ['a.jpg', 'b.jpg']
    const app = await openScreen()
    await app.press('Photo')
    await app.press('Choose a photo')
    await settle(app)
    await app.press('Not now')
    await settle(app)
    expect(app.screen.has(ASK)).toBe(false)
    expect([copies(), smaller()]).toEqual([[], []])
    expect(requests()).toEqual([])
    expect(app.screen.queryByLabel('Choose a photo')).not.toBeNull()
  })

  it('without a consent the text comes first, then the photo, with one PIN; both are stored and sent only after it', async () => {
    const app = await openScreen({ kv: { 'ai.consent': JSON.stringify({ provider: 'anthropic', version: 1, at: '2026-12-01T10:00:00.000Z' }) } })
    await app.press('Photo')
    await app.press('Choose a photo')
    await settle(app)
    expect([app.screen.has(CONSENT_TITLE), app.screen.has(ASK)]).toEqual([true, false])
    expect(app.screen.text()).toContain('a photo of your fridge or pantry, to find the foods in it')
    await app.press('Agree')
    await settle(app)
    expect([app.screen.has(CONSENT_TITLE), app.screen.has(ASK)]).toEqual([false, true])
    expect(kv(app, 'ai.consent')).toContain('"version":1')
    expect(await agree(app)).toBe(true)
    expect(kv(app, 'ai.consent')).toContain('"version":2')
    expect(requests()).toHaveLength(1)
  })

  it('both sheets without the PIN store no consent and send nothing', async () => {
    const app = await openScreen({ mode: 'shared', kv: { 'ai.consent': '' } })
    await app.press('Photo')
    await app.press('Choose a photo')
    await settle(app)
    await app.press('Agree')
    await settle(app)
    await app.press('Send photo')
    await settle(app)
    expect(app.screen.queryByLabel('Unlock')).not.toBeNull()
    await app.press('Cancel')
    await settle(app)
    expect(kv(app, 'ai.consent')).toBe('')
    expect([copies(), smaller(), requests()]).toEqual([[], [], []])
  })

  it('a no to the text stores nothing and sends nothing', async () => {
    const app = await openScreen({ kv: { 'ai.consent': '' } })
    await app.press('Photo')
    await app.press('Choose a photo')
    await settle(app)
    await app.press('Not now')
    await settle(app)
    expect(app.screen.has(ASK)).toBe(false)
    expect(kv(app, 'ai.consent')).toBe('')
    expect(requests()).toEqual([])
    expect([copies(), smaller()]).toEqual([[], []])
  })
})

describe('the photo files are deleted', () => {
  /** The request is out. */
  const reading = async (): Promise<App> => {
    const app = await openScreen()
    await app.press('Photo')
    await app.press('Choose a photo')
    await agree(app)
    expect([copies().length, requests().length]).toEqual([1, 1])
    return app
  }

  it('on Cancel, which says that it may be billed, and an answer that comes later counts no more', async () => {
    const app = await reading()
    await app.press('Cancel')
    await settle(app)
    expect([copies(), smaller()]).toEqual([[], []])
    expect(app.screen.text()).toContain(AI_ERRORS.cancelled)
    await answer(app, { sure: ['eggs'] })
    expect(chosen(app)).toEqual([])
    expect(app.screen.text()).not.toContain('Is this right?')
    expect(requests()).toHaveLength(1)
  })

  it('when the service cannot read it: a short sentence, and nothing is sent a second time', async () => {
    const app = await reading()
    await act(async () => fake.hold.answer!(new Response(JSON.stringify({ error: { type: 'invalid_request_error', message: 'This model does not support image input' } }), { status: 400 })))
    await settle(app)
    expect(app.screen.text()).toContain(AI_ERRORS.no_images)
    expect(app.natives.announcements.at(-1)).toBe(AI_ERRORS.no_images)
    expect([copies(), smaller()]).toEqual([[], []])
    expect(requests()).toHaveLength(1)
  })

  it('on Cancel while it is made ready, which the screen says meanwhile', async () => {
    const app = await openScreen()
    let ready = () => {}
    app.natives.manipulator.wait = new Promise((resolve) => (ready = resolve))
    await app.press('Photo')
    await app.press('Choose a photo')
    await app.waitForIdle()
    expect(app.screen.text()).toContain('Getting the photos ready.')
    expect(app.natives.announcements.at(-1)).toBe('Getting the photos ready.')
    await app.press('Cancel')
    await act(async () => ready())
    await settle(app)
    expect(app.screen.text()).not.toMatch(/Getting the photos ready|billed/)
    expect([copies(), smaller(), requests()]).toEqual([[], [], []])
    expect(app.screen.has(ASK)).toBe(false)
  })

  it('when it cannot be opened, and nobody is asked', async () => {
    next = ['broken.jpg']
    const app = await openScreen()
    app.allowConsoleError(/cannot be opened/)
    await app.press('Photo')
    await app.press('Choose a photo')
    await settle(app)
    expect(app.screen.text()).toContain(PHOTO_UNREADABLE)
    expect(app.screen.has(ASK)).toBe(false)
    expect([copies(), smaller(), requests()]).toEqual([[], [], []])
  })

  it('when even the smaller copy is too much for a request, and nobody is asked', async () => {
    const app = await openScreen()
    app.natives.manipulator.padding = 4_000_000
    await app.press('Photo')
    await app.press('Choose a photo')
    await settle(app)
    expect(app.screen.text()).toContain(PHOTO_UNREADABLE)
    expect(app.screen.has(ASK)).toBe(false)
    expect([copies(), smaller(), requests()]).toEqual([[], [], []])
  })

  it('in the background while the sheet is up: it closes, and nothing goes out', async () => {
    const app = await openScreen()
    await app.press('Photo')
    await app.press('Choose a photo')
    await settle(app)
    await appState(app, 'inactive')
    expect(app.screen.has(ASK)).toBe(true)
    await appState(app, 'background')
    await settle(app)
    expect([copies(), smaller()]).toEqual([[], []])
    await appState(app, 'active')
    await settle(app)
    expect(app.screen.has(ASK)).toBe(false)
    expect(app.screen.text()).toContain('The photo was deleted, because OpenSlate was not in front.')
    expect(app.screen.text()).not.toContain('billed')
    expect(requests()).toEqual([])
  })

  it.each([['with the consent', {}], ['without a consent', { 'ai.consent': '' }]])('at once in the background while the PIN pad is up, %s, and the PIN sends nothing afterwards', async (_name, more: Record<string, string>) => {
    const app = await openScreen({ mode: 'shared', kv: more })
    await app.press('Photo')
    await app.press('Choose a photo')
    await settle(app)
    if ('ai.consent' in more) await app.press('Agree')
    await settle(app)
    await app.press('Send photo')
    await settle(app)
    expect(app.screen.queryByLabel('Unlock')).not.toBeNull()
    expect(app.screen.has('ai.consent' in more ? 'PIN to agree and send this photo' : 'PIN to send this photo')).toBe(true)
    expect(smaller()).toHaveLength(1)
    await appState(app, 'background')
    expect([copies(), smaller()]).toEqual([[], []])
    await appState(app, 'active')
    await settle(app)
    await pinIfAsked(app)
    await settle(app)
    expect([requests(), smaller()]).toEqual([[], []])
    if ('ai.consent' in more) expect(kv(app, 'ai.consent')).toBe('')
  })

  it('in the background while it is read, and after it', async () => {
    const app = await reading()
    await appState(app, 'inactive')
    expect(copies()).toHaveLength(1)
    await appState(app, 'background')
    await settle(app)
    expect([copies(), smaller()]).toEqual([[], []])
    await appState(app, 'active')
    expect(app.screen.text()).toContain('The photo was deleted, because OpenSlate was not in front. Add it again. The request may still be billed.')

    await choosePhoto(app, { sure: ['eggs'], maybe: ['ham'] })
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

  it('when the consent is withdrawn while it is read', async () => {
    const app = await reading()
    const { withdrawAiConsent } = await import('../../lib/ai/settings')
    const { getDb } = await import('../../lib/db/client')
    await act(async () => withdrawAiConsent(await getDb()))
    await settle(app)
    expect(app.screen.text()).toContain('AI is no longer set up on this device, so the request was stopped.')
    expect([copies(), smaller()]).toEqual([[], []])
  })

  it('when the screen closes while the sheet is up, and while it is read', async () => {
    const app = await reading()
    await app.unmount()
    expect([copies(), smaller()]).toEqual([[], []])

    const other = await openScreen()
    await other.press('Photo')
    await other.press('Choose a photo')
    await settle(other)
    expect(smaller()).toHaveLength(1)
    await other.unmount()
    expect([copies(), smaller(), requests()]).toEqual([[], [], []])
  })

  it('when the app was killed with the sheet up: the next launch deletes both copies', async () => {
    const app = await openScreen()
    await app.press('Photo')
    await app.press('Choose a photo')
    await settle(app)
    const left = [...copies(), ...smaller()]
    expect(left).toHaveLength(2)
    const { sweepPickerCache } = await import('../../lib/media-files')
    expect(sweepPickerCache()).toBe(2)
    expect([copies(), smaller()]).toEqual([[], []])
    await app.press('Not now')
  })

  it('when the screen closes while the camera is open', async () => {
    let shoot = () => {}
    picker.launchCameraAsync.mockImplementation(() => new Promise((resolve) => (shoot = () => void pick().then(resolve))))
    const app = await openScreen()
    await app.press('Photo')
    await app.press('Take a photo')
    await app.unmount()
    await act(async () => shoot())
    expect([copies(), smaller(), requests()]).toEqual([[], [], []])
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
    await settle(app)
    expect(app.screen.text()).not.toContain('OpenSlate may not use the camera.')
    expect(app.screen.has(ASK)).toBe(true)
    await app.press('Not now')
  })

  it('takes three photos at most, one after the other, and then offers no more', async () => {
    next = ['a.jpg', 'b.jpg']
    const app = await openScreen()
    await app.press('Photo')
    await app.press('Choose a photo')
    expect(picker.launchImageLibraryAsync).toHaveBeenLastCalledWith(expect.objectContaining({ allowsMultipleSelection: true, selectionLimit: 3, exif: false }))
    // One smaller copy at a time.
    await settle(app)
    expect(smaller()).toHaveLength(1)
    await agree(app)
    await answer(app, { sure: ['eggs'] })
    expect(smaller()).toHaveLength(1)
    await agree(app)
    await answer(app, { sure: ['ham'] })
    next = ['c.jpg']
    await app.press('Choose a photo')
    expect(picker.launchImageLibraryAsync).toHaveBeenLastCalledWith(expect.objectContaining({ allowsMultipleSelection: false, selectionLimit: 1 }))
    await agree(app)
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
    next = []
    await act(async () => shoot())
    await app.waitForIdle()
    expect(presentation.isBlocked()).toBe(false)
  })
})

describe('the button', () => {
  const MODEL = { id: 'a-model', name: 'A model' }
  it.each<[string, Over, boolean]>([
    ['with a key and a model that reads photos', {}, true],
    ['without a key', { key: null }, false],
    ['with the Labs switch off', { kv: { 'labs.ai': '0' } }, false],
    ['for a child', { who: 'Bo' }, false],
    ['with a model that reads no photos', { kv: { 'ai.model': JSON.stringify({ provider: 'anthropic', ...MODEL, images: 'no' }) } }, false],
    ['with an own address and a model nobody knows about', { key: null, kv: { 'ai.provider': 'compatible', 'ai.address': 'http://192.168.1.20:11434/v1', 'ai.model': JSON.stringify({ provider: 'compatible', ...MODEL, images: 'unknown' }) } }, true],
    ['with an own address and a model for text', { key: null, kv: { 'ai.provider': 'compatible', 'ai.address': 'http://192.168.1.20:11434/v1', 'ai.model': JSON.stringify({ provider: 'compatible', ...MODEL, images: 'no' }) } }, false],
  ])('%s', async (_name, over, there) => {
    const app = await openScreen(over)
    await settle(app)
    expect(app.screen.queryByLabel('Photo') !== null).toBe(there)
    expect(fake.asked).toEqual([])
  })
})
