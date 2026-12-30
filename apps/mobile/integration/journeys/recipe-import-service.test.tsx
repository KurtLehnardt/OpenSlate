/**
 * Import from photos, read by the family's own AI service (docs/specs/recipe-ideas.md 5.8): the device reads first, and
 * "Read with Claude" is offered beside its text. The service is a fake route and the key is not one.
 */
import { act } from 'react'
import { describe, expect, it } from 'vitest'
import { AI_ERRORS } from '../../lib/ai/errors'
import { bytesOfBase64, plainJpegSize } from '../../lib/ai/jpeg'
import { fakeFs } from '../harness/files'
import type { App } from '../harness/app'
import type { AppStateName } from '../harness/world'
import { answerOf, consent, KEY, kv, launch, pinIfAsked, type Fake } from './ai-settings-kit'
import { longText, typeLong } from '../harness/long-text'

/** Set by a test that looks at the moment when the device reads a page. */
let deviceReads: Promise<void> | null = null
const DEVICE: Record<string, string[]> = {
  'card.jpg': ['Plvm cake', 'Ingredients', '500 g plvms', '1 egg', 'Method', '1. Mix it.'],
  'back.jpg': ['2. Bake it for 40 minutes.'],
  'scrawl.jpg': [],
  'notes.jpg': ['3. Let it cool.'],
  'last.jpg': ['4. Serve it.'],
  'huge.jpg': ['Plvm cake'],
}
const CARD = { title: 'Plum cake', description: 'Serves 8', ingredients: ['500 g plums', '[?] g sugar', '2 eggs'], steps: ['Mix it.', 'Bake it for 40 minutes.'] }
const READ_WITH = 'Read with Claude'
const ASK = 'Send this photo to Anthropic?'
const FORM = '/recipe/new'

const inFolder = (folder: string) => [...fakeFs().files.keys()].filter((f) => f.startsWith(`/cache/${folder}`))
const originals = () => inFolder('ImagePicker')
const smaller = () => inFolder('ImageManipulator')
/** Every picture that is still on the device. */
const pictures = () => [...originals(), ...smaller()]

type Over = NonNullable<Parameters<typeof launch>[0]>
let fake: Fake
let reads: string[]
const requests = () => fake.asked.filter((a) => a.url.includes('/v1/messages'))

/** The photo import with these photos chosen and read by the device. */
async function openImport(photos: string[], { kv: more = {}, ...over }: Over = {}): Promise<App> {
  reads = []
  fake = await launch({
    key: KEY,
    textRecognition: {
      recognizeAsync: async (uri: string) => {
        if (!fakeFs().files.has(uri)) throw new Error('no such file')
        const name = uri.split('/').pop()!
        reads.push(name)
        await deviceReads
        return { width: 3000, height: 4000, blocks: DEVICE[name].map((text, i) => ({ text, x: 0.1, y: 0.1 + i * 0.03, width: 0.8, height: 0.02 })) }
      },
    },
    ...over,
    kv: { ...consent(), ...more },
  })
  fake.hold.on = true
  const { app } = fake
  app.natives.pickers.camera = 'granted'
  await app.navigate('/recipe')
  await app.press('Import a recipe')
  await app.press('From a photo')
  app.natives.pickers.photos.push(photos)
  await app.press('Choose photos from your library')
  if (photos.length > 1) await app.press(`Read ${photos.length} pages`)
  await settle(app)
  return app
}
const settle = (app: App) => app.advance(1000)
const box = (app: App) => longText(app, /^Recipe text/)
const field = (app: App, label: string) =>
  /^(Ingredients|Instructions)/.test(label) ? longText(app, label) : app.screen.fields().find((f) => f.getAttribute('aria-label') === label)!.value
const has = (app: App, label: string) => app.screen.queryByLabel(label) !== null

