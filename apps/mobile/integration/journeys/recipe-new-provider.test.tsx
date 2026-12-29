/**
 * "New recipe from these" with a provider and the family's own key (docs/specs/recipe-ideas.md 5.5, 5.7 and 13). The
 * provider is a fake route, and the key is not one. What Apple's model does is in recipe-new.test.tsx.
 */
import { DatabaseSync } from 'node:sqlite'
import { act } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { FakeModel, MODEL_RECIPE } from '../../components/testing/fake-model'
import { FakeSpeech } from '../../components/testing/fake-speech'
import { AI_ERRORS } from '../../lib/ai/errors'
import type { App } from '../harness/app'
import type { AppStateName } from '../harness/world'
import { answerOf, consent, KEY, KEY_NAME, kv, launch, pinIfAsked, type Fake, type MessagesBody } from './ai-settings-kit'

const NEW = 'New recipe from these'
const WRITING = 'Asking Claude for a recipe. This can take up to a minute.'
const WRITTEN_BY = 'Written by Claude.'
const BY_APPLE = 'Written by Apple Intelligence on this device. Nothing is sent.'
const CLAUDE_SWITCH = 'Write new recipes with Claude'
const APPLE_SWITCH = 'Write new recipes with Apple Intelligence'
const CONSENT_TITLE = 'Send recipe data to Anthropic?'
const RULES_UNREADABLE = 'The family’s food settings cannot be read, so no recipe can be written.'
const NOTHING_LEFT = 'Your food settings leave out everything you chose, so there is nothing to write a recipe from.'
const LEFT_APP = 'OpenSlate was not open, so the recipe was not finished.'
const CLOSED = 'AI is no longer set up on this device, so the request was stopped. The request may still be billed.'
const PEANUT = { meal_plan: { exclude_ingredients: ['peanut'] } }

const RECIPE = {
  title: 'Spinach omelette',
  description: 'A quick omelette. Serves 2.',
  ingredients: ['4 eggs', '2 cups spinach', '1 tbsp olive oil'],
  steps: ['Beat the eggs.', 'Heat the olive oil in a pan.', 'Cook the spinach in it until wilted.', 'Pour in the eggs and cook until set.'],
}
const MARKED = { ...RECIPE, title: 'Marker omelette' }

const messages = (fake: Fake) => fake.asked.filter((a) => a.url.includes('/v1/messages'))
const bodyOf = (fake: Fake, n = 0) => JSON.parse(String(messages(fake)[n].body)) as MessagesBody
const dataOf = (body: MessagesBody) => JSON.parse(/\{[\s\S]*\}/.exec(body.messages[0].content)![0]) as Record<string, unknown>
const stored = (app: App) => app.db.all<{ title: string; source: string }>('SELECT title, source FROM recipes')
const pinIsUp = (app: App) => app.screen.queryByLabel('Unlock') !== null
const pendingDraft = async () => (await import('../../lib/recipe-import/draft')).hasPendingDraft()

type Over = NonNullable<Parameters<typeof launch>[0]> & { source?: string; agreed?: boolean }
async function start({ source = 'provider', agreed = true, kv: more = {}, ...over }: Over = {}): Promise<Fake> {
  const fake = await launch({ key: KEY, settings: PEANUT, ...over, kv: { 'labs.ai': '1', ...(agreed ? consent() : {}), 'ai.source': source, ...more } })
  fake.reply = () => answerOf(RECIPE)
  return fake
}
async function choose(app: App) {
  await app.navigate('/recipe/ideas')
  await app.press('Type')
  await app.type('Add an ingredient', 'eggs, spinach')
  await app.press('Show ideas')
  await app.advance(1000)
}
async function openPanel(over: Over = {}): Promise<Fake> {
  const fake = await start(over)
  await choose(fake.app)
  await fake.app.press(NEW)
  return fake
}
const write = async (app: App, button = 'Write a recipe') => {
  await app.press(button)
  const asked = await pinIfAsked(app)
  await app.advance(1000)
  return asked
}
/** The request is out, and the provider has not answered. `late` is the answer. */
async function waiting(over: Over = {}) {
  const fake = await openPanel(over)
  fake.hold.on = true
  await write(fake.app)
  expect(messages(fake)).toHaveLength(1)
  expect(fake.app.screen.has(WRITING)).toBe(true)
  const late = async (value: unknown = MARKED) => {
    fake.hold.answer!(answerOf(value))
    await fake.app.advance(1000)
  }
  return { fake, app: fake.app, late }
}
const appState = async (app: App, state: AppStateName) => {
  await act(async () => {
    app.natives.appState.current = state
    for (const listener of [...app.natives.appState.listeners]) listener(state)
  })
  await app.waitForIdle()
}
const damage = (app: App, settings: object) => {
  const other = new DatabaseSync(app.natives.dbPath)
  other.prepare('UPDATE households SET settings = ?').run(JSON.stringify(settings))
  other.close()
}
/** Nothing of a recipe is on the screen, said, stored or waiting for the form. */
async function nothingOfIt(app: App) {
  expect(document.body.textContent).not.toMatch(/Marker|tbsp|Beat the eggs/)
  expect(app.natives.announcements.join(' ')).not.toMatch(/Marker/)
  expect(stored(app)).toEqual([])
  expect(await pendingDraft()).toBe(false)
}

