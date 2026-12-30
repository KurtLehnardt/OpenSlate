/** What the dinner tile says, and what the agenda leaves out for it (docs/specs/today-screen.md 3.3, 3.4). */
import { describe, expect, it } from 'vitest'
import type { CalendarEventData } from '../calendar-event'
import type { Idea } from '../recipe-ideas/suggestions'
import { dinnerEvents, dinnerSlot, shownIdea, sidesLine, tileIdeaWords } from './dinner'

const event = (more: Partial<CalendarEventData>): CalendarEventData => ({ id: 'e', title: 'x', start_time: '2027-05-13T18:00:00', all_day: false, ...more })
const fromProvider = (sourceKind: string, sourceName: string) => event({ external: { sourceKind }, sourceName } as never)

describe('dinnerEvents', () => {
  const DINNER = { name: 'Dinner', time: '18:00', timezone: 'America/New_York' }
  const isDinner = dinnerEvents(DINNER)

  /** The calendar event of a dinner as the meal put it there. */
  const planned = event({
    meal_type: 'dinner',
    meal_date: '2027-05-13',
    meal_dishes: { title: 'Lasagna', extra_dishes: [{ title: 'green salad' }] },
    title: 'Lasagna, green salad',
    end_time: '2027-05-13T18:45:00',
  })

  it('the calendar event of a dinner, and a repeating dinner the calendar shows', () => {
    expect(isDinner(planned)).toBe(true)
    expect(isDinner(fromProvider('meal_series', 'Dinner, repeating meal'))).toBe(true)
  })

  it("not the event of a dinner that stands on another day than the meal's", () => {
    expect(isDinner({ ...planned, meal_date: '2027-05-14' })).toBe(false)
    expect(isDinner({ ...planned, meal_date: '2027-05-12' })).toBe(false)
  })

  it.each([
    ['a place', { location: '12 Oak Street' }],
    ['a note', { description: 'Bring chairs' }],
    ['another title', { title: "Dinner at Grandma's" }],
    ['another start', { start_time: '2027-05-13T16:30:00' }],
    ['another end', { end_time: '2027-05-13T20:00:00' }],
    ['no end', { end_time: undefined }],
  ])('not an event of tonight that was given %s', (_, change) => {
    expect(isDinner({ ...planned, ...change })).toBe(false)
  })

  it('the meal time is the household\'s', () => {
    const late = dinnerEvents({ ...DINNER, time: '19:15' })
    expect(late({ ...planned, start_time: '2027-05-13T19:15:00', end_time: '2027-05-13T20:00:00' })).toBe(true)
    expect(late(planned)).toBe(false)
  })

  it('no other meal and no other event, whatever its name', () => {
    expect(isDinner({ ...planned, meal_type: 'lunch' })).toBe(false)
    expect(isDinner(event({ title: 'Dinner' }))).toBe(false)
    expect(isDinner(fromProvider('meal_series', 'Breakfast, repeating meal'))).toBe(false)
    expect(isDinner(fromProvider('ics', 'Dinner, repeating meal'))).toBe(false)
    expect(isDinner(fromProvider('device', 'Dinner'))).toBe(false)
  })

  it('a renamed dinner category is followed by its name', () => {
    const isSupper = dinnerEvents({ ...DINNER, name: 'Supper' })
    expect(isSupper(planned)).toBe(true)
    expect(isSupper(fromProvider('meal_series', 'Supper, repeating meal'))).toBe(true)
    expect(isSupper(fromProvider('meal_series', 'Dinner, repeating meal'))).toBe(false)
  })
})

describe('sidesLine', () => {
  it('names the first side dish and counts the rest', () => {
    expect(sidesLine([['Lasagna']])).toBeNull()
    expect(sidesLine([['Lasagna', 'green salad']])).toBe('with green salad')
    expect(sidesLine([['Soup', 'fruit', 'bread', 'cheese']])).toBe('with fruit, 2 more')
    expect(sidesLine([['Soup', 'fruit', 'bread', 'cheese']], ', and ')).toBe('with fruit, and 2 more')
  })

  it('says "with" only within one meal', () => {
    expect(sidesLine([['Fish'], ['Nuggets']])).toBe('also Nuggets')
    expect(sidesLine([['Fish'], ['Nuggets', 'peas']])).toBe('also Nuggets, 1 more')
    expect(sidesLine([['Soup', 'fruit'], ['Nuggets']])).toBe('with fruit, also Nuggets')
    expect(sidesLine([['Soup', 'fruit', 'bread'], ['Nuggets', 'peas']])).toBe('with fruit, 1 more, also Nuggets, 1 more')
  })
})

describe('shownIdea', () => {
  const ideas = [{ recipeId: 'a' }, { recipeId: 'b' }, { recipeId: 'c' }]
  const shown = (chosen: string | null, of = ideas) => {
    const s = shownIdea(of, chosen)
    return s && [s.idea.recipeId, s.next]
  }

  it('shows the first idea, as Meals does, and steps round the three', () => {
    expect(shown(null)).toEqual(['a', 'b'])
    expect(shown('b')).toEqual(['b', 'c'])
    expect(shown('c')).toEqual(['c', 'a'])
  })

  it('shows the first one when the one stepped to is gone', () => {
    expect(shown('z')).toEqual(['a', 'b'])
  })

  it('offers no other when there is one, and nothing without an idea', () => {
    expect(shown(null, [{ recipeId: 'a' }])).toEqual(['a', null])
    expect(shown('a', [])).toBeNull()
  })
})

describe('tileIdeaWords', () => {
  const idea = {
    recipeId: 'a',
    title: 'Beef stew',
    sentences: [{ text: 'You have everything.' }, { text: 'A favorite.' }],
    toBuy: 'To buy: lemon.',
    ingredientsKnown: true,
  } as unknown as Idea

  it('shows one reason and says all of it to VoiceOver', () => {
    expect(tileIdeaWords(idea, { warning: false, foodRules: true })).toEqual({
      heading: 'Suggested for tonight',
      reason: 'You have everything.',
      warnings: [],
      label: 'Beef stew. You have everything. A favorite. To buy: lemon.',
    })
  })

  it('shows every warning, also both at once', () => {
    const words = tileIdeaWords({ ...idea, ingredientsKnown: false }, { warning: true, foodRules: true })
    expect(words.warnings).toEqual(['Check your food settings.', 'Ingredients not known.'])
    expect(words.label).toMatch(/Ingredients not known\. Check your food settings\.$/)
  })

  it('says nothing of ingredients to a family without food rules, and has no reason without a sentence', () => {
    const words = tileIdeaWords({ ...idea, ingredientsKnown: false, sentences: [] }, { warning: false, foodRules: false })
    expect([words.reason, words.warnings]).toEqual([null, []])
  })
})

describe('a planned dinner of leftovers', () => {
  // Without the recipes "not known" would stand beside the warning that Meals reads out.
  it('has no warning on Today, as no planned dish has one there', () => {
    const meal = { id: 'm', date: '2026-12-01', meal_type: 'dinner', title: 'Satay (leftovers)', recipe_id: null, first_dish_id: null, extra_dishes: [], member_ids: [] }
    const slot = dinnerSlot({ today: '2026-12-01', meals: [meal as never], series: [], settings: { meal_plan: { exclude_ingredients: ['peanut'] } }, members: [] })
    expect(slot!.dishes.map((d) => d.problem ?? null)).toEqual([null])
  })
})
