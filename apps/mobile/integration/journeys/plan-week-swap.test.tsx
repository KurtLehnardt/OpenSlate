/**
 * Reasons and Swap in Plan my week (docs/specs/recipe-ideas.md 5.1, and journey 3 for Swap).
 * The clock is Tuesday 1 December 2026; the week on screen starts on Monday 30 November.
 */
import { DatabaseSync } from 'node:sqlite'
import { act } from 'react'
import { describe, expect, it } from 'vitest'
import { renderApp, type App } from '../harness/app'
import { saveDismissed, saveNeverSuggest } from '../../lib/recipe-ideas/store'
import { seedHousehold, type SeedFn } from '../harness/seed'

interface Dish {
  title: string
  ingredients?: string[]
  tags?: string[]
}

const dishes = (count: number): Dish[] => Array.from({ length: count }, (_, i) => ({ title: `Dish ${String(i).padStart(2, '0')}` }))

const seed =
  (list: Dish[], more?: (ctx: Parameters<SeedFn>[0], householdId: string) => Promise<void>): SeedFn =>
  async (ctx) => {
    await seedHousehold(ctx)
    const household = (await ctx.repos.households.get())!
    for (const [i, dish] of list.entries()) {
      await ctx.repos.recipes.create({
        id: `dish-${i}`,
        household_id: household.id,
        title: dish.title,
        description: null,
        ingredients: (dish.ingredients ?? [`thing${i}`]).map((item) => ({ item, quantity: '1', unit: 'cup' })),
        instructions: [],
        tags: dish.tags ?? [],
        source: 'manual',
      })
    }
    await more?.(ctx, household.id)
  }

const labels = () => Array.from(document.querySelectorAll('[aria-label]'), (e) => e.getAttribute('aria-label')!)
/** The Swap buttons of the sheet, one for each proposal: "Swap Tue 1 dinner, Dish 00". */
const swaps = () => labels().filter((l) => l.startsWith('Swap '))
const planOf = () => swaps().map((l) => l.slice(l.indexOf(', ') + 2))
const ideas = () => labels().filter((l) => l.startsWith('Use '))
const ideaTitles = () => ideas().map((l) => l.slice(4, l.indexOf('.')))
const choices = () => labels().filter((l) => l.startsWith('Choose ') && l !== 'Choose a recipe').map((l) => l.slice(7))
const stored = (app: App) => app.db.all<{ date: string; title: string }>('SELECT date, title FROM meals ORDER BY date')

const openPlan = async (app: App) => {
  await app.press('Meals tab')
  await app.press('Plan week')
}

const useFirst = (app: App) => app.press(document.querySelector<HTMLElement>('[aria-label^="Use "]')!)

/** A change that household sync, or another screen, brings while the sheet is open. */
const arrives = async (app: App, write: (repos: Awaited<ReturnType<App['repos']>>) => Promise<unknown>) => {
  const repos = await app.repos()
  await act(async () => void (await write(repos)))
}
/** The change is drawn, then the re-plan waits for more changes, then the words under the rows are made. */
const replanned = async (app: App) => {
  for (let i = 0; i < 3; i++) await app.advance(500)
}
const PEANUTS = { ingredients: [{ item: 'peanuts', quantity: '1', unit: 'cup' }] }
const idOf = (title: string) => `dish-${Number(title.slice(5))}`

describe('what is planned around the week', () => {
  it('counts as far as the no-repeat window reaches, and the sheet does not say that nothing fits', async () => {
    const app = await renderApp({
      seed: seed(dishes(7), async ({ repos }) => void (await repos.households.patchSettings({ meal_plan: { no_repeat_days: 14 } }))),
    })
    await openPlan(app)
    // The one dish that the plan has no day for is planned 11 days after the week ends.
    const left = dishes(7).find((d) => !planOf().includes(d.title))!.title
    await arrives(app, async ({ households, meals }) =>
      meals.upsertSlot({ household_id: (await households.get())!.id, date: '2026-12-17', meal_type: 'dinner', title: left, recipe_id: idOf(left) }),
    )
    await replanned(app)
    expect(planOf()).not.toContain(left)
    await app.press(swaps().at(-1)!)
    const text = 'The other recipes that fit Sun 6 Dinner are planned for another day already. You can still choose one.'
    expect(app.screen.getByText(text)).toBeTruthy()
    expect(app.natives.announcements.at(-1)).toBe(text)
    await app.press('Choose a recipe')
    expect(choices()).toEqual([left])
    await app.press('Back to the ideas')
    await app.press('Close the ideas')
    await app.advance(11_000)
  })
})