/** Taps "Read with Claude" and agrees on the sheet. The request is out afterwards. */
async function ask(app: App, send = 'Send photo') {
  await app.press(READ_WITH)
  await settle(app)
  await app.press(send)
  return pinIfAsked(app)
}
async function reply(app: App, response: Response) {
  await act(async () => fake.hold.answer!(response))
  await settle(app)
}
const appState = async (app: App, state: AppStateName) => {
  await act(async () => {
    app.natives.appState.current = state
    for (const listener of [...app.natives.appState.listeners]) listener(state)
  })
  await settle(app)
}

describe('a photographed recipe', () => {
  it('is read on the device first; the service reads it after a parent saw it, and fills the same form', async () => {
    const app = await openImport(['card.jpg'])
    expect(reads).toEqual(['card.jpg'])
    expect(box(app)).toContain('500 g plvms')
    expect(requests()).toEqual([])
    // The photo is still there, because the service can be asked.
    expect(originals()).toHaveLength(1)

    await app.press(READ_WITH)
    await settle(app)
    expect(app.screen.has(ASK)).toBe(true)
    expect(app.screen.text()).toContain('Claude copies the recipe in it. Everything in the picture is sent, so check for people and other papers.')
    expect(requests()).toEqual([])
    await app.press('Send photo')
    expect(await pinIfAsked(app)).toBe(true)
    expect(app.screen.text()).toContain('Claude is reading your photo.')
    expect(app.natives.announcements).toContain('Claude is reading your photo.')
    expect(requests()).toHaveLength(1)
    const { messages } = JSON.parse(String(requests()[0].body)) as { messages: Array<{ content: Array<{ type: string; source?: { data: string } }> }> }
    expect(messages[0].content.map((b) => b.type)).toEqual(['image', 'text'])
    const { data } = messages[0].content[0].source!
    expect(plainJpegSize(bytesOfBase64(data)!)).toEqual({ width: 1176, height: 1568 })
    expect(Buffer.from(data, 'base64').toString('latin1')).not.toMatch(/Exif|ExampleCam|2026/)

    await reply(app, answerOf(CARD))
    expect(app.route().pathname).toBe(FORM)
    expect(field(app, 'Recipe title')).toBe('Plum cake')
    expect(field(app, 'Recipe description')).toBe('Serves 8')
    expect(field(app, 'Ingredients, one per line').split('\n')).toEqual(CARD.ingredients)
    expect(field(app, 'Instructions, one step per line').split('\n')).toEqual(CARD.steps)
    expect(app.screen.text()).toContain('Read by Claude. It can make mistakes, so check every line against the original, above all the amounts.')
    expect(app.screen.text()).toContain('[?] stands for a word that could not be read.')
    expect(app.screen.text()).toContain('Check these lines')
    expect(pictures()).toEqual([])

    // It is the family's own recipe, not one that an AI made up.
    await app.press('Save recipe')
    expect(app.db.all('SELECT title, source FROM recipes')).toEqual([{ title: 'Plum cake', source: 'imported' }])
    expect(requests()).toHaveLength(1)
  })

  it('with several pages goes out in one request, in order, after one sheet with all of them', async () => {
    const app = await openImport(['card.jpg', 'back.jpg'])
    await app.press(READ_WITH)
    await settle(app)
    expect(app.screen.has('Send these 2 photos to Anthropic?')).toBe(true)
    expect(smaller()).toHaveLength(2)
    await app.press('Send photos')
    await pinIfAsked(app)
    expect(requests()).toHaveLength(1)
    const { messages } = JSON.parse(String(requests()[0].body)) as { messages: Array<{ content: Array<{ type: string; text?: string }> }> }
    expect(messages[0].content.slice(0, 4).map((b) => b.text ?? b.type)).toEqual(['Page 1:', 'image', 'Page 2:', 'image'])
    await reply(app, answerOf(CARD))
    expect(app.route().pathname).toBe(FORM)
    expect(pictures()).toEqual([])
  })

  it('that the device could not read at all can still be read by the service', async () => {
    const app = await openImport(['scrawl.jpg'])
    expect(app.screen.text()).toContain('No text was found in that photo.')
    await ask(app)
    await reply(app, answerOf(CARD))
    expect(field(app, 'Recipe title')).toBe('Plum cake')
  })

  it.each<[string, () => Response, string]>([
    ['the service refuses photos', () => new Response(JSON.stringify({ error: { type: 'invalid_request_error', message: 'This model does not support image input' } }), { status: 400 }), AI_ERRORS.no_images],
    ['the answer has another form', () => answerOf({ ...CARD, note: 'x' }), AI_ERRORS.invalid_answer],
    ['there is no recipe in it', () => answerOf({ title: '', description: '', ingredients: [], steps: [] }), 'Claude found no recipe in this.'],
  ])('when %s: a sentence, the text of the device stays, and nothing is sent a second time', async (_name, response, text) => {
    const app = await openImport(['card.jpg'])
    const before = box(app)
    await ask(app)
    await reply(app, response())
    expect(app.screen.text()).toContain(text)
    expect(app.natives.announcements.at(-1)).toBe(text)
    expect(app.route().pathname).toBe('/recipe/import-photo')
    expect(box(app)).toBe(before)
    expect(requests()).toHaveLength(1)
    expect(smaller()).toEqual([])
    // The device's own way goes on as before.
    await app.press('Continue to review')
    expect(field(app, 'Recipe title')).toBe('Plvm cake')
    expect(app.screen.text()).not.toContain('Read by Claude')
    expect(pictures()).toEqual([])
  })

  it('corrections of the person are replaced only after a question', async () => {
    const app = await openImport(['card.jpg'])
    await typeLong(app, 'Recipe text read from the photo', box(app).replace('plvms', 'plums'))
    await ask(app)
    await reply(app, answerOf(CARD))
    await app.answerAlert('Keep mine')
    expect(app.route().pathname).toBe('/recipe/import-photo')
    expect(box(app)).toContain('500 g plums')

    await ask(app)
    await reply(app, answerOf(CARD))
    await app.answerAlert('Use it')
    expect(field(app, 'Ingredients, one per line')).toContain('[?] g sugar')
  })
})