describe('from the button to the review form', () => {
  it('says who writes, shows the request word for word, asks once, and saves only what a person read', async () => {
    const fake = await openPanel()
    const { app } = fake
    for (const text of ['Uses: eggs, spinach', 'Leaves out: peanut', WRITTEN_BY]) expect(app.screen.has(text)).toBe(true)
    await app.type('Anything else?', 'in one pan')
    await app.press('See exactly what is sent')
    const shown = app.screen.getByText(/<wish>\s+in one pan\s+<\/wish>/).textContent!
    expect(messages(fake)).toEqual([])

    fake.hold.on = true
    const button = app.screen.getByLabel('Write a recipe')
    await act(async () => {
      button.click()
      button.click()
    })
    expect(await pinIfAsked(app)).toBe(true)
    await app.advance(1000)
    expect(app.screen.has(WRITING)).toBe(true)
    expect(app.natives.announcements).toContain(WRITING)
    expect(messages(fake)).toHaveLength(1)
    const [{ url, method, headers, body }] = messages(fake)
    expect({ url, method }).toEqual({ url: 'https://api.anthropic.com/v1/messages', method: 'POST' })
    const sent = bodyOf(fake)
    expect(shown).toBe(`${sent.system}\n\n${sent.messages[0].content}`)
    expect(dataOf(sent)).toEqual({ use: ['eggs', 'spinach'], leaveOut: ['peanut'], diets: [] })
    expect(sent.model).toBe('claude-opus-5-6')
    // The key is in the header only, and nobody of the family is in the request.
    expect(JSON.stringify(headers)).toContain(KEY)
    expect(String(body)).not.toContain(KEY)
    expect(String(body)).not.toMatch(/Mom|\bBo\b|2026/)

    fake.hold.answer!(answerOf(RECIPE))
    await app.advance(1000)
    expect(app.route().file).toBe('app/recipe/new.tsx')
    expect(app.screen.has('Written by AI. Read it before you cook.')).toBe(true)
    expect(stored(app)).toEqual([])
    await app.press('I checked the ingredients and the steps')
    await app.press('Save recipe')
    expect(stored(app)).toEqual([{ title: 'Spinach omelette', source: 'ai_generated' }])
    expect(messages(fake)).toHaveLength(1)
    expect(JSON.stringify(app.db.all('SELECT * FROM kv'))).not.toContain(KEY)
    expect(document.body.innerHTML).not.toContain(KEY)
  })

  it('a double tap with no PIN pad in between is one request, and its answer still opens the form', async () => {
    const fake = await openPanel({ pin: false })
    const { app } = fake
    fake.hold.on = true
    const button = app.screen.getByLabel('Write a recipe')
    await act(async () => {
      button.click()
      button.click()
    })
    await app.advance(1000)
    expect(messages(fake)).toHaveLength(1)
    expect(app.screen.has(WRITING)).toBe(true)
    expect(app.screen.has(AI_ERRORS.busy)).toBe(false)
    fake.hold.answer!(answerOf(RECIPE))
    await app.advance(1000)
    expect(app.route().file).toBe('app/recipe/new.tsx')
  })

  it('a recipe that breaks an allergy rule is never shown: only why, and nothing is stored', async () => {
    const fake = await openPanel()
    const { app } = fake
    fake.reply = () => answerOf({ ...MARKED, ingredients: [...RECIPE.ingredients, '1 tbsp peanut butter'] })
    await write(app)
    const why = 'The recipe contained peanut, which your family leaves out. OpenSlate threw it away.'
    expect(app.screen.has(why)).toBe(true)
    expect(app.natives.announcements).toContain(why)
    expect(app.route().file).toBe('app/recipe/ideas.tsx')
    await nothingOfIt(app)
    // Nobody pays for a second try that nobody asked for.
    expect(messages(fake)).toHaveLength(1)
    fake.reply = () => answerOf(RECIPE)
    await write(app, 'Try again')
    expect(messages(fake)).toHaveLength(2)
    expect(app.route().file).toBe('app/recipe/new.tsx')
  })

  it('an allergen that is only in a step is found too', async () => {
    const fake = await openPanel()
    fake.reply = () => answerOf({ ...MARKED, steps: [...RECIPE.steps, 'Top with chopped peanuts.'] })
    await write(fake.app)
    expect(fake.app.route().file).toBe('app/recipe/ideas.tsx')
    await nothingOfIt(fake.app)
  })

  it('what somebody said they do not have is shown, and sent as a food to leave out', async () => {
    const speech = new FakeSpeech()
    const fake = await start({ speech })
    const { app } = fake
    await app.navigate('/recipe/ideas')
    await app.press('Speak')
    speech.lastWords = 'Eggs, no milk, spinach'
    await app.press('Done')
    await app.press('Show ideas')
    await app.press(NEW)
    expect(app.screen.has('Without: milk')).toBe(true)
    await app.press('See exactly what is sent')
    const shown = app.screen.getByText(/"use":\["eggs","spinach"\]/).textContent!
    expect(shown).toContain('"leaveOut":["peanut","milk"]')
    await write(app)
    expect(shown).toBe(`${bodyOf(fake).system}\n\n${bodyOf(fake).messages[0].content}`)
    expect(dataOf(bodyOf(fake))).toMatchObject({ use: ['eggs', 'spinach'], leaveOut: ['peanut', 'milk'] })
  })

  const MILKY = { ...RECIPE, ingredients: [...RECIPE.ingredients, '1 cup milk'], steps: ['Beat the eggs with the milk.', ...RECIPE.steps.slice(1)] }
  const USES_MILK = 'This recipe uses milk. You said you don’t have it.'
  it.each(['provider', 'apple'])('a recipe with what they do not have says so in the form, until the line is gone (%s)', async (source) => {
    const speech = new FakeSpeech()
    const model = new FakeModel()
    const fake = await start({ speech, source, appleModel: model })
    const { app } = fake
    fake.reply = () => answerOf(MILKY)
    await app.navigate('/recipe/ideas')
    await app.press('Speak')
    speech.lastWords = 'Eggs, no milk, spinach'
    await app.press('Done')
    await app.press('Show ideas')
    await app.press(NEW)
    await write(app)
    if (source === 'apple') {
      await act(async () => model.answer({ ...MODEL_RECIPE, ingredients: [...MODEL_RECIPE.ingredients, { amount: '1', unit: 'cup', item: 'milk' }] }))
      await app.advance(1000)
    }
    expect(app.route().file).toBe('app/recipe/new.tsx')
    expect(app.screen.has(USES_MILK)).toBe(true)
    await app.type('Ingredients, one per line', RECIPE.ingredients.join('\n'))
    await app.advance(1000)
    expect(app.screen.has(USES_MILK)).toBe(false)
  })

  it('a recipe without it says nothing', async () => {
    const fake = await openPanel()
    fake.reply = () => answerOf(MILKY)
    await write(fake.app)
    expect(fake.app.route().file).toBe('app/recipe/new.tsx')
    expect(document.body.textContent).not.toContain('You said you')
  })

  // A tag is free text and can hold a name. The consent and PRIVACY.md do not name it, so it stays on the device.
  it.each([true, false])('a tag to skip is in no preview and no request, but the form still names it (agreed: %s)', async (agreed) => {
    const fake = await openPanel({ agreed, settings: { meal_plan: { exclude_ingredients: ['peanut'], exclude_tags: ['bo-hates-it'] } } })
    const { app } = fake
    const TAG = /bo-hates-it/i
    expect(app.screen.has('Leaves out: peanut')).toBe(true)
    await app.press('See exactly what is sent')
    expect(app.screen.has(/"leaveOut":\["peanut"\]/)).toBe(true)
    expect(document.body.textContent).not.toMatch(TAG)
    await app.press('Write a recipe')
    if (!agreed) {
      expect(app.screen.has(CONSENT_TITLE)).toBe(true)
      expect(document.body.textContent).not.toMatch(TAG)
      await app.press('Agree and send')
    }
    await pinIfAsked(app)
    await app.advance(1000)
    expect(messages(fake)).toHaveLength(1)
    expect(JSON.stringify(messages(fake))).not.toMatch(TAG)
    expect(dataOf(bodyOf(fake))).toMatchObject({ leaveOut: ['peanut'] })
    expect(app.route().file).toBe('app/recipe/new.tsx')
    expect(document.body.textContent).toMatch(TAG)
  })
})

