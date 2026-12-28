/**
 * Recipe ideas (docs/specs/recipe-ideas.md 13): journey 8, speaking on "What can I make?", with a stand-in for the
 * openslate-speech module. What the module itself does is read from its source in modules/openslate-speech/on-device.test.ts.
 */
import { act } from 'react'
import { describe, expect, it } from 'vitest'
import { FakeSpeech } from '../../components/testing/fake-speech'
import { renderApp, type App } from '../harness/app'
import { seedHousehold, type SeedFn } from '../harness/seed'
import type { AppStateName, World } from '../harness/world'

const NOW = '2026-10-14T11:00:00'
const RECIPES: Array<[string, string[]]> = [
  ['Omelet', ['2 eggs', '1 cup spinach']],
  ['Pancakes', ['2 eggs', '1 cup flour', '1 cup milk']],
  ['Milk soup', ['4 cups milk', '2 eggs']],
  ['Shrimp eggs', ['2 eggs', '200 g shrimp']],
]
const SETTINGS = JSON.stringify({ meal_plan: { exclude_ingredients: ['shellfish'] } })

const seed =
  (pantry: string[] = []): SeedFn =>
  async (ctx) => {
    await seedHousehold(ctx)
    const household_id = (await ctx.repos.households.get())!.id
    await ctx.driver.run('UPDATE households SET settings = ?', [SETTINGS])
    for (const [title, lines] of RECIPES) {
      await ctx.repos.recipes.create({
        household_id,
        title,
        description: null,
        ingredients: lines.map((item) => ({ item, quantity: '', unit: '' })),
        instructions: [],
        tags: [],
        source: 'manual',
      })
    }
    for (const name of pantry) await ctx.repos.pantry.upsert({ household_id, name })
  }

async function openScreen(speech: FakeSpeech, opts: { pantry?: string[]; natives?: (w: World) => void } = {}): Promise<App> {
  const app = await renderApp({
    seed: seed(opts.pantry),
    now: NOW,
    natives: (w) => {
      w.nativeModules.OpenSlateSpeech = speech
      opts.natives?.(w)
    },
  })
  await app.navigate('/recipe/ideas')
  return app
}
const say = async (app: App, speech: FakeSpeech, text: string) => {
  await act(async () => speech.say(text))
  await app.waitForIdle()
}
const appState = async (app: App, state: AppStateName) => {
  await act(async () => {
    app.natives.appState.current = state
    for (const listener of [...app.natives.appState.listeners]) listener(state)
  })
  await app.waitForIdle()
}
/** The calendar behind the screen watches for stalls for some seconds after time has passed. Let it end. */
const calendarSettles = (app: App) => app.advance(11_000)
const labelled = (app: App, end: string) =>
  app.screen
    .buttons()
    .filter((l) => l.endsWith(end))
    .map((l) => l.slice(0, -end.length))
const chosen = (app: App) => labelled(app, ', chosen')
const missing = (app: App) => labelled(app, ", you don't have it")
const ideas = (app: App) => app.screen.buttons().filter((l) => RECIPES.some(([title]) => l.startsWith(`${title}.`)))

