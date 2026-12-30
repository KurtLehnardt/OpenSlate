/** "What is for dinner": what the dinner tile of the Today screen shows, for the day of the household when it was asked. */
import { mealForSentence } from '../meal-members'
import { usableZone } from '../taskDay'
import { dinnerOf, dinnerSlot, dinnerWords } from '../today/dinner'
import { toWallClock } from '../wallclock'
import type { Handler } from './handler'
import { cutText, spokenName } from './sentences'

interface Found {
  /** The name of the category: "Dinner", or what the family calls it. */
  category: string
  /** The meal planner does not show it, and neither does the tile. */
  hidden: boolean
  slot: ReturnType<typeof dinnerSlot>
}

export function dinnerSentence({ category, hidden, slot }: Found): string {
  const meal = spokenName(category)
  if (hidden) return `The meal planner is set to hide ${meal}.`
  if (!slot) return `Nothing is planned for ${meal}.`
  const { titles, sides } = dinnerWords(slot, category, ', and ')
  return [`${[cutText(titles[0]!), sides && cutText(sides)].filter(Boolean).join(', ')}.`, mealForSentence(slot.members.map((m) => m.name))].filter(Boolean).join(' ')
}

export const dinnerRead: Handler<null, Found> = {
  action: 'family.read',
  adds: false,
  understand: () => ({ ok: true, wanted: null }),

  async find(repos, household, _wanted, { createdAt }) {
    const at = new Date(createdAt)
    const today = toWallClock(at, usableZone(at, household.timezone)).slice(0, 10)
    const { settings } = household
    const { name, hidden } = dinnerOf(settings)
    const meals = await repos.meals.listRange(household.id, today, today)
    const series = await repos.mealSeries.listRange(household.id, today, today)
    const members = await repos.members.list(household.id)
    return { category: name, hidden, slot: dinnerSlot({ today, meals, series, settings, members }) }
  },

  decide: (_wanted, found) => ({ outcome: { kind: 'answer', sentence: dinnerSentence(found) } }),
}