describe('the consent', () => {
  it('Not now sends nothing, stores nothing and asks for no PIN; the next tap asks again', async () => {
    const fake = await openPanel({ agreed: false })
    const { app } = fake
    for (const button of ['Write a recipe', 'Write a recipe']) {
      await app.press(button)
      expect(app.screen.has(CONSENT_TITLE)).toBe(true)
      await app.press('Not now')
      await app.advance(1000)
      expect(app.screen.has(CONSENT_TITLE)).toBe(false)
      expect(pinIsUp(app)).toBe(false)
      expect(app.screen.getByLabel('Write a recipe').getAttribute('aria-disabled')).not.toBe('true')
    }
    expect(fake.asked).toEqual([])
    expect(kv(app, 'ai.consent')).toBeNull()
  })

  it('Agree and send shows the real request, asks for one PIN, stores the consent and sends exactly that', async () => {
    const fake = await openPanel({ agreed: false, mode: 'shared' })
    const { app } = fake
    await app.press('Write a recipe')
    await app.press('See exactly what is sent')
    const shown = app.screen.getByText(/"use":\["eggs","spinach"\]/).textContent!
    await app.press('Agree and send')
    await app.advance(1000)
    expect(pinIsUp(app)).toBe(true)
    // The PIN decides. Until then nothing is stored and nothing is sent.
    expect(kv(app, 'ai.consent')).toBeNull()
    expect(fake.asked).toEqual([])
    expect(await pinIfAsked(app)).toBe(true)
    await app.advance(1000)
    expect(pinIsUp(app)).toBe(false)
    expect(JSON.parse(kv(app, 'ai.consent')!)).toMatchObject({ provider: 'anthropic', version: 1 })
    expect(messages(fake)).toHaveLength(1)
    expect(shown).toBe(`${bodyOf(fake).system}\n\n${bodyOf(fake).messages[0].content}`)
    expect(app.route().file).toBe('app/recipe/new.tsx')
  })

  it('a wrong person at the PIN pad: no consent and no request', async () => {
    const fake = await openPanel({ agreed: false })
    const { app } = fake
    await app.press('Write a recipe')
    await app.press('Agree and send')
    await app.advance(1000)
    await app.press('Cancel')
    await app.advance(1000)
    expect(kv(app, 'ai.consent')).toBeNull()
    expect(fake.asked).toEqual([])
    expect(app.screen.queryByLabel('Write a recipe')).not.toBeNull()
  })

  it('without a PIN on the device nobody can agree', async () => {
    const fake = await openPanel({ agreed: false, pin: false })
    const { app } = fake
    await app.press('Write a recipe')
    await app.press('Agree and send')
    await app.advance(1000)
    expect(app.natives.alerts.at(-1)).toMatchObject({ title: 'Set a PIN first' })
    await app.answerAlert('Cancel')
    expect(kv(app, 'ai.consent')).toBeNull()
    expect(fake.asked).toEqual([])
  })

  it('the sheet holds the screensaver back while it is up, and only then', async () => {
    const { app } = await openPanel({ agreed: false })
    // After the start of the app, which loads its modules anew.
    const { presentation } = await import('../../lib/screensaver/presented')
    const before = presentation.registeredCount()
    await app.press('Write a recipe')
    expect(presentation.registeredCount()).toBe(before + 1)
    await app.press('Not now')
    await app.advance(1000)
    expect(presentation.registeredCount()).toBe(before)
  })

  it('to an earlier text does not count', async () => {
    const fake = await openPanel({ kv: consent({ version: 0 }) })
    await fake.app.press('Write a recipe')
    expect(fake.app.screen.has(CONSENT_TITLE)).toBe(true)
    await fake.app.press('Not now')
    await fake.app.advance(1000)
    expect(fake.asked).toEqual([])
  })

  it('the app goes to the background while the sheet is up: the sheet is gone and nothing is sent', async () => {
    const fake = await openPanel({ agreed: false })
    const { app } = fake
    await app.press('Write a recipe')
    await appState(app, 'background')
    await appState(app, 'active')
    await app.advance(1000)
    expect(app.screen.has(CONSENT_TITLE)).toBe(false)
    expect(app.screen.has(LEFT_APP)).toBe(true)
    expect(kv(app, 'ai.consent')).toBeNull()
    expect(fake.asked).toEqual([])
  })
})

