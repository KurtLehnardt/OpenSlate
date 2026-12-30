// @vitest-environment jsdom
/**
 * The line above the Meals week and its sheet, rendered: the height the week leaves for it, what a narrow screen drops,
 * the finger it waits for, what VoiceOver reads, and each row of docs/specs/recipe-ideas.md 4.6 that the sheet shows.
 * What a tap writes is in integration/journeys/suggested-for-tonight.test.tsx.
 */
import { createElement } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Suggestions } from '../../hooks/useSuggestions'
import { mount } from '../testing/mount'

const state = vi.hoisted(() => ({ width: 928, fontScale: 1, suggestions: {} as object, push: [] as string[], toasts: [] as { text: string }[] }))

vi.mock('react-native', async () => {
  const { reactNativeMock } = await import('../testing/rn-dom-mock')
  return { ...reactNativeMock, ActionSheetIOS: {}, findNodeHandle: () => null, useWindowDimensions: () => ({ width: state.width, height: 768, scale: 2, fontScale: state.fontScale }) }
})
vi.mock('react-native-safe-area-context', async () => ({ SafeAreaView: (await import('../testing/rn-dom-mock')).reactNativeMock.View }))
vi.mock('expo-router', () => ({ useRouter: () => ({ push: (r: string) => void state.push.push(r) }) }))
vi.mock('@expo/vector-icons', () => ({ Ionicons: () => null }))
vi.mock('../recipes/RecipeImage', () => ({ RecipeImage: () => null }))
vi.mock('../../theme', () => ({
  useAppTheme: () => ({ colors: new Proxy({}, { get: (_t, k) => String(k) }), accent: 'accent' }),
  MIN_TAP_TARGET: 44,
  spacing: { sm: 8, md: 12, lg: 16 },
}))
vi.mock('../../hooks/usePresented', () => ({ usePresented: (v: boolean) => v }))
vi.mock('../../hooks/useIdeaSettings', () => ({ useIdeaSettingsActions: () => ({}) }))
vi.mock('../../hooks/useSuggestions', () => ({ useSuggestions: () => state.suggestions }))

const { MealIdeas } = await import('./MealIdeas')

const idea = { recipeId: 'r1', title: 'Beef stew', sentences: [{ code: 'stock', text: 'You have everything.' }], toBuy: 'To buy: lemon.', recipe: { image_url: null }, ingredientsKnown: true }
const suggest = (more: Partial<Suggestions> | { ideas: unknown[] } = {}) => {
  state.suggestions = { day: { date: '2026-12-01', when: 'today' }, dinnerOn: () => false, today: '2026-12-01', ideas: [idea], leftovers: [], empty: null, warnings: [], foodRules: false, dinnerName: 'Dinner', planning: false, ...more }
}
const touching = { current: false }
const element = () => createElement(MealIdeas, { active: true, touching, showToast: (t) => void state.toasts.push(t) })
const line = (host: Element) => host.querySelector('[data-testid="suggested-line"]')
const labelled = (host: Element, label: string) => host.querySelector(`[aria-label="${label}"]`) as HTMLElement
const style = (el: Element) => JSON.parse(el.getAttribute('data-style') ?? '{}') as Record<string, number>

beforeEach(() => {
  Object.assign(state, { width: 928, fontScale: 1, push: [], toasts: [] })
  touching.current = false
  suggest()
})
afterEach(() => vi.useRealTimers())

describe('the line', () => {
  it('is 53 pt high on the wall and 49 on a phone, the buttons at least 44', () => {
    const height = (host: Element) => style(line(host)!).paddingVertical * 2 + style(line(host)!).borderBottomWidth + style(labelled(host, 'Plan it')).minHeight
    const wall = mount(element())
    expect(height(wall.host)).toBe(53)
    expect(line(wall.host)!.textContent).toBe('Suggested for tonight · You have everything.Beef stewPlan itMore ideas')
    wall.unmount()
    state.width = 320
    const { host } = mount(element())
    expect(height(host)).toBe(49)
    expect(line(host)!.textContent).toBe('Suggested for tonightBeef stewPlan it')
    expect(style(labelled(host, 'More ideas'))).toMatchObject({ width: 44, minHeight: 44 })
  })

  it('reads the dish with all its reasons, also where they do not fit', () => {
    state.width = 320
    const { host } = mount(element())
    expect(labelled(host, 'Suggested for tonight. Beef stew. You have everything. To buy: lemon.')).toBeTruthy()
  })

  it.each([
    ['food settings are not enforced', { warnings: ['moon-free is not enforced.'] }, 'Check your food settings.'],
    ['the food rules had no ingredients to look at', { foodRules: true, ideas: [{ ...idea, ingredientsKnown: false }] }, 'Ingredients not known.'],
    ['both', { foodRules: true, warnings: ['x'], ideas: [{ ...idea, ingredientsKnown: false }] }, 'Check your food settings.'],
  ])('%s: says so beside the heading, and on a phone in its place, where both do not fit', (_what, more, text) => {
    suggest(more)
    const wall = mount(element())
    expect(line(wall.host)!.textContent).toBe(`Suggested for tonight · ${text}Beef stewPlan itMore ideas`)
    wall.unmount()
    for (const width of [320, 393, 440]) {
      state.width = width
      const phone = mount(element())
      expect(line(phone.host)!.textContent).toMatch(new RegExp(`^${text}Beef stewPlan it`))
      expect(phone.host.querySelector(`[aria-label^="Suggested for tonight. Beef stew."][aria-label$="${text}"]`)).toBeTruthy()
      phone.unmount()
    }
  })

  it('says nothing about unknown ingredients to a family without food rules', () => {
    suggest({ ideas: [{ ...idea, ingredientsKnown: false }] })
    expect(line(mount(element()).host)!.textContent).toBe('Suggested for tonight · You have everything.Beef stewPlan itMore ideas')
  })

  it('waits for the finger on the week before it comes, and goes at once', () => {
    vi.useFakeTimers()
    touching.current = true
    const { host, act, rerender } = mount(element())
    act(() => void vi.advanceTimersByTime(1000))
    expect(line(host)).toBeNull()
    touching.current = false
    act(() => void vi.advanceTimersByTime(200))
    expect(line(host)).not.toBeNull()
    touching.current = true
    suggest({ ideas: [] })
    rerender(element())
    expect(line(host)).toBeNull()
  })
})

