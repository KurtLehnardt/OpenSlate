/**
 * "New recipe from these" with Apple's model on the device (docs/specs/recipe-ideas.md 13): journey 10, the devices that
 * have no model, and journey 11 from the button to the review form, with a stand-in for the native module.
 */
import { pbkdf2 } from '@noble/hashes/pbkdf2'
import { sha256 } from '@noble/hashes/sha2'
import { bytesToHex } from '@noble/hashes/utils'
import { act } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { FakeModel, MODEL_RECIPE } from '../../components/testing/fake-model'
import type { ModelState } from '../../modules/openslate-foundation-models'
import { SECURE_KEYS } from '../../lib/db/kv'
import { renderApp, type App } from '../harness/app'
import { seedHousehold } from '../harness/seed'
import { world, type AppStateName } from '../harness/world'

const PIN = '2468'
const salt = new Uint8Array(16).fill(7)
const PIN_RECORD = `pbkdf2-sha256$1000$${bytesToHex(salt)}$${bytesToHex(pbkdf2(sha256, PIN, salt, { c: 1000, dkLen: 32 }))}`
const NEW = 'New recipe from these'
const WRITING = 'Writing a recipe. This can take up to a minute.'
const SWITCH = 'Write new recipes with Apple Intelligence'

interface Setup {
  /** Null: the build has no such module, as on Android. */
  model: FakeModel | null
  on?: boolean
  shared?: boolean
  pin?: boolean
  child?: boolean
  settings?: unknown
}
async function launch({ model, on = true, shared = false, pin = false, child = false, settings = { meal_plan: { exclude_ingredients: ['peanut'] } } }: Setup): Promise<App> {
  return renderApp({
    seed: async (ctx) => {
      await seedHousehold(ctx)
      const kv = (key: string, value: string) => ctx.driver.run('INSERT OR REPLACE INTO kv (key, value) VALUES (?, ?)', [key, value])
      await ctx.driver.run('UPDATE households SET settings = ?', [JSON.stringify(settings)])
      if (on) await kv('ai.source', 'apple')
      await kv('device.mode', shared ? 'shared' : 'personal')
      if (pin) world().keychain.set(SECURE_KEYS.pinHash, PIN_RECORD)
      if (child) {
        const bo = await ctx.driver.get<{ id: string }>(`SELECT id FROM members WHERE name = 'Bo'`)
        await kv('current_member_id', bo!.id)
      }
    },
    natives: (w) => {
      if (model) w.nativeModules.OpenSlateFoundationModels = model
    },
  })
}
async function choose(app: App) {
  await app.navigate('/recipe/ideas')
  await app.press('Type')
  await app.type('Add an ingredient', 'eggs, spinach')
  await app.press('Show ideas')
}
async function openPanel(app: App) {
  await choose(app)
  await app.press(NEW)
}
const answer = async (app: App, model: FakeModel, recipe: object) => {
  await act(async () => model.answer(recipe))
  await app.waitForIdle()
}
const appState = async (app: App, state: AppStateName) => {
  await act(async () => {
    app.natives.appState.current = state
    for (const listener of [...app.natives.appState.listeners]) listener(state)
  })
  await app.waitForIdle()
}
const enterPin = async (app: App) => {
  for (const digit of PIN) await app.press(digit)
  await app.press('Unlock')
  await app.advance(1000)
}
const stored = (app: App) => app.db.all<{ title: string; source: string }>('SELECT title, source FROM recipes')
/** The calendar behind the screen watches for pauses for some seconds after time has passed. Let it end. */
const settles = (app: App) => app.advance(30_000)