describe('who may see and use it', () => {
  const CLOSED_CASES: Array<[string, Over]> = [
    ['no key', { key: null }],
    ['a note of a key that is not on this device', { key: null, kv: { 'ai.keySaved.anthropic': '1' } }],
    ['the Labs switch off', { kv: { 'labs.ai': '0' } }],
    ['a child', { who: 'Bo' }],
    ['nobody chose it', { source: 'off' }],
    ["Apple's model chosen, and not there", { source: 'apple' }],
    ['a value from another version', { source: 'openai' }],
  ]
  it.each(CLOSED_CASES)('%s: no button, and nothing is sent', async (_name, over) => {
    const fake = await start(over)
    await choose(fake.app)
    expect(fake.app.screen.queryByLabel(NEW)).toBeNull()
    expect(fake.app.screen.queryByLabel('Add a recipe')).not.toBeNull()
    expect(fake.asked).toEqual([])
  })

  it('there is no "Photo" button: nobody reads a photo yet', async () => {
    const fake = await openPanel()
    expect(fake.app.screen.queryByLabel('Photo')).toBeNull()
  })

  it('one failed look into the Keychain hides the button only until the app comes back', async () => {
    const { app } = await openPanel()
    app.allowConsoleError(/Keychain/)
    const { keychain } = app.natives
    const real = keychain.get.bind(keychain)
    keychain.get = (name) => {
      if (name === KEY_NAME) throw new Error('errSecInteractionNotAllowed')
      return real(name)
    }
    const { addAiUsage } = await import('../../lib/ai/settings')
    const { getDb } = await import('../../lib/db/client')
    await act(async () => addAiUsage(await getDb(), null, new Date()))
    await app.advance(1000)
    expect(app.screen.queryByLabel('Write a recipe')).toBeNull()
    expect(app.screen.queryByLabel(NEW)).toBeNull()
    keychain.get = real
    await appState(app, 'background')
    await appState(app, 'active')
    await app.advance(1000)
    expect(app.screen.queryByLabel(NEW)).not.toBeNull()
  })

  it('the button goes when the key is removed', async () => {
    const fake = await openPanel()
    const { app } = fake
    const { removeAiKey } = await import('../../components/ai/aiRuntime')
    await act(async () => void (await removeAiKey('anthropic')))
    await app.advance(1000)
    expect(app.natives.keychain.get(KEY_NAME)).toBeUndefined()
    expect(app.screen.queryByLabel('Write a recipe')).toBeNull()
    expect(app.screen.queryByLabel(NEW)).toBeNull()
  })

  it('a shared display asks for the PIN each time, and a cancelled PIN sends nothing', async () => {
    const fake = await openPanel({ mode: 'shared' })
    const { app } = fake
    await app.press('Write a recipe')
    await app.advance(1000)
    expect(pinIsUp(app)).toBe(true)
    await app.press('Cancel')
    await app.advance(1000)
    expect(messages(fake)).toEqual([])
    fake.reply = () => answerOf({}, { stop_reason: 'refusal' })
    for (let n = 1; n <= 2; n++) {
      expect(await write(app, n === 1 ? 'Write a recipe' : 'Try again')).toBe(true)
      expect(messages(fake)).toHaveLength(n)
    }
  })

  it('a shared display without a PIN: nobody', async () => {
    const fake = await openPanel({ mode: 'shared', pin: false })
    await fake.app.press('Write a recipe')
    await fake.app.advance(1000)
    expect(fake.app.natives.alerts.at(-1)).toMatchObject({ title: 'Set a PIN first' })
    await fake.app.answerAlert('Cancel')
    expect(fake.asked).toEqual([])
  })
})