describe('journey 8: speaking', () => {
  it('"eggs, no milk, spinach" gives two chips and one "don\'t have", and nothing is looked up before "Show ideas"', async () => {
    const speech = new FakeSpeech()
    // The pantry has milk. The person at the fridge knows better.
    const app = await openScreen(speech, { pantry: ['Milk'] })
    expect(speech.calls).toEqual([])

    await app.press('Speak')
    expect(app.screen.text()).toContain('Listening. Say what you have, for example: eggs, spinach and half a cabbage.')
    expect(app.screen.queryByLabel('Speak')).toBeNull()
    await say(app, speech, 'Eggs no milk')
    expect(app.screen.text()).toContain('Eggs no milk')
    expect(chosen(app)).toEqual([])

    speech.lastWords = 'Eggs, no milk, spinach'
    await app.press('Done')
    expect(speech.microphone).toBeNull()
    expect(chosen(app)).toEqual(['eggs', 'spinach'])
    // In the pantry's own spelling.
    expect(missing(app)).toEqual(['Milk'])
    expect(app.screen.text()).toContain('Is this right? Tap what is wrong.')
    expect(app.screen.text()).toContain('Heard: Eggs, no milk, spinach')
    expect(app.screen.text()).toContain("You said you don't have")
    expect(ideas(app)).toEqual([])

    await app.press('Show ideas')
    expect(ideas(app)[0]).toMatch(/^Omelet\. You have everything/)
    expect(ideas(app).find((l) => l.startsWith('Pancakes.'))).toContain('To buy: flour, milk')
    // An allergy counts as before.
    expect(app.screen.text()).not.toContain('Shrimp eggs')

    // The recipe screen says the same, and nothing was stored.
    await app.press(/^Pancakes\./)
    expect(app.screen.getByText('1 on hand, 2 missing')).toBeTruthy()
    expect(app.db.all('SELECT name FROM pantry_items')).toEqual([{ name: 'Milk' }])
    expect(app.db.get<{ settings: string }>('SELECT settings FROM households')!.settings).toBe(SETTINGS)
  })

  it('every chip can be corrected, and a list that was shown goes when something changes', async () => {
    const speech = new FakeSpeech()
    const app = await openScreen(speech)
    await app.press('Speak')
    await say(app, speech, 'eggs, no spinach, that green stuff, flour')
    await app.press('Done')
    expect([chosen(app), missing(app)]).toEqual([['eggs', 'flour'], ['spinach']])
    expect(app.screen.text()).toContain('Not understood: that green stuff')

    await app.press('flour, chosen')
    await app.press('Add that green stuff anyway')
    expect(chosen(app)).toEqual(['eggs', 'that green stuff'])
    expect(app.screen.text()).not.toContain('Not understood')
    await app.press('Show ideas')
    expect(ideas(app).length).toBeGreaterThan(0)
    await app.press("spinach, you don't have it")
    expect(missing(app)).toEqual([])
    expect(ideas(app)).toEqual([])

    // Speaking again adds to what is there, and the last word counts.
    await app.press('Speak')
    await say(app, speech, 'no eggs, rice, zorbs')
    await app.press('Done')
    expect([chosen(app), missing(app)]).toEqual([['that green stuff', 'rice'], ['eggs']])
    await app.press('Leave out zorbs')
    expect(app.screen.text()).not.toContain('zorbs anyway')
    await app.press('Type')
    await app.type('Add an ingredient', 'eggs')
    await app.press('Add')
    expect([chosen(app), missing(app)]).toEqual([['that green stuff', 'rice', 'eggs'], []])
  })

  it('it stops after 3 seconds of silence, and says when it heard nothing', async () => {
    const speech = new FakeSpeech()
    const app = await openScreen(speech)
    await app.press('Speak')
    await say(app, speech, 'eggs')
    await app.advance(3100)
    expect(speech.microphone).toBeNull()
    expect(chosen(app)).toEqual(['eggs'])

    await app.press('Speak')
    await app.advance(8100)
    expect(speech.microphone).toBeNull()
    expect(app.screen.text()).toContain('Nothing was heard.')
  })
})

describe('the button', () => {
  it('is absent where the device needs a server for speech, and where the build has no module', async () => {
    const speech = Object.assign(new FakeSpeech(), { supported: false })
    const app = await openScreen(speech)
    expect(app.screen.queryByLabel('Speak')).toBeNull()
    expect(app.screen.text()).not.toMatch(/speak|microphone/i)

    // iOS has loaded the language since.
    speech.supported = true
    await appState(app, 'background')
    await appState(app, 'active')
    expect(app.screen.queryByLabel('Speak')).toBeTruthy()
    expect(speech.calls).toEqual([])
  })
})

describe('permission', () => {
  it('is asked at the first tap, and a refusal leads to Settings and leaves the rest working', async () => {
    const speech = Object.assign(new FakeSpeech(), { permissions: { microphone: 'denied', speech: 'undetermined' } })
    const app = await openScreen(speech)
    expect(speech.calls).toEqual([])
    await app.press('Speak')
    expect(speech.calls).toEqual(['ask'])
    expect(app.screen.text()).toContain('OpenSlate may not use the microphone.')
    await app.press('Open Settings')
    expect(app.natives.openedUrls).toHaveLength(1)
    await app.press('Type')
    expect(app.screen.text()).not.toContain('OpenSlate may not use the microphone.')
  })
})

