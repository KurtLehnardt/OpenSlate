/** The words of "Suggested for tonight" (docs/specs/recipe-ideas.md 4.5, 4.6 and 5.1). Pure. */
import type { EmptyReason, Suggestion } from '@skylite/shared'
import type { PlanIdeaResult } from './plan-idea'
import type { Idea, IdeaDay } from './suggestions'

type When = IdeaDay['when']

export const whenWord = (when: When): 'tonight' | 'tomorrow' => (when === 'today' ? 'tonight' : 'tomorrow')
export const ideasHeading = (when: When): string => `Suggested for ${whenWord(when)}`
export const notNowLabel = (when: When): string => `Not ${whenWord(when)}`

/** Why, in one line: "You have 7 of 9 ingredients. Use the spinach by tomorrow." */
export const ideaReason = (idea: Pick<Suggestion, 'sentences'>): string => idea.sentences.map((s) => s.text).join(' ')

/** In place of a reason on the line, when food settings are not enforced. */
export const CHECK_SETTINGS = 'Check your food settings.'

/** A stored list of diets or foods cannot be read (`FoodSettings.damaged`). */
export const DAMAGED_SETTINGS = 'Some of your food settings cannot be read, so they are not used. Open them, choose again and save.'

/** What must be said of an idea when the family has food rules: without ingredients they had nothing to look at. */
export const notKnownText = (idea: Pick<Idea, 'ingredientsKnown'>, foodRules: boolean): string | null =>
  foodRules && !idea.ingredientsKnown ? 'Ingredients not known.' : null

/** What VoiceOver reads for an idea. `notes`: what the family must know before it plans the dish. */
export const ideaLabel = (idea: Pick<Suggestion, 'title' | 'sentences' | 'toBuy'>, ...notes: (string | null)[]): string =>
  [`${idea.title}.`, ideaReason(idea), idea.toBuy, ...notes].filter(Boolean).join(' ')

export const plannedText = (title: string, when: When): string => `${title} is planned for ${whenWord(when)}.`
export const takenText = (dinner: string, when: When): string => `${dinner} for ${whenWord(when)} is planned already.`
/** Why "Plan it" planned nothing. */
export function notPlannedText(outcome: Exclude<PlanIdeaResult['outcome'], 'planned'>, title: string, dinner: string, when: When): string {
  switch (outcome) {
    case 'taken':
      return takenText(dinner, when)
    case 'over':
      return 'That day is over, so nothing was planned.'
    case 'other_meal':
      return `${title} is not a dinner recipe any more, so it was not planned.`
    case 'unsuitable':
      return `${title} does not fit your food settings any more, so it was not planned.`
    case 'gone':
      return `${title} is no longer among your recipes.`
  }
}

/** What the sheet says when it has no idea to show, and the button that helps. */
export function emptyWords(empty: EmptyReason | null, when: When): { text: string; button?: { label: string; does: 'recipe' | 'settings' | 'again' } } {
  switch (empty) {
    case null:
      return { text: 'Looking for ideas…' }
    case 'no_recipes':
      return { text: 'Add a few recipes and OpenSlate can suggest dinner.', button: { label: 'Add a recipe', does: 'recipe' } }
    case 'food_settings':
      return { text: "None of your recipes fits the family's food settings.", button: { label: 'Food settings', does: 'settings' } }
    case 'dismissed':
      return { text: `No more ideas for ${whenWord(when)}.`, button: { label: 'Show them again', does: 'again' } }
    default:
      return { text: `No ideas for ${whenWord(when)}.` }
  }
}