describe("the choice between Apple's model and the provider", () => {
  const checked = (app: App) => {
    const on = Array.from(document.querySelectorAll('[role="radio"]')).filter((e) => e.getAttribute('aria-checked') === 'true')
    expect(app.screen.has('Write new recipes with')).toBe(true)
    return on.map((e) => e.getAttribute('aria-label')!.split('.')[0])
  }

  it('is off at first; both are offered, and what is chosen is what writes', async () => {
    const model = new FakeModel()
    const fake = await start({ source: 'off', appleModel: model })
    const { app } = fake
    await app.navigate('/settings/recipe-ideas')
    expect(checked(app)).toEqual(['Off'])
    expect(app.screen.queryByLabel(APPLE_SWITCH)).toBeNull()
    await app.press(Array.from(document.querySelectorAll('[role="radio"]')).find((e) => e.getAttribute('aria-label')!.startsWith('Claude.')) as HTMLElement)
    expect(kv(app, 'ai.source')).toBe('off')
    expect(await pinIfAsked(app)).toBe(true)
    expect(kv(app, 'ai.source')).toBe('provider')
    expect(checked(app)).toEqual(['Claude'])
    await choose(app)
    await app.press(NEW)
    expect(app.screen.has(WRITTEN_BY)).toBe(true)
    await write(app)
    expect(messages(fake)).toHaveLength(1)
    expect(model.asked).toEqual([])
  })

  it("Apple's model chosen: nothing is sent, also when it fails", async () => {
    const model = new FakeModel()
    const fake = await openPanel({ source: 'apple', appleModel: model })
    const { app } = fake
    expect(app.screen.has(BY_APPLE)).toBe(true)
    expect(app.screen.queryByLabel('See exactly what is sent')).toBeNull()
    await write(app)
    expect(model.asked).toHaveLength(1)
    await act(async () => model.fail('refused'))
    await app.advance(1000)
    expect(app.screen.queryByLabel('Try again')).not.toBeNull()
    expect(fake.asked).toEqual([])
  })

  it("Automatic: Apple's model while it is there, and no provider steps in after it failed", async () => {
    const model = new FakeModel()
    const fake = await openPanel({ source: 'auto', appleModel: model })
    const { app } = fake
    expect(app.screen.has(BY_APPLE)).toBe(true)
    await write(app)
    await act(async () => model.fail('refused'))
    await app.advance(1000)
    expect(fake.asked).toEqual([])
    await write(app, 'Try again')
    await act(async () => model.answer(MODEL_RECIPE))
    await app.advance(1000)
    expect(app.route().file).toBe('app/recipe/new.tsx')
    expect(fake.asked).toEqual([])
  })

  it.each([
    ['no such module', null],
    ['a device that cannot have it', new FakeModel('notEligible')],
  ])("Automatic without Apple's model (%s): the provider, and the panel says so", async (_name, appleModel) => {
    const fake = await openPanel({ source: 'auto', appleModel })
    expect(fake.app.screen.has(WRITTEN_BY)).toBe(true)
    await write(fake.app)
    expect(messages(fake)).toHaveLength(1)
  })

  it('Automatic waits for the word of the device before it names anybody', async () => {
    const model = new FakeModel()
    let tell: () => void = () => undefined
    const status = model.statusAsync
    model.statusAsync = () => new Promise((resolve) => (tell = () => void status().then(resolve)))
    const fake = await start({ source: 'auto', appleModel: model })
    await choose(fake.app)
    expect(fake.app.screen.queryByLabel(NEW)).toBeNull()
    await act(async () => tell())
    await fake.app.advance(1000)
    await fake.app.press(NEW)
    expect(fake.app.screen.has(BY_APPLE)).toBe(true)
  })

  it('Automatic names nobody when the device cannot say whether the model is there, and asks again later', async () => {
    const model = new FakeModel()
    const status = model.statusAsync
    model.statusAsync = async () => {
      throw new Error('no status')
    }
    const fake = await start({ source: 'auto', appleModel: model })
    const { app } = fake
    app.allowConsoleError(/no status/)
    await choose(app)
    expect(app.screen.queryByLabel(NEW)).toBeNull()
    model.statusAsync = status
    await appState(app, 'background')
    await appState(app, 'active')
    await app.advance(1000)
    await app.press(NEW)
    expect(app.screen.has(BY_APPLE)).toBe(true)
    expect(fake.asked).toEqual([])
  })

  it('another writer closes the open panel: nobody taps "Write a recipe" for one and gets the other', async () => {
    const fake = await openPanel({ source: 'auto', appleModel: new FakeModel() })
    const { app } = fake
    expect(app.screen.has(BY_APPLE)).toBe(true)
    const { saveRecipeSource } = await import('../../lib/recipe-ideas/source')
    const { getDb } = await import('../../lib/db/client')
    await act(async () => saveRecipeSource(await getDb(), 'provider'))
    await app.advance(1000)
    expect(app.screen.queryByLabel('Write a recipe')).toBeNull()
    await app.press(NEW)
    expect(app.screen.has(WRITTEN_BY)).toBe(true)
  })

  const newKey = async (app: App) => {
    const { saveAiKey } = await import('../../components/ai/aiRuntime')
    await act(async () => expect(await saveAiKey('anthropic', KEY)).toMatchObject({ ok: true }))
    await app.advance(1000)
  }

  it.each([
    ['provider', 'off'],
    ['auto', 'apple'],
    ['apple', 'apple'],
  ])('goes with the key: %s is %s after it, and a new key alone brings no button', async (source, after) => {
    const fake = await start({ source })
    const { app } = fake
    const { removeAiKey } = await import('../../components/ai/aiRuntime')
    await act(async () => void (await removeAiKey('anthropic')))
    expect(kv(app, 'ai.source')).toBe(after)
    await newKey(app)
    expect(app.natives.keychain.get(KEY_NAME)).toBe(KEY)
    expect(kv(app, 'ai.source')).toBe(after)
    await choose(app)
    expect(app.screen.queryByLabel(NEW)).toBeNull()
    expect(fake.asked).toEqual([])
  })

  it('from an earlier key that is not on this device does not count for a new key', async () => {
    const { app } = await start({ key: null, kv: { 'ai.keySaved.anthropic': '1' } })
    await newKey(app)
    expect(kv(app, 'ai.source')).toBe('off')
    await choose(app)
    expect(app.screen.queryByLabel(NEW)).toBeNull()
  })

  it('stays when a key is replaced by another one', async () => {
    const { app } = await start()
    await newKey(app)
    expect(kv(app, 'ai.source')).toBe('provider')
  })

  it('only the provider can write: one switch, which a parent turns on and off', async () => {
    const fake = await start({ source: 'off' })
    const { app } = fake
    await app.navigate('/settings/recipe-ideas')
    expect(app.screen.queryByLabel('Measure')).toBeNull()
    expect(app.screen.getByLabel(CLAUDE_SWITCH).getAttribute('aria-checked')).toBe('false')
    await app.press(CLAUDE_SWITCH)
    await pinIfAsked(app)
    expect(kv(app, 'ai.source')).toBe('provider')
    expect(app.screen.getByLabel(CLAUDE_SWITCH).getAttribute('aria-checked')).toBe('true')
    await app.press(CLAUDE_SWITCH)
    await pinIfAsked(app)
    expect(kv(app, 'ai.source')).toBe('off')
    // Choosing it sends nothing, not even a test.
    expect(fake.asked).toEqual([])
  })

  it('the choice changes after the panel was drawn: nothing goes to the writer that was named', async () => {
    const fake = await openPanel()
    const { app } = fake
    const other = new DatabaseSync(app.natives.dbPath)
    other.prepare("UPDATE kv SET value = 'apple' WHERE key = 'ai.source'").run()
    other.close()
    await app.press('Write a recipe')
    await app.advance(1000)
    expect(app.screen.has('What writes new recipes has changed in the settings, so nothing was written.')).toBe(true)
    expect(fake.asked).toEqual([])
  })
})