describe('Swap', () => {
  it('offers three other dishes with reasons, changes only the proposal, and Apply writes it', async () => {
    const app = await renderApp({ seed: seed(dishes(20)) })
    await openPlan(app)
    const before = planOf()
    expect(before).toHaveLength(6) // Tuesday to Sunday
    // The rows say what the suggestions say.
    expect(app.screen.getAllByText('Not planned in the last year.')).toHaveLength(6)

    await app.press(swaps()[2]) // Thursday
    expect(app.screen.getByText('Other ideas for Thursday')).toBeTruthy()
    expect(app.screen.getByText(`Thu 3 Dinner, now ${before[2]}`)).toBeTruthy()
    const offered = ideaTitles()
    expect(offered).toHaveLength(3)
    for (const title of offered) expect(before).not.toContain(title)
    expect(ideas()[0]).toBe(`Use ${offered[0]}. Not planned in the last year.`)

    await useFirst(app)
    expect(app.screen.queryByText('Other ideas for Thursday')).toBeNull()
    expect(planOf()).toEqual(before.map((title, i) => (i === 2 ? offered[0] : title)))
    expect(stored(app)).toEqual([])

    await app.press('Apply plan, 6 meals')
    expect(stored(app).find((m) => m.date === '2026-12-03')!.title).toBe(offered[0])
    expect(stored(app)).toHaveLength(6)
    await app.advance(11_000) // the calendar's read-ahead of app start ends
  })

  it('leaves the plan as it is when it is closed, and is gone when the sheet is opened again', async () => {
    const app = await renderApp({ seed: seed(dishes(20)) })
    await openPlan(app)
    const before = planOf()
    await app.press(swaps()[0])
    await app.press('Close the ideas')
    expect(planOf()).toEqual(before)
    expect(ideas()).toEqual([])

    await app.press(swaps()[0])
    const [first] = ideaTitles()
    await useFirst(app)
    expect(planOf()[0]).toBe(first)
    await app.press('Cancel')
    await app.press('Plan week')
    expect(planOf()).toEqual(before)
    expect(ideas()).toEqual([])
    await app.advance(11_000)
  })

  it('keeps the chosen dish when another day is left empty, until Shuffle', async () => {
    const app = await renderApp({ seed: seed(dishes(20)) })
    await openPlan(app)
    await app.press(swaps()[0])
    await app.press('Choose a recipe')
    const wanted = choices().at(-1)!
    await app.press(`Choose ${wanted}`)
    expect(planOf()[0]).toBe(wanted)

    await app.press(/^Leave empty Fri 4 dinner/)
    await app.advance(500) // the re-plan waits for more taps
    expect(planOf()[0]).toBe(wanted)
    expect(planOf().filter((t) => t === wanted)).toHaveLength(1)
    await app.press('Shuffle: plan the unlocked meals again')
    await app.advance(500)
    expect(planOf()[0]).not.toBe(wanted)
    await app.advance(11_000)
  })

  it('chooses a recipe by name from those that are not in the week', async () => {
    const app = await renderApp({ seed: seed(dishes(20)) })
    await openPlan(app)
    const before = planOf()
    await app.press(swaps()[1])
    await app.press('Choose a recipe')
    expect(choices()).toHaveLength(14)
    for (const title of before) expect(choices()).not.toContain(title)
    const wanted = choices()[7]
    await app.type('Search recipes', wanted.toUpperCase())
    expect(choices()).toEqual([wanted])
    await app.type('Search recipes', 'no such dish')
    expect(app.screen.getByText('No recipe has that name.')).toBeTruthy()
    await app.press('Back to the ideas')
    expect(ideas()).toHaveLength(3)
    await app.press('Choose a recipe')
    await app.press(`Choose ${wanted}`)
    expect(planOf()[1]).toBe(wanted)
    await app.advance(11_000)
  })

  it('says when no other recipe fits', async () => {
    const app = await renderApp({ seed: seed(dishes(6)) })
    await openPlan(app)
    await app.press(swaps()[0])
    expect(app.screen.getByText('No other recipe fits Tue 1 Dinner.')).toBeTruthy()
    await app.press('Choose a recipe')
    expect(app.screen.getByText('No other recipe fits.')).toBeTruthy()
    await app.press('Back to the ideas')
    await app.press('Close the ideas')
    await app.advance(11_000)
  })

  it('does not offer a dish that is planned soon after the week', async () => {
    // Wednesday 9 December: past the coming seven days, three days after the week ends.
    const app = await renderApp({
      seed: seed(dishes(8), async ({ repos }, household_id) => {
        await repos.meals.upsertSlot({ household_id, date: '2026-12-09', meal_type: 'dinner', title: 'Dish 07', recipe_id: 'dish-7' })
      }),
    })
    await openPlan(app)
    await app.press(swaps().at(-1)!) // Sunday the 6th
    expect(ideaTitles()).not.toContain('Dish 07')
    expect(ideas()).toHaveLength(1)
    expect(app.natives.announcements.slice(-2)).toEqual(['Looking for recipes...', '1 other idea.'])
    // By name it can still be chosen: the family asked, and it is not in this week.
    await app.press('Choose a recipe')
    expect(choices()).toContain('Dish 07')
    await app.press('Back to the ideas')
    await app.press('Close the ideas')
    await app.advance(11_000)
  })
})