describe('nothing is sent', () => {
  it('on Not now, and the text of the device stays', async () => {
    const app = await openImport(['card.jpg'])
    await app.press(READ_WITH)
    await settle(app)
    await app.press('Not now')
    await settle(app)
    expect([requests(), smaller()]).toEqual([[], []])
    expect(box(app)).toContain('Plvm cake')
    expect(has(app, READ_WITH)).toBe(true)
  })

  it('of photos with one that has more pixels than the app decodes, and none of them is opened', async () => {
    const app = await openImport(['card.jpg', 'huge.jpg'])
    await app.press(READ_WITH)
    await settle(app)
    expect(app.screen.text()).toContain('That picture is too large (over 100 megapixels). Choose a smaller one.')
    expect(app.natives.manipulator.opened).toEqual([])
    expect(app.screen.has(/^Send these/)).toBe(false)
    expect([requests(), smaller()]).toEqual([[], []])
    expect(box(app)).toContain('Plvm cake')
  })

  it('of photos that are too much for one request, and nobody is asked for anything', async () => {
    const app = await openImport(['card.jpg', 'back.jpg', 'notes.jpg', 'last.jpg'])
    app.natives.manipulator.padding = 2_000_000
    await app.press(READ_WITH)
    await settle(app)
    expect(app.screen.text()).toContain('These photos are too large together, so use fewer photos.')
    expect(app.natives.announcements.at(-1)).toBe('These photos are too large together, so use fewer photos.')
    expect(app.screen.has('Send these 4 photos to Anthropic?')).toBe(false)
    expect([requests(), smaller()]).toEqual([[], []])
    expect(originals()).toHaveLength(4)
  })

  it('on Cancel while the photos are made ready, which the screen says meanwhile', async () => {
    const app = await openImport(['card.jpg', 'back.jpg'])
    let ready = () => {}
    app.natives.manipulator.wait = new Promise((resolve) => (ready = resolve))
    await app.press(READ_WITH)
    await app.waitForIdle()
    expect(app.screen.text()).toContain('Getting the photos ready.')
    expect(app.natives.announcements.at(-1)).toBe('Getting the photos ready.')
    await app.press('Cancel')
    await act(async () => ready())
    await settle(app)
    expect(app.screen.text()).not.toContain('Getting the photos ready.')
    expect(app.screen.has('Send these 2 photos to Anthropic?')).toBe(false)
    // Nothing was sent, so there is nothing to bill.
    expect(app.screen.text()).not.toContain('billed')
    expect([requests(), smaller()]).toEqual([[], []])
    // The next tap makes them again.
    await app.press(READ_WITH)
    await settle(app)
    expect(app.screen.has('Send these 2 photos to Anthropic?')).toBe(true)
    expect(app.screen.text()).not.toContain('Getting the photos ready.')
    await app.press('Not now')
  })

  it('without the PIN on a shared display, which is asked for each time', async () => {
    const app = await openImport(['card.jpg'], { mode: 'shared' })
    await app.press(READ_WITH)
    await settle(app)
    await app.press('Send photo')
    await settle(app)
    expect(has(app, 'Unlock')).toBe(true)
    await app.press('Cancel')
    await settle(app)
    expect([requests(), smaller()]).toEqual([[], []])
    expect(await ask(app)).toBe(true)
    await reply(app, answerOf('no JSON'))
    expect(await ask(app)).toBe(true)
    expect(requests()).toHaveLength(2)
  })

  it('without the consent to the text that names it, which a parent gave to an earlier one', async () => {
    const app = await openImport(['card.jpg'], { kv: { 'ai.consent': JSON.stringify({ provider: 'anthropic', version: 1, at: '2026-12-01T10:00:00.000Z' }) } })
    await app.press(READ_WITH)
    await settle(app)
    expect(app.screen.text()).toContain('the photos of a recipe, such as a handwritten card, to copy the recipe')
    await app.press('Agree')
    await settle(app)
    expect(requests()).toEqual([])
    await app.press('Send photo')
    await pinIfAsked(app)
    expect(kv(app, 'ai.consent')).toContain('"version":2')
    expect(requests()).toHaveLength(1)
  })

  it('without a consent before the PIN, which says that it stands for both', async () => {
    const app = await openImport(['card.jpg', 'back.jpg'], { mode: 'shared', kv: { 'ai.consent': '' } })
    await app.press(READ_WITH)
    await settle(app)
    await app.press('Agree')
    await settle(app)
    await app.press('Send photos')
    await settle(app)
    expect(app.screen.has('PIN to agree and send these photos')).toBe(true)
    await app.press('Cancel')
    await settle(app)
    expect([kv(app, 'ai.consent'), requests()]).toEqual(['', []])
  })

  it('in the background: the photos are deleted, and the screen says how to go on', async () => {
    const app = await openImport(['card.jpg'])
    await app.press(READ_WITH)
    await settle(app)
    await appState(app, 'background')
    expect(pictures()).toEqual([])
    await appState(app, 'active')
    expect(app.screen.has(ASK)).toBe(false)
    expect(has(app, READ_WITH)).toBe(false)
    expect(app.screen.text()).toContain('To read it with Claude, remove the page and add its photo again.')
    expect(app.screen.text()).not.toContain('billed')
    expect(box(app)).toContain('Plvm cake')
    expect(requests()).toEqual([])
  })
})