describe('nobody waits any more', () => {
  it('Cancel stops the request and says that it may be billed; the late answer opens nothing', async () => {
    const { app, late } = await waiting()
    await app.press('Cancel')
    expect(app.screen.has(AI_ERRORS.cancelled)).toBe(true)
    await late()
    expect(app.route().file).toBe('app/recipe/ideas.tsx')
    expect(app.screen.has(AI_ERRORS.cancelled)).toBe(true)
    await nothingOfIt(app)
  })

  it('an answer after the person went to another screen is thrown away', async () => {
    const { app, late } = await waiting()
    await app.navigate('/recipe')
    await late()
    expect(app.route().file).toBe('app/recipe/index.tsx')
    await nothingOfIt(app)
  })

  it('another choice of ingredients stops it', async () => {
    const { app, late } = await waiting()
    await app.press('spinach, chosen')
    await late()
    expect(app.route().file).toBe('app/recipe/ideas.tsx')
    await nothingOfIt(app)
  })

  it('the app in the background stops it, and the panel says why', async () => {
    const { fake, app, late } = await waiting()
    await appState(app, 'background')
    await late()
    await appState(app, 'active')
    expect(app.screen.has('OpenSlate was not open, so the recipe was not finished. The request may still be billed.')).toBe(true)
    await nothingOfIt(app)
    // Nothing is sent again by itself.
    await app.advance(60_000)
    expect(messages(fake)).toHaveLength(1)
  })

  it('the app in the background while the PIN pad is up: nothing is sent, also when the PIN comes after it', async () => {
    const fake = await openPanel()
    const { app } = fake
    await app.press('Write a recipe')
    await app.advance(1000)
    expect(pinIsUp(app)).toBe(true)
    await appState(app, 'background')
    await appState(app, 'active')
    await pinIfAsked(app)
    await app.advance(1000)
    expect(fake.asked).toEqual([])
    expect(app.screen.has(LEFT_APP)).toBe(true)
  })

  const CLOSES: Array<[string, () => Promise<unknown>]> = [
    ['the consent is withdrawn', async () => (await import('../../lib/ai/settings')).withdrawAiConsent(await (await import('../../lib/db/client')).getDb())],
    ['the key is removed', async () => (await import('../../components/ai/aiRuntime')).removeAiKey('anthropic')],
  ]
  it.each(CLOSES)('%s while it runs: it stops and says so', async (_name, close) => {
    const { app, late } = await waiting()
    await act(async () => void (await close()))
    await app.advance(1000)
    // Without a key the panel is gone a moment later, so it is what was said that counts.
    expect(app.natives.announcements).toContain(CLOSED)
    expect(app.screen.has(WRITING)).toBe(false)
    await late()
    expect(app.route().file).toBe('app/recipe/ideas.tsx')
    await nothingOfIt(app)
  })

  it('no answer: it ends after a minute', async () => {
    const { app } = await waiting()
    await app.advance(61_000)
    expect(app.screen.has(AI_ERRORS.timeout)).toBe(true)
    expect(app.screen.queryByLabel('Try again')).not.toBeNull()
  })
})