describe('a change that arrives while the sheet is open', () => {
  const satays = Array.from({ length: 8 }, (_, i): Dish => ({ title: `Satay ${i}`, ingredients: ['peanut butter'] }))

  it('a food to leave out counts in the plan, in both lists of Swap, and in Apply', async () => {
    const app = await renderApp({ seed: seed([...dishes(12), ...satays]) })
    await openPlan(app)
    await arrives(app, ({ households }) => households.patchSettings({ meal_plan: { exclude_ingredients: ['peanut'] } }))
    await replanned(app)
    expect(planOf().filter((t) => t.startsWith('Satay'))).toEqual([])
    await app.press(swaps()[0])
    expect(ideaTitles().filter((t) => t.startsWith('Satay'))).toEqual([])
    await app.press('Choose a recipe')
    expect(choices().filter((t) => t.startsWith('Satay'))).toEqual([])
    expect(app.screen.getByText('8 recipes are not listed because of your food settings.')).toBeTruthy()
    await app.press('Back to the ideas')
    await app.press('Close the ideas')
    await app.press('Apply plan, 6 meals')
    expect(stored(app)).toHaveLength(6)
    expect(stored(app).filter((m) => m.title.startsWith('Satay'))).toEqual([])
    await app.advance(11_000)
  })

  it.each([
    ['a proposal', false],
    ['a chosen dish', true],
  ])('%s that is edited to contain peanuts gives way, and is not written', async (_what, chosen) => {
    const app = await renderApp({
      seed: seed(dishes(14), async ({ repos }) => void (await repos.households.patchSettings({ meal_preferences: { dietary_restrictions: ['nut-free'] } }))),
    })
    await openPlan(app)
    if (chosen) {
      await app.press(swaps()[0])
      await app.press('Choose a recipe')
      await app.press(`Choose ${choices()[0]}`)
    }
    const title = planOf()[0]
    await arrives(app, ({ recipes }) => recipes.update(idOf(title), PEANUTS))
    await replanned(app)
    expect(planOf()).toHaveLength(6)
    expect(planOf()).not.toContain(title)
    const told = `${title} does not fit your food settings any more. Tue 1 Dinner was planned again.`
    expect(app.screen.queryByText(told) !== null).toBe(chosen)
    // Android has the live region; VoiceOver is told.
    expect(app.natives.announcements.filter((t) => t === told)).toHaveLength(chosen ? 1 : 0)
    await app.press('Apply plan, 6 meals')
    expect(stored(app)).toHaveLength(6)
    expect(stored(app).map((m) => m.title)).not.toContain(title)
    await app.advance(11_000)
  })

  it('a locked dish that a new diet leaves out loses its lock, and the sheet says so', async () => {
    const app = await renderApp({ seed: seed([...dishes(5), { title: 'Roast', ingredients: ['beef'] }]) })
    await openPlan(app)
    await app.press(document.querySelector<HTMLElement>('[aria-label^="Lock "][aria-label$=", Roast"]')!)
    expect(labels().filter((l) => /: Roast, locked/.test(l))).toHaveLength(1)
    await arrives(app, ({ households }) => households.patchSettings({ meal_preferences: { dietary_restrictions: ['vegetarian'] } }))
    await replanned(app)
    expect(planOf()).not.toContain('Roast')
    expect(app.screen.getByText(/^Roast does not fit your food settings any more\./)).toBeTruthy()
    expect(labels().filter((l) => /, locked/.test(l))).toEqual([])
    await app.advance(11_000)
  })

  it('a setting that is stored just before Apply is told in the result', async () => {
    const app = await renderApp({ seed: seed([...dishes(12), ...satays]) })
    await openPlan(app)
    await app.press(swaps()[0])
    await app.press('Choose a recipe')
    const satay = choices().find((t) => t.startsWith('Satay'))!
    await app.press(`Choose ${satay}`)
    await app.advance(500)
    // Another connection writes it, and the app does not hear of it.
    const other = new DatabaseSync(app.natives.dbPath)
    other.prepare('UPDATE households SET settings = ?').run(JSON.stringify({ meal_plan: { exclude_ingredients: ['peanut'] } }))
    other.close()
    await app.press(/^Apply plan/)
    expect(stored(app).map((m) => m.title)).not.toContain(satay)
    expect(app.screen.getByText(`Tue 1 Dinner: not added, does not fit your food settings any more (${satay})`)).toBeTruthy()
    await app.advance(11_000)
  })
})