describe('journey 10: a device without the model', () => {
  const NONE: Array<[string, FakeModel | null]> = [
    ['a build without the module', null],
    ['iPadOS 17', new FakeModel('unsupported')],
    ['a device without Apple Intelligence', new FakeModel('notEligible')],
  ]
  it.each(NONE)('%s: no button, no empty row and no word about it, also when the switch was on', async (_name, model) => {
    const app = await launch({ model })
    await choose(app)
    expect(app.screen.queryByLabel(NEW)).toBeNull()
    expect(app.screen.queryByLabel('Add a recipe')).not.toBeNull()
    expect(document.body.textContent).not.toMatch(/Apple Intelligence|\bAI\b/)
    await app.navigate('/settings/recipe-ideas')
    expect(app.screen.has('Never suggested')).toBe(true)
    expect(document.body.textContent).not.toMatch(/Apple Intelligence/)
    expect(model?.asked ?? []).toEqual([])
    await settles(app)
  })

  it.each<[ModelState, string]>([
    ['notEnabled', 'Turn on Apple Intelligence in the Settings app to write new recipes here.'],
    ['notReady', 'Apple Intelligence is still being prepared on this device. After that it can write new recipes here.'],
  ])('%s: the settings say what to do, and "What can I make?" has no button', async (state, text) => {
    const app = await launch({ model: new FakeModel(state) })
    await choose(app)
    expect(app.screen.queryByLabel(NEW)).toBeNull()
    expect(document.body.textContent).not.toMatch(/Apple Intelligence/)
    await app.navigate('/settings/recipe-ideas')
    expect(app.screen.has(text)).toBe(true)
    expect(app.screen.queryByLabel(SWITCH)).toBeNull()
    await settles(app)
  })

  it('the button comes when the model has been loaded meanwhile', async () => {
    const model = new FakeModel('notReady')
    const app = await launch({ model })
    await choose(app)
    model.state = 'available'
    await appState(app, 'background')
    await appState(app, 'active')
    expect(app.screen.queryByLabel(NEW)).not.toBeNull()
    await settles(app)
  })

  it('a language that the model does not know', async () => {
    const model = new FakeModel()
    model.language = false
    const app = await launch({ model })
    await choose(app)
    expect(app.screen.queryByLabel(NEW)).toBeNull()
    await settles(app)
  })
})

describe('the switch', () => {
  it('is off at first; a parent turns it on, and the button is there', async () => {
    const app = await launch({ model: new FakeModel(), on: false })
    await choose(app)
    expect(app.screen.queryByLabel(NEW)).toBeNull()
    await app.navigate('/settings/recipe-ideas')
    expect(app.screen.getByLabel(SWITCH).getAttribute('aria-checked')).toBe('false')
    await app.press(SWITCH)
    expect(app.screen.getByLabel(SWITCH).getAttribute('aria-checked')).toBe('true')
    await choose(app)
    expect(app.screen.queryByLabel(NEW)).not.toBeNull()
    await settles(app)
  })

  it('a child on a personal device sees neither the switch nor the button', async () => {
    const app = await launch({ model: new FakeModel(), child: true })
    await choose(app)
    expect(app.screen.queryByLabel(NEW)).toBeNull()
    await app.navigate('/settings/recipe-ideas')
    expect(app.screen.queryByLabel(SWITCH)).toBeNull()
    await settles(app)
  })

  it('on a shared display without a PIN it stays off and says why', async () => {
    const app = await launch({ model: new FakeModel(), on: false, shared: true })
    await app.navigate('/settings/recipe-ideas')
    await app.press(SWITCH)
    expect(app.natives.alerts.at(-1)).toMatchObject({ title: 'Set a PIN first' })
    await app.answerAlert('Cancel')
    expect(app.screen.getByLabel(SWITCH).getAttribute('aria-checked')).toBe('false')
    await settles(app)
  })
})