describe('answers that are not used', () => {
  const error = (status: number, type: string) => new Response(JSON.stringify({ type: 'error', error: { type, message: 'Marker' } }), { status })
  const BAD: Array<[string, () => Response, string]> = [
    ['cut at the limit', () => answerOf(MARKED, { stop_reason: 'max_tokens' }), AI_ERRORS.too_long],
    ['half a JSON', () => answerOf('{"title":"Marker'), AI_ERRORS.invalid_answer],
    ['a part is missing', () => answerOf({ title: 'Marker', ingredients: ['1 tbsp oil'] }), AI_ERRORS.invalid_answer],
    ['something more in it', () => answerOf({ ...MARKED, note: 'Marker' }), AI_ERRORS.invalid_answer],
    ['an end that nobody knows', () => answerOf(MARKED, { stop_reason: 'schema_enforcement_failed' }), AI_ERRORS.invalid_answer],
    ['a refusal', () => answerOf('', { stop_reason: 'refusal' }), AI_ERRORS.refused],
    ['a refused key', () => error(401, 'authentication_error'), AI_ERRORS.key_refused],
    ['no credit', () => error(402, 'billing_error'), AI_ERRORS.no_credit],
    ['too many requests', () => error(429, 'rate_limit_error'), AI_ERRORS.busy],
    ['a broken server', () => error(500, 'api_error'), AI_ERRORS.provider_problem],
  ]
  it.each(BAD)('%s: one sentence, and nothing of it is shown', async (_name, reply, text) => {
    const fake = await openPanel()
    fake.reply = reply
    await write(fake.app)
    expect(fake.app.screen.has(text)).toBe(true)
    expect(fake.app.route().file).toBe('app/recipe/ideas.tsx')
    await nothingOfIt(fake.app)
    expect(messages(fake)).toHaveLength(1)
  })
})

