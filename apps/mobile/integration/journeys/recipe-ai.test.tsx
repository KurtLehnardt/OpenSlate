/**
 * Recipes that an AI wrote (docs/specs/recipe-ideas.md 13): journey 11, the review form, and the part of journey 13
 * for the PIN of each request. The way from the button is in recipe-new.test.tsx. Here the journeys call
 * `writeNewRecipe` with a fake writer and open the form with its draft.
 */
import { pbkdf2 } from '@noble/hashes/pbkdf2'
import { sha256 } from '@noble/hashes/sha2'
import { bytesToHex } from '@noble/hashes/utils'
import { act } from 'react'
import { describe, expect, it } from 'vitest'
import { renderApp, type App } from '../harness/app'
import { seedHousehold, type SeedFn } from '../harness/seed'
import { world } from '../harness/world'
import { SECURE_KEYS } from '../../lib/db/kv'
import { ALLERGY_DISCLAIMER } from '../../lib/meal-plan/settings'
import { GOOD_ANSWER, PAYLOAD, answered, fakeWriter } from '../../lib/recipe-ideas/testing/fake-writer'
import type { NewRecipeResult } from '../../lib/recipe-ideas/new-recipe'
import type { RecipeAnswer } from '../../lib/ai/types'
import { longText, typeLong } from '../harness/long-text'

const family =
  (settings: unknown): SeedFn =>
  async (ctx) => {
    await seedHousehold(ctx)
    await ctx.driver.run('UPDATE households SET settings = ?', [JSON.stringify(settings)])
  }
const NO_PEANUTS = { meal_plan: { exclude_ingredients: ['peanut'] } }

const WITH_PASTE: RecipeAnswer = { ...GOOD_ANSWER, ingredients: [...GOOD_ANSWER.ingredients, '1 tbsp curry paste', '1 pinch asafoetida'] }
const TICK = 'I checked the ingredients and the steps'

/** What hooks/useNewRecipe.ts does with the answer of a model. */
async function open(app: App, answer: RecipeAnswer): Promise<NewRecipeResult> {
  const { writeNewRecipe } = await import('../../lib/recipe-ideas/new-recipe')
  const { rulesForCheck } = await import('../../lib/recipe-ideas/food-check')
  const { setPendingDraft } = await import('../../lib/recipe-import/draft')
  const repos = await app.repos()
  const result = await writeNewRecipe({
    writer: fakeWriter(answered(answer)),
    payload: PAYLOAD,
    access: async () => 'allowed',
    rules: async () => rulesForCheck((await repos.households.get())?.settings),
    signal: new AbortController().signal,
  })
  if (result.kind === 'review') {
    setPendingDraft(result.draft)
    await app.navigate('/recipe/new?import=1')
  }
  return result
}

const recipes = (app: App) => app.db.all<{ title: string; source: string; tags: string; ingredients: string }>('SELECT title, source, tags, ingredients FROM recipes')
const canSave = (app: App) => app.screen.getByLabel('Save recipe').getAttribute('aria-disabled') !== 'true'