describe('journey 11: from the button to the review form', () => {
  it('shows what is used and left out, asks once also after a double tap, and saves only what a person read', async () => {
    const model = new FakeModel()
    const app = await launch({ model })
    await openPanel(app)
    for (const text of ['Uses: eggs, spinach', 'Leaves out: peanut', 'Written by Apple Intelligence on this device. Nothing is sent.']) expect(app.screen.has(text)).toBe(true)
    await app.type('Anything else?', 'in one pan')
    const button = app.screen.getByLabel('Write a recipe')
    await act(async () => {
      button.click()
      button.click()
    })
    await app.waitForIdle()
    expect(app.screen.has(WRITING)).toBe(true)
    expect(app.natives.announcements).toContain(WRITING)
    expect(model.asked).toHaveLength(1)
    expect(model.asked[0].prompt.split('\n')).toEqual(['Write one recipe.', 'The family has: eggs, spinach.', 'NEVER use: peanut.', 'The family would like: in one pan'])
    await answer(app, model, MODEL_RECIPE)
    expect(app.route().file).toBe('app/recipe/new.tsx')
    expect(app.screen.has('Written by AI. Read it before you cook.')).toBe(true)
    expect(stored(app)).toEqual([])
    await app.press('I checked the ingredients and the steps')
    await app.press('Save recipe')
    expect(stored(app)).toEqual([{ title: 'Spinach omelette', source: 'ai_generated' }])
    await settles(app)
  })

  it('a recipe that breaks an allergy rule is never shown: only why, and nothing is stored', async () => {
    const model = new FakeModel()
    const app = await launch({ model })
    await openPanel(app)
    await app.press('Write a recipe')
    await answer(app, model, { ...MODEL_RECIPE, title: 'Marker omelette', ingredients: [...MODEL_RECIPE.ingredients, { amount: '1', unit: 'tbsp', item: 'peanut butter' }] })
    expect(app.route().file).toBe('app/recipe/ideas.tsx')
    const why = 'The recipe contained peanut, which your family leaves out. OpenSlate threw it away.'
    expect(app.screen.has(why)).toBe(true)
    expect(app.natives.announcements).toContain(why)
    expect(document.body.textContent).not.toMatch(/Marker|tbsp|Beat the eggs/)
    expect(app.natives.announcements.join(' ')).not.toMatch(/Marker/)
    expect(stored(app)).toEqual([])
    // Not asked again by itself.
    expect(model.asked).toHaveLength(1)
    await app.press('Try again')
    expect(model.asked).toHaveLength(2)
    await answer(app, model, MODEL_RECIPE)
    expect(app.route().file).toBe('app/recipe/new.tsx')
    await settles(app)
  })

  it('a rule that is added while the model writes counts', async () => {
    const model = new FakeModel()
    const app = await launch({ model, settings: {} })
    await openPanel(app)
    await app.press('Write a recipe')
    const repos = await app.repos()
    await act(async () => void (await repos.households.patchSettings({ meal_plan: { exclude_ingredients: ['egg'] } })))
    await answer(app, model, MODEL_RECIPE)
    expect(app.route().file).toBe('app/recipe/ideas.tsx')
    expect(document.body.textContent).toContain('OpenSlate threw it away.')
    await settles(app)
  })

  it('damaged food settings: the model is not asked', async () => {
    const model = new FakeModel()
    const app = await launch({ model, settings: { meal_plan: { exclude_ingredients: [{ name: 'peanut' }] } } })
    await openPanel(app)
    expect(app.screen.has('The family’s food settings cannot be read, so no recipe can be written.')).toBe(true)
    expect(app.screen.getByLabel('Write a recipe').getAttribute('aria-disabled')).toBe('true')
    expect(model.asked).toEqual([])
    await settles(app)
  })

  it('an answer of the model that is no recipe is thrown away with a sentence', async () => {
    const model = new FakeModel()
    const app = await launch({ model })
    await openPanel(app)
    await app.press('Write a recipe')
    await act(async () => model.fail('refused'))
    await app.waitForIdle()
    expect(app.screen.has('Apple’s model declined to write this recipe, so try other ingredients or another wish.')).toBe(true)
    await app.press('Show my own recipes')
    expect(app.route().file).toBe('app/recipe/index.tsx')
    await settles(app)
  })
})

describe('a build without AI, such as the store version', () => {
  afterEach(() => vi.unstubAllEnvs())

  it('shows no button, no row and no word about the model, and does not ask it anything, though the switch was on', async () => {
    vi.stubEnv('EXPO_PUBLIC_OPENSLATE_AI', 'off')
    const model = new FakeModel()
    const app = await launch({ model })
    await choose(app)
    expect(app.screen.queryByLabel(NEW)).toBeNull()
    expect(app.screen.queryByLabel('Add a recipe')).not.toBeNull()
    expect(document.body.textContent).not.toMatch(/Apple Intelligence|\bAI\b/)
    await app.navigate('/settings/recipe-ideas')
    expect(app.screen.has('Never suggested')).toBe(true)
    expect(app.screen.queryByLabel(SWITCH)).toBeNull()
    expect(app.screen.queryByLabel('Measure')).toBeNull()
    expect(document.body.textContent).not.toMatch(/Apple Intelligence/)
    // Not even whether it is there, and also not when the app comes back.
    await appState(app, 'background')
    await appState(app, 'active')
    expect(model.statusAsked).toBe(0)
    expect(model.asked).toEqual([])
    const { getDb } = await import('../../lib/db/client')
    const { loadRecipeSource } = await import('../../lib/recipe-ideas/source')
    expect(await loadRecipeSource(await getDb())).toBe('off')
    await settles(app)
  })
})