describe('the line with leftovers', () => {
  const leftover = { id: 'p1', dish: 'Chili', title: 'Leftovers: Chili', mealTitle: 'Chili (leftovers)', useBy: 'Use by Saturday.', problem: null }
  const withLeftovers = (more: object = {}) => suggest({ leftovers: [leftover], ...more } as never)

  it('has "Used up" beside "Plan it" where the words of "More ideas" stay', () => {
    withLeftovers()
    expect(line(mount(element()).host)!.textContent).toBe('Suggested for tonight · Use by Saturday.Leftovers: ChiliPlan itUsed upMore ideas')
  })

  it('on a phone keeps the layout of a recipe, with the date in place of the heading', () => {
    withLeftovers()
    state.width = 393
    const { host } = mount(element())
    expect(line(host)!.textContent).toBe('Use by Saturday.Leftovers: ChiliPlan itMore ideas')
    expect(labelled(host, 'Used up')).toBeNull()
    expect(labelled(host, 'Suggested for tonight. Leftovers: Chili. Use by Saturday.')).toBeTruthy()
  })

  it('on a phone says that it is for tomorrow', () => {
    withLeftovers({ day: { date: '2026-12-02', when: 'tomorrow' } })
    state.width = 393
    expect(line(mount(element()).host)!.textContent).toContain('Tomorrow · Use by Saturday.Leftovers: Chili')
  })

  it('puts a warning before the date', () => {
    withLeftovers({ leftovers: [{ ...leftover, problem: 'Ingredients not known.' }] })
    state.width = 393
    expect(line(mount(element()).host)!.textContent).toBe('Ingredients not known.Leftovers: ChiliPlan itMore ideas')
  })
})

describe('the sheet', () => {
  const opened = (more: Parameters<typeof suggest>[0]) => {
    const m = mount(element())
    m.act(() => labelled(m.host, 'More ideas').click())
    suggest(more)
    m.rerender(element())
    return m
  }

  it.each([
    ['no_recipes', 'Add a few recipes and OpenSlate can suggest dinner.', 'Add a recipe', '/recipe/new'],
    ['food_settings', "None of your recipes fits the family's food settings.", 'Food settings', '/settings/meal-planning'],
    ['dismissed', 'No more ideas for tonight.', 'Show them again', null],
    ['error', 'No ideas for tonight.', null, null],
  ] as const)('%s: says why there is nothing, with the button that helps', (empty, text, button, route) => {
    vi.useFakeTimers()
    const { host, act } = opened({ ideas: [], empty })
    expect(document.body.textContent).toContain(text)
    if (button) expect(labelled(document.body, button)).toBeTruthy()
    if (button && route) {
      act(() => labelled(document.body, button).click())
      expect(host.textContent).not.toContain(text)
      // The recipe form is a modal: iOS shows it only once the sheet is gone.
      expect(state.push).toEqual(route === '/recipe/new' ? [] : [route])
      act(() => void vi.advanceTimersByTime(1000))
      expect(state.push).toEqual([route])
    }
  })

  it('names what is to buy, and the allergy sentence only when something is left out', () => {
    opened({})
    expect(document.body.textContent).toContain('To buy: lemon.')
    expect(document.body.textContent).not.toContain('not an allergy guarantee')
    suggest({ foodRules: true })
    const m = opened({ foodRules: true })
    expect(m.host.textContent).toContain('not an allergy guarantee')
  })

  it('says on the card that the ingredients are not known, when the family has food rules', () => {
    const ideas = [{ ...idea, ingredientsKnown: false }]
    const { host, rerender } = opened({ ideas, foodRules: true })
    const card = () => host.querySelector('[data-modal]')!
    expect(card().textContent).toContain('Ingredients not known.')
    expect(card().querySelector('[aria-label="Beef stew. You have everything. To buy: lemon. Ingredients not known."]')).toBeTruthy()
    suggest({ ideas })
    rerender(element())
    expect(card().textContent).not.toContain('not known')
  })

  it.each([
    ['today', 'Dinner for tonight is planned already.'],
    ['tomorrow', 'Dinner for tomorrow is planned already.'],
  ] as const)('closes, and says so, when the dinner of %s was planned meanwhile', (when, text) => {
    suggest({ day: { date: 'x', when } })
    const { host } = opened({ day: null, dinnerOn: (date) => date === 'x', ideas: [] })
    expect(host.textContent).toBe('')
    expect(state.toasts.map((t) => t.text)).toEqual([text])
  })

  it('closes without a word when there is nothing to choose for another reason', () => {
    const { host } = opened({ day: null, ideas: [] })
    expect(host.textContent).toBe('')
    expect(state.toasts).toEqual([])
  })

  it('stays while the days are read anew, after midnight', () => {
    const { host, rerender } = opened({ day: null, dinnerOn: null, ideas: [] })
    expect(host.textContent).toContain('Suggested for tonight')
    suggest()
    rerender(element())
    expect(host.querySelector('[data-modal]')!.textContent).toContain('Beef stew')
    expect(state.toasts).toEqual([])
  })
})