describe('the microphone goes off', () => {
  const listening = async (): Promise<[App, FakeSpeech]> => {
    const speech = new FakeSpeech()
    const app = await openScreen(speech)
    await app.press('Speak')
    await say(app, speech, 'eggs')
    expect(speech.microphone).not.toBeNull()
    return [app, speech]
  }

  it.each(['background', 'inactive'] as const)('when the app is %s', async (state) => {
    const [app, speech] = await listening()
    await appState(app, state)
    expect(speech.microphone).toBeNull()
    await appState(app, 'active')
    expect(speech.microphone).toBeNull()
    expect(chosen(app)).toEqual(['eggs'])
  })

  it('when the person goes to another screen, or back', async () => {
    const [app, speech] = await listening()
    await app.navigate('/recipe')
    expect(speech.microphone).toBeNull()
    await app.press('Back')
    expect(speech.microphone).toBeNull()
    expect(chosen(app)).toEqual([])
    await app.press('Speak')
    expect(speech.microphone).not.toBeNull()
    await app.press('Back')
    expect(speech.microphone).toBeNull()
    expect(speech.listeners).toBe(0)
  })

  it('when another way to add is chosen', async () => {
    const [app, speech] = await listening()
    await app.press('Type')
    expect(speech.microphone).toBeNull()
    expect(app.screen.text()).not.toContain('Listening')
  })

  it('when the screensaver or a sheet covers the screen', async () => {
    const [app, speech] = await listening()
    const { presentation } = await import('../../lib/screensaver/presented')
    await act(async () => presentation.overlayShown())
    expect(speech.microphone).toBeNull()
    await act(async () => {
      presentation.overlayHidden()
      presentation.overlayDismissed()
    })
    await app.advance(1000)
    await app.press('Speak')
    expect(speech.microphone).not.toBeNull()
    let close = () => {}
    await act(async () => void (close = presentation.register()))
    expect(speech.microphone).toBeNull()
    await act(async () => close())
    await app.waitForIdle()
    expect(speech.microphone).toBeNull()
    await calendarSettles(app)
  })
})

describe('with VoiceOver', () => {
  it('the instruction is over before the microphone goes on, nothing is said while it is on, then the result is', async () => {
    const speech = new FakeSpeech()
    const app = await openScreen(speech, { natives: (w) => void (w.screenReader = true) })
    // VoiceOver is in the middle of the sentence.
    const { announcementListeners, announcements } = app.natives
    const real = announcementListeners.add.bind(announcementListeners)
    const waiting: Array<(e: { announcement: string; success: boolean }) => void> = []
    announcementListeners.add = (fn) => (waiting.push(fn), announcementListeners)
    await app.press('Speak')
    announcementListeners.add = real
    expect(announcements).toEqual(['Say what you have after this message. Then double tap Done, or wait.'])
    expect(speech.calls).toEqual(['ask'])
    // The focus stays on the button, which is Done from now on.
    expect(app.screen.queryByLabel('Done')).toBeTruthy()

    await act(async () => waiting.forEach((fn) => fn({ announcement: 'Something else', success: true })))
    expect(speech.calls).toEqual(['ask'])
    await act(async () => waiting.forEach((fn) => fn({ announcement: announcements[0], success: true })))
    await app.waitForIdle()
    expect(speech.microphone).not.toBeNull()

    await say(app, speech, 'eggs, no milk')
    expect(announcements).toHaveLength(1)
    await app.press('Done')
    expect(announcements.slice(1)).toEqual(["Is this right? Tap what is wrong. Added: eggs. You said you don't have: milk."])
  })

  it('the microphone goes on after 8 seconds when VoiceOver never says that it finished', async () => {
    const speech = new FakeSpeech()
    const app = await openScreen(speech, { natives: (w) => void (w.screenReader = true) })
    app.natives.announcementListeners.add = () => app.natives.announcementListeners
    await app.press('Speak')
    await app.advance(7900)
    expect(speech.microphone).toBeNull()
    await app.advance(200)
    expect(speech.microphone).not.toBeNull()
    await calendarSettles(app)
  })
})