describe('journey 11: the review of a generated recipe', () => {
  it('saving needs the box; the saved recipe is marked everywhere and stays marked', async () => {
    const app = await renderApp({ seed: family(NO_PEANUTS) })
    await app.navigate('/recipe')
    await open(app, WITH_PASTE)
    for (const text of ['Written by AI. Read it before you cook.', ALLERGY_DISCLAIMER, 'OpenSlate cannot recognize every food. Read the ingredients and the steps above.', 'Check them for: peanut.', 'Check these ingredients (2)', '"curry paste": read the label.', '"asafoetida": OpenSlate does not know this ingredient.']) {
      expect(app.screen.has(text)).toBe(true)
    }
    expect(app.screen.has(/Use a food thermometer/)).toBe(true)
    expect(app.screen.queryByLabel('Import a recipe')).toBeNull()
    expect(canSave(app)).toBe(false)
    expect(recipes(app)).toEqual([])

    await app.press(TICK)
    expect(canSave(app)).toBe(true)
    await app.press('Save recipe')
    expect(recipes(app)).toEqual([{ title: 'Spinach omelette', source: 'ai_generated', tags: '[]', ingredients: expect.stringContaining('curry paste') }])

    // The list, the page of the recipe, and after an edit.
    expect(app.screen.getByLabel('Open recipe: Spinach omelette. Written by AI')).toBeTruthy()
    await app.press('Edit recipe: Spinach omelette')
    expect(app.screen.has('Written by AI. Read it before you cook.')).toBe(false)
    await app.type('Recipe title', 'Green omelette')
    await app.press('Save recipe')
    expect(recipes(app)).toMatchObject([{ title: 'Green omelette', source: 'ai_generated' }])
    await app.press('Open recipe: Green omelette. Written by AI')
    expect(app.screen.getByLabel('Written by AI')).toBeTruthy()

    // A backup and a restore.
    const { getDb } = await import('../../lib/db/client')
    const { exportJson, importBackup } = await import('../../lib/db/backup')
    const file = JSON.parse(JSON.stringify(await exportJson(await getDb())))
    await act(async () => void (await importBackup(await getDb(), file)))
    await app.relaunch()
    expect(recipes(app)).toMatchObject([{ title: 'Green omelette', source: 'ai_generated' }])
  })

  it('a change runs the check again: a new thing to look at takes the tick away, a peanut blocks', async () => {
    const app = await renderApp({ seed: family(NO_PEANUTS) })
    await app.navigate('/recipe')
    await open(app, WITH_PASTE)
    await app.press(TICK)
    const lines = WITH_PASTE.ingredients.join('\n')
    await typeLong(app, 'Ingredients, one per line', `${lines}\n1 cup granola`)
    expect(app.screen.has('Check these ingredients (3)')).toBe(true)
    expect(canSave(app)).toBe(false)

    await app.press(TICK)
    await typeLong(app, 'Instructions, one step per line', `${WITH_PASTE.steps.join('\n')}\nTop with peanuts.`)
    expect(app.screen.has('This recipe contains peanut, which your family leaves out: "Top with peanuts."')).toBe(true)
    expect(app.screen.queryByLabel(TICK)).toBeNull()
    expect(canSave(app)).toBe(false)
    expect(recipes(app)).toEqual([])

    await typeLong(app, 'Instructions, one step per line', WITH_PASTE.steps.join('\n'))
    await typeLong(app, 'Ingredients, one per line', GOOD_ANSWER.ingredients.join('\n'))
    // Nothing is left to look at, and the family's rules still need a person.
    expect(app.screen.has(/Check these ingredients/)).toBe(false)
    expect(app.screen.has('Check them for: peanut.')).toBe(true)
    expect(canSave(app)).toBe(false)
    await app.press(TICK)
    expect(canSave(app)).toBe(true)
    // A tick is for the text that was read.
    await typeLong(app, 'Instructions, one step per line', `${WITH_PASTE.steps.join('\n')}\nServe warm.`)
    expect(canSave(app)).toBe(false)
    await app.press(TICK)
    await app.press('Save recipe')
    expect(recipes(app)).toHaveLength(1)
  })

  it('Save checks against the settings in the database, also when the screen does not know them yet', async () => {
    const app = await renderApp({ seed: family({}) })
    await app.navigate('/recipe')
    await open(app, GOOD_ANSWER)
    // A family without food rules has nothing to compare, so there is no box.
    expect(app.screen.queryByLabel(TICK)).toBeNull()
    expect(canSave(app)).toBe(true)
    // Past the change bus, as if the change had not reached the screen.
    const { getDb } = await import('../../lib/db/client')
    const db = await getDb()
    const { createRepos } = await import('../../lib/db/repos')
    const real = createRepos(db).households
    const { getRepos } = await import('../../lib/db/client')
    const shared = await getRepos()
    const get = shared.households.get
    shared.households.get = async () => ({ ...(await real.get())!, settings: { meal_plan: { exclude_ingredients: ['egg'] } } }) as never
    try {
      await app.press('Save recipe')
    } finally {
      shared.households.get = get
    }
    expect(app.natives.alerts.at(-1)).toMatchObject({ title: 'Recipe not saved', message: expect.stringContaining('contains egg') })
    expect(recipes(app)).toEqual([])
    await app.answerAlert('OK')
  })

  it('a rule that arrives in the same moment as the tap on Save needs a new tick', async () => {
    const app = await renderApp({ seed: family(NO_PEANUTS) })
    await app.navigate('/recipe')
    await open(app, GOOD_ANSWER)
    await app.press(TICK)
    expect(canSave(app)).toBe(true)
    const { getRepos } = await import('../../lib/db/client')
    const { households } = await getRepos()
    await act(async () => {
      // The recipe has no kiwi, so only the missing tick can stop it.
      void households.patchSettings({ meal_plan: { exclude_ingredients: ['peanut', 'kiwi'] } })
      app.screen.getByLabel('Save recipe').click()
    })
    await app.advance(2000)
    expect(app.natives.alerts.at(-1)).toMatchObject({ title: 'Recipe not saved', message: expect.stringContaining(TICK) })
    expect(recipes(app)).toEqual([])
    await app.answerAlert('OK')
    expect(app.screen.has('Check them for: peanut, kiwi.')).toBe(true)
    expect(canSave(app)).toBe(false)
    await app.press(TICK)
    await app.press('Save recipe')
    expect(recipes(app)).toHaveLength(1)
    await app.advance(11_000)
  })

  it('two taps on Save in the same moment store one recipe', async () => {
    const app = await renderApp({ seed: family(NO_PEANUTS) })
    await app.navigate('/recipe')
    await open(app, GOOD_ANSWER)
    await app.press(TICK)
    const twice = async () => {
      const button = app.screen.getByLabel('Save recipe')
      await act(async () => {
        button.click()
        button.click()
      })
      await app.advance(2000)
    }
    await twice()
    expect(recipes(app)).toHaveLength(1)
    // The same form without an AI.
    await app.navigate('/recipe/new')
    await app.type('Recipe title', 'Toast')
    await twice()
    expect(recipes(app).map((r) => r.title).sort()).toEqual(['Spinach omelette', 'Toast'])
    await app.advance(11_000)
  })

  it('Save works again after it was refused', async () => {
    const app = await renderApp({ seed: family({}) })
    await app.navigate('/recipe/new')
    await app.type('Recipe title', 'Toast')
    const { getRepos } = await import('../../lib/db/client')
    const repos = await getRepos()
    const create = repos.recipes.create
    repos.recipes.create = async () => {
      throw new Error('The disk is full')
    }
    try {
      await app.press('Save recipe')
    } finally {
      repos.recipes.create = create
    }
    expect(app.natives.alerts.at(-1)).toMatchObject({ title: 'Could not save recipe', message: 'The disk is full' })
    await app.answerAlert('OK')
    await app.press('Save recipe')
    expect(recipes(app)).toMatchObject([{ title: 'Toast', source: 'manual' }])
    await app.advance(11_000)
  })

  it('closing asks, and leaves no trace', async () => {
    const app = await renderApp({ seed: family(NO_PEANUTS) })
    await app.navigate('/recipe')
    await open(app, WITH_PASTE)
    await app.press('Cancel and throw away')
    expect(app.natives.alerts.at(-1)).toMatchObject({ title: 'Throw this recipe away?', open: true })
    await app.answerAlert('Throw away')
    expect(app.route().file).toBe('app/recipe/index.tsx')
    expect(recipes(app)).toEqual([])
    await app.navigate('/recipe/new?import=1')
    expect((app.screen.getByLabel('Recipe title') as HTMLInputElement).value).toBe('')
  })

  it('a recipe that breaks a rule reaches no form', async () => {
    const app = await renderApp({ seed: family(NO_PEANUTS) })
    await app.navigate('/recipe')
    expect(await open(app, { ...GOOD_ANSWER, steps: [...GOOD_ANSWER.steps, 'Top with peanuts.'] })).toMatchObject({ kind: 'rejected' })
    expect(app.route().file).toBe('app/recipe/index.tsx')
    expect(recipes(app)).toEqual([])
  })

  it('says what it removed and what it cannot confirm, and adds no tag', async () => {
    const app = await renderApp({ seed: family({ meal_preferences: { dietary_restrictions: ['kosher'] } }) })
    await app.navigate('/recipe')
    await open(app, { ...GOOD_ANSWER, steps: [...GOOD_ANSWER.steps, 'Store in the fridge for 3 days.'] })
    expect(app.screen.has('OpenSlate removed a storage tip.')).toBe(true)
    expect(app.screen.has('OpenSlate cannot confirm that this is kosher. Add the tag yourself if it is.')).toBe(true)
    expect(app.screen.has('Check that they are: kosher.')).toBe(true)
    expect(longText(app, 'Instructions, one step per line')).not.toContain('Store')
    await app.press(TICK)
    await app.press('Save recipe')
    expect(recipes(app)).toMatchObject([{ tags: '[]', source: 'ai_generated' }])
  })
})

