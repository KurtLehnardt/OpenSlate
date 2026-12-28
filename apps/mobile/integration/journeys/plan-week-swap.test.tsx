/**
 * Reasons and Swap in Plan my week (docs/specs/recipe-ideas.md 5.1, and journey 3 for Swap).
 * The clock is Tuesday 1 December 2026; the week on screen starts on Monday 30 November.
 */
import { act } from 'react'
import { describe, expect, it } from 'vitest'
import { renderApp, type App } from '../harness/app'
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
    // By name it can still be chosen: the family asked, and it is not in this week.
    await app.press('Choose a recipe')
    expect(choices()).toContain('Dish 07')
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
    expect(app.screen.getByText(/A convenience filter, not an allergy guarantee/, { selector: '[role="dialog"] [role="dialog"] *' })).toBeTruthy()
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