describe('nobody waits any more', () => {
  const STOPS: Array<[string, (app: App) => Promise<unknown>]> = [
    ['Cancel', (app) => app.press('Cancel')],
    ['another screen', (app) => app.navigate('/recipe')],
    ['the app in the background', (app) => appState(app, 'background')],
    ['another choice', (app) => app.press('spinach, chosen')],
  ]
  it.each(STOPS)('%s stops the model, and its answer opens nothing', async (_name, stop) => {
    const model = new FakeModel()
    const app = await launch({ model })
    await openPanel(app)
    await app.press('Write a recipe')
    await stop(app)
    expect(model.cancelled).toEqual([model.asked[0].id])
    const before = app.route().file
    await answer(app, model, MODEL_RECIPE)
    expect(app.route().file).toBe(before)
    expect(app.screen.queryByText('Written by AI. Read it before you cook.')).toBeNull()
    const { hasPendingDraft } = await import('../../lib/recipe-import/draft')
    expect(hasPendingDraft()).toBe(false)
    if (before === 'app/recipe/ideas.tsx') expect(app.screen.has(WRITING)).toBe(false)
    await settles(app)
  })

  it('after the background the panel says why there is no recipe, and the late answer does not change that', async () => {
    const model = new FakeModel()
    const app = await launch({ model })
    await openPanel(app)
    await app.press('Write a recipe')
    await appState(app, 'background')
    await answer(app, model, MODEL_RECIPE)
    await appState(app, 'active')
    expect(app.screen.has('OpenSlate was not open, so the recipe was not finished.')).toBe(true)
    expect(app.screen.queryByLabel('Try again')).not.toBeNull()
    await settles(app)
  })
})

describe('a shared display', () => {
  it('asks for the PIN each time, and a cancelled PIN asks no model', async () => {
    const model = new FakeModel()
    const app = await launch({ model, shared: true, pin: true })
    await openPanel(app)
    await app.press('Write a recipe')
    expect(app.screen.queryByLabel('Unlock')).not.toBeNull()
    await app.press('Cancel')
    await app.advance(1000)
    expect(model.asked).toEqual([])

    for (let n = 1; n <= 2; n++) {
      await app.press(n === 1 ? 'Write a recipe' : 'Try again')
      expect(model.asked).toHaveLength(n - 1)
      await enterPin(app)
      expect(model.asked).toHaveLength(n)
      await act(async () => model.fail('refused'))
      await app.waitForIdle()
    }
    await settles(app)
  })

  it('without a PIN the model is not asked, also with the profile of a parent', async () => {
    const model = new FakeModel()
    const app = await launch({ model, shared: true })
    await openPanel(app)
    await app.press('Write a recipe')
    expect(app.natives.alerts.at(-1)).toMatchObject({ title: 'Set a PIN first' })
    await app.answerAlert('Cancel')
    expect(model.asked).toEqual([])
    await settles(app)
  })
})

it('the measurement of a development build shows numbers, stores nothing and stops when the person leaves', async () => {
  const model = new FakeModel()
  const app = await launch({ model })
  await app.navigate('/settings/recipe-ideas')
  await app.press('Measure')
  expect(model.asked).toHaveLength(1)
  await answer(app, model, MODEL_RECIPE)
  expect(app.screen.text()).toContain('Recipes: 1, passed the check: 1')
  expect(app.screen.text()).not.toMatch(/omelette|spinach/i)
  expect(model.asked).toHaveLength(2)
  await app.navigate('/recipe')
  expect(model.cancelled).toEqual([model.asked[1].id])
  expect(stored(app)).toEqual([])
  await settles(app)
})