it('a food that the app does not know is said on the review and in the settings, and new rules take the tick away', async () => {
  const app = await renderApp({ seed: family({ meal_plan: { exclude_ingredients: ['blorf'] } }) })
  await app.navigate('/recipe')
  await open(app, GOOD_ANSWER)
  const unknown = '"blorf" is not a food this app knows. Only recipes with exactly this name are left out.'
  expect(app.screen.has('Check them for: blorf.')).toBe(true)
  expect(app.screen.has(unknown)).toBe(true)
  await app.press(TICK)
  expect(canSave(app)).toBe(true)
  const { getRepos } = await import('../../lib/db/client')
  await act(async () => void (await (await getRepos()).households.patchSettings({ meal_plan: { exclude_ingredients: ['blorf', 'kiwi'] } })))
  await app.advance(1000)
  expect(app.screen.has('Check them for: blorf, kiwi.')).toBe(true)
  expect(canSave(app)).toBe(false)
  await app.press('Cancel and throw away')
  await app.answerAlert('Throw away')
  await app.navigate('/settings/meal-planning')
  expect(app.screen.has(unknown)).toBe(true)
  // The calendar behind watches for pauses for ten seconds after it read ahead.
  await app.advance(11_000)
})

describe('journey 13: the PIN for each request', () => {
  const PIN = '2468'
  const salt = new Uint8Array(16).fill(7)
  const PIN_RECORD = `pbkdf2-sha256$1000$${bytesToHex(salt)}$${bytesToHex(pbkdf2(sha256, PIN, salt, { c: 1000, dkLen: 32 }))}`

  it('a shared display asks again although the PIN was just entered, and Cancel sends nothing', async () => {
    const app = await renderApp({
      seed: async (ctx) => {
        await seedHousehold(ctx)
        await ctx.driver.run(`INSERT OR REPLACE INTO kv (key, value) VALUES ('device.mode', 'shared')`)
        world().keychain.set(SECURE_KEYS.pinHash, PIN_RECORD)
      },
    })
    const { writeNewRecipe } = await import('../../lib/recipe-ideas/new-recipe')
    const { requireAiAccess } = await import('../../lib/recipe-ideas/ai-access')
    const { effectiveDeviceMode } = await import('../../lib/device-mode-store')
    const { getDb } = await import('../../lib/db/client')
    const writer = fakeWriter(answered(GOOD_ANSWER))
    const request = async () => {
      let result: NewRecipeResult | undefined
      await act(async () => {
        void writeNewRecipe({
          writer,
          payload: PAYLOAD,
          access: () => requireAiAccess({ role: 'admin' }, async () => effectiveDeviceMode(await getDb(), { isPad: true })),
          rules: async () => ({}),
          signal: new AbortController().signal,
        }).then((r) => (result = r))
      })
      await app.advance(1000)
      return () => result
    }
    // The admin areas are open, as for a parent who just changed a setting.
    const { requireAdminAccess } = await import('../../lib/pin-guard')
    let open: boolean | undefined
    await act(async () => void requireAdminAccess('Household settings').then((ok) => (open = ok)))
    await app.advance(1000)
    for (const digit of PIN) await app.press(digit)
    await app.press('Unlock')
    await app.advance(30_000)
    expect(open).toBe(true)

    for (let n = 1; n <= 2; n++) {
      const result = await request()
      expect(app.screen.queryByLabel('Unlock')).not.toBeNull()
      expect(writer.asked).toHaveLength(n - 1)
      for (const digit of PIN) await app.press(digit)
      await app.press('Unlock')
      await app.advance(30_000)
      expect(result()).toMatchObject({ kind: 'review' })
      expect(writer.asked).toHaveLength(n)
    }
    const denied = await request()
    await app.press('Cancel')
    await app.advance(30_000)
    expect(denied()).toEqual({ kind: 'denied' })
    expect(writer.asked).toHaveLength(2)
  })

  it('a shared display without a PIN sends nothing, also with the profile of a parent', async () => {
    const app = await renderApp({
      seed: async (ctx) => {
        await seedHousehold(ctx)
        await ctx.driver.run(`INSERT OR REPLACE INTO kv (key, value) VALUES ('device.mode', 'shared')`)
      },
    })
    const { writeNewRecipe } = await import('../../lib/recipe-ideas/new-recipe')
    const { requireAiAccess } = await import('../../lib/recipe-ideas/ai-access')
    const { effectiveDeviceMode } = await import('../../lib/device-mode-store')
    const { getDb } = await import('../../lib/db/client')
    const writer = fakeWriter(answered(GOOD_ANSWER))
    const result = await writeNewRecipe({
      writer,
      payload: PAYLOAD,
      access: () => requireAiAccess({ role: 'admin' }, async () => effectiveDeviceMode(await getDb(), { isPad: true })),
      rules: async () => ({}),
      signal: new AbortController().signal,
    })
    expect(result).toEqual({ kind: 'no_pin' })
    expect(app.screen.queryByLabel('Unlock')).toBeNull()
    expect(writer.asked).toEqual([])
  })
})

it('a recipe that nobody generated has no mark, and the plain form no AI text', async () => {
  const app = await renderApp({ seed: family(NO_PEANUTS) })
  await app.navigate('/recipe/new')
  expect(app.screen.queryByLabel('Import a recipe')).not.toBeNull()
  expect(document.body.textContent).not.toMatch(/\bAI\b/)
  await app.type('Recipe title', 'Peanut soup')
  await app.press('Save recipe')
  expect(recipes(app)).toMatchObject([{ title: 'Peanut soup', source: 'manual' }])
  await app.navigate('/recipe')
  expect(document.body.textContent).not.toMatch(/\bAI\b/)
})