describe('no photo stays behind', () => {
  const asked = async () => {
    const app = await openImport(['card.jpg'])
    await ask(app)
    expect(requests()).toHaveLength(1)
    return app
  }

  it('Cancel stops the request and says that it may be billed; an answer that comes later does nothing', async () => {
    const app = await asked()
    await app.press('Stop reading with Claude')
    await settle(app)
    expect(app.screen.text()).toContain(AI_ERRORS.cancelled)
    await reply(app, answerOf(CARD))
    expect(app.route().pathname).toBe('/recipe/import-photo')
    expect(smaller()).toEqual([])
    expect(box(app)).toContain('Plvm cake')
  })

  it('in the background while the service reads', async () => {
    const app = await asked()
    await appState(app, 'background')
    expect(pictures()).toEqual([])
    await appState(app, 'active')
    expect(app.screen.text()).toContain('The request was stopped, because OpenSlate was not in front. It may still be billed.')
  })

  it('in the background while the device reads it, and the text still comes', async () => {
    let done = () => {}
    deviceReads = new Promise((resolve) => (done = resolve))
    const app = await openImport(['card.jpg'])
    await appState(app, 'background')
    await act(async () => done())
    deviceReads = null
    await settle(app)
    expect(pictures()).toEqual([])
    await appState(app, 'active')
    expect(box(app)).toContain('Plvm cake')
    expect(app.screen.text()).toContain('To read it with Claude, remove the page and add its photo again.')
  })

  it('in the background while the PIN pad is up', async () => {
    const app = await openImport(['card.jpg', 'back.jpg'], { mode: 'shared' })
    await app.press(READ_WITH)
    await settle(app)
    await app.press('Send photos')
    await settle(app)
    expect(app.screen.has('PIN to send these photos')).toBe(true)
    expect(smaller()).toHaveLength(2)
    await appState(app, 'background')
    expect(pictures()).toEqual([])
    await appState(app, 'active')
    await pinIfAsked(app)
    await settle(app)
    expect(requests()).toEqual([])
  })

  it('when the screen closes, before the service was asked and while it reads', async () => {
    const app = await openImport(['card.jpg'])
    expect(pictures()).toHaveLength(1)
    await app.press('Back')
    expect(pictures()).toEqual([])
    await app.unmount()

    const other = await asked()
    await other.press('Back')
    await settle(other)
    expect(pictures()).toEqual([])
    await reply(other, answerOf(CARD))
    expect(other.route().pathname).toBe('/recipe')
  })

  it('when the page is removed, when the person goes on without the service, and when the consent is withdrawn', async () => {
    const app = await openImport(['card.jpg', 'back.jpg'])
    await app.press('Remove page 2')
    expect(originals()).toHaveLength(1)
    await app.press('Continue to review')
    expect(pictures()).toEqual([])
    await app.unmount()

    const other = await openImport(['card.jpg'])
    const { setAiLabs } = await import('../../lib/ai/settings')
    const { getDb } = await import('../../lib/db/client')
    await act(async () => setAiLabs(await getDb(), false))
    await settle(other)
    expect(has(other, READ_WITH)).toBe(false)
    expect(pictures()).toEqual([])
  })
})

describe('without a service that reads photos, everything is as before', () => {
  const MODEL = { provider: 'anthropic', id: 'a-model', name: 'A model' }
  it.each<[string, Over]>([
    ['no key', { key: null }],
    ['the Labs switch is off', { kv: { 'labs.ai': '0' } }],
    ['a child', { who: 'Bo' }],
    ['a model that reads no photos', { kv: { 'ai.model': JSON.stringify({ ...MODEL, images: 'no' }) } }],
  ])('%s: no button, and the photo is deleted as soon as it is read', async (_name, over) => {
    const app = await openImport(['card.jpg'], over)
    expect(pictures()).toEqual([])
    expect(app.screen.text()).not.toContain('Claude')
    expect(box(app)).toContain('Plvm cake')
    expect(fake.asked).toEqual([])
  })
})