describe('what the suggestions know too', () => {
  it('"Never suggest" and "Not tonight" hold in the ideas, not in the list by name', async () => {
    const app = await renderApp({
      seed: seed(dishes(9), async ({ driver }) => {
        const all = dishes(9).map((_, i) => `dish-${i}`)
        await saveNeverSuggest(driver, all[0]!, true)
        for (const id of all.slice(1)) await saveDismissed(driver, id, '2026-12-01', '2026-12-01')
      }),
    })
    await openPlan(app)
    await app.press(swaps()[2])
    expect(ideas()).toEqual([])
    expect(app.screen.getByText('The other recipes that fit Thu 3 Dinner are put aside. You can still choose one.')).toBeTruthy()
    await app.press('Choose a recipe')
    expect(choices()).toHaveLength(3)
    await app.press(`Choose ${choices()[0]}`)
    expect(planOf()).toHaveLength(6)
    await app.advance(11_000)
  })

  it('a diet and a food to leave out that the app does not know are told in the plan, in Swap and in its list', async () => {
    const app = await renderApp({
      seed: seed(dishes(12), async ({ driver }) => {
        await driver.run('UPDATE households SET settings = ?', [JSON.stringify({ meal_preferences: { dietary_restrictions: ['low-fodmap'] }, meal_plan: { exclude_ingredients: ['blorf'] } })])
      }),
    })
    await openPlan(app)
    const told = ['Check your food settings.', 'Unknown dietary restriction "low-fodmap" ignored.', '"blorf" is not a food this app knows.']
    const times = () => labels().filter((l) => told.every((text) => l.includes(text))).length
    expect(times()).toBe(1)
    await app.press(swaps()[0])
    expect(times()).toBe(2)
    await app.press('Choose a recipe')
    expect(times()).toBe(2)
    await app.press('Back to the ideas')
    await app.press('Close the ideas')
    await app.advance(11_000)
  })

  it('a recipe without ingredients says so when the family has food rules', async () => {
    const app = await renderApp({
      seed: seed(Array.from({ length: 10 }, (_, i) => ({ title: `Dish ${String(i).padStart(2, '0')}`, ingredients: [] })), async ({ repos }) => {
        await repos.households.patchSettings({ meal_preferences: { dietary_restrictions: ['nut-free'] } })
      }),
    })
    await openPlan(app)
    expect(app.screen.getAllByText('Ingredients not known.')).toHaveLength(6)
    await app.press(swaps()[0])
    expect(ideas()).toHaveLength(3)
    for (const label of ideas()) expect(label).toMatch(/Ingredients not known\.$/)
    await app.press('Choose a recipe')
    expect(labels().filter((l) => /^Choose Dish \d\d\. Ingredients not known\.$/.test(l))).toHaveLength(4)
    await app.press('Back to the ideas')
    await app.press('Close the ideas')
    await app.advance(11_000)
  })
})

describe('the food settings in Swap (journey 3)', () => {
  const list: Dish[] = [...dishes(10), { title: 'Satay', ingredients: ['peanut butter'] }, { title: 'Brownie', ingredients: ['peanuts'] }]

  it('never offers what they leave out, in the ideas or in the list', async () => {
    const app = await renderApp({
      seed: seed(list, async ({ driver }) => {
        await driver.run('UPDATE households SET settings = ?', [JSON.stringify({ meal_plan: { exclude_ingredients: ['peanut'], excludeIngredients: ['peanut'] } })])
      }),
    })
    await openPlan(app)
    expect(planOf()).not.toContain('Satay')
    await app.press(swaps()[0])
    expect(ideaTitles()).not.toContain('Satay')
    expect(app.screen.getByText(/A convenience filter, not an allergy guarantee/)).toBeTruthy()
    await app.press('Choose a recipe')
    expect(choices()).toHaveLength(4)
    expect(choices()).not.toContain('Satay')
    expect(choices()).not.toContain('Brownie')
    expect(app.screen.getByText('2 recipes are not listed because of your food settings.')).toBeTruthy()
    await app.press('Back to the ideas')
    await app.press('Close the ideas')
    await app.advance(11_000)
  })

  it('drops an idea as soon as a diet arrives that leaves it out', async () => {
    const meat: Dish[] = [...dishes(6), { title: 'Roast', ingredients: ['beef'] }]
    const app = await renderApp({ seed: seed(meat) })
    await openPlan(app)
    await app.press(swaps()[0])
    expect([...planOf(), ...ideaTitles()]).toContain('Roast')

    const { households } = await app.repos()
    await act(async () => void (await households.update({ settings: { meal_preferences: { dietary_restrictions: ['vegetarian'] } } })))
    // The change arrives and is drawn, then the re-plan waits for more changes.
    await app.advance(500)
    await app.advance(500)
    expect([...planOf(), ...ideaTitles()]).not.toContain('Roast')
    await app.press('Close the ideas')
    await app.advance(11_000)
  })
})