describe('the food settings', () => {
  const DAMAGED = { meal_plan: { exclude_ingredients: [{ name: 'peanut' }] } }

  it('are damaged: the button is off', async () => {
    const fake = await openPanel({ settings: DAMAGED })
    expect(fake.app.screen.has(RULES_UNREADABLE)).toBe(true)
    expect(fake.app.screen.getByLabel('Write a recipe').getAttribute('aria-disabled')).toBe('true')
    expect(fake.app.screen.queryByLabel('See exactly what is sent')).toBeNull()
  })

  it('leave out a chosen food: the panel says so, and it is not sent', async () => {
    const fake = await openPanel({ settings: { meal_plan: { exclude_ingredients: ['egg'] } } })
    const { app } = fake
    expect(app.screen.has('Uses: spinach')).toBe(true)
    expect(app.screen.has('Not used, because of your food settings: eggs')).toBe(true)
    await write(app)
    expect(dataOf(bodyOf(fake))).toEqual({ use: ['spinach'], leaveOut: ['egg'], diets: [] })
  })

  const BOTH = { meal_plan: { exclude_ingredients: ['egg', 'spinach'] } }
  it('leave out everything that was chosen: the panel says so, and the button is off', async () => {
    const fake = await openPanel({ settings: BOTH })
    expect(fake.app.screen.has(NOTHING_LEFT)).toBe(true)
    expect(fake.app.screen.getByLabel('Write a recipe').getAttribute('aria-disabled')).toBe('true')
    expect(fake.app.screen.queryByLabel('See exactly what is sent')).toBeNull()
  })

  it.each([true, false])('leave out everything since the panel was drawn: nobody is asked, and nothing is sent (agreed: %s)', async (agreed) => {
    const fake = await openPanel({ agreed })
    damage(fake.app, BOTH)
    await fake.app.press('Write a recipe')
    await fake.app.advance(1000)
    expect(fake.app.screen.has(NOTHING_LEFT)).toBe(true)
    expect(fake.app.screen.has(CONSENT_TITLE)).toBe(false)
    expect(pinIsUp(fake.app)).toBe(false)
    expect(fake.asked).toEqual([])
  })

  it('are damaged after the panel was drawn: nothing is sent', async () => {
    const fake = await openPanel()
    fake.app.allowConsoleError(/cannot be read/)
    damage(fake.app, DAMAGED)
    await write(fake.app)
    expect(fake.app.screen.has(RULES_UNREADABLE)).toBe(true)
    expect(fake.asked).toEqual([])
  })

  it('are damaged while it runs: the answer is thrown away', async () => {
    const { app, late } = await waiting()
    damage(app, DAMAGED)
    await late()
    expect(app.route().file).toBe('app/recipe/ideas.tsx')
    expect(app.screen.queryByLabel('Try again')).not.toBeNull()
    await nothingOfIt(app)
  })

  it('get a new rule while it runs: the answer is checked with it', async () => {
    const { app, late } = await waiting({ settings: {} })
    const repos = await app.repos()
    await act(async () => void (await repos.households.patchSettings({ meal_plan: { exclude_ingredients: ['egg'] } })))
    await late()
    expect(app.route().file).toBe('app/recipe/ideas.tsx')
    expect(document.body.textContent).toContain('OpenSlate threw it away.')
    await nothingOfIt(app)
  })

  // Without a consent too: nobody is asked to agree to a request that cannot be shown.
  it.each([true, false])('have a food that cannot be sent whole: nothing is sent without it (agreed: %s)', async (agreed) => {
    const fake = await openPanel({ agreed, settings: { meal_plan: { exclude_ingredients: [`${'very '.repeat(25)}peanuts`] } } })
    await fake.app.press('See exactly what is sent')
    expect(document.body.textContent).toContain('There is no request to show.')
    await write(fake.app)
    expect(fake.app.screen.has(CONSENT_TITLE)).toBe(false)
    expect(fake.app.screen.has(AI_ERRORS.not_prepared)).toBe(true)
    expect(fake.asked).toEqual([])
  })
})

describe('a build without AI, such as the store version', () => {
  afterEach(() => vi.unstubAllEnvs())

  it.each(['provider', 'auto'])('shows no button, no choice and no word about it, though everything was set up (%s)', async (source) => {
    vi.stubEnv('EXPO_PUBLIC_OPENSLATE_AI', 'off')
    const { app, asked } = await start({ source })
    await choose(app)
    expect(app.screen.queryByLabel(NEW)).toBeNull()
    expect(document.body.textContent).not.toMatch(/Claude|Anthropic|\bAI\b/)
    await app.navigate('/settings/recipe-ideas')
    expect(app.screen.has('Never suggested')).toBe(true)
    expect(app.screen.queryByLabel(CLAUDE_SWITCH)).toBeNull()
    expect(document.body.textContent).not.toMatch(/Claude|Anthropic|\bAI\b/)
    expect(asked).toEqual([])
  })
})
