/** The words of "Suggested for tonight" (docs/specs/recipe-ideas.md 4.5, 4.6 and 5.1). Pure. */
import type { EmptyReason, Suggestion } from '@skylite/shared'
import type { IdeaDay } from './suggestions'

type When = IdeaDay['when']

export const whenWord = (when: When): 'tonight' | 'tomorrow' => (when === 'today' ? 'tonight' : 'tomorrow')
export const ideasHeading = (when: When): string => `Suggested for ${whenWord(when)}`
export const notNowLabel = (when: When): string => `Not ${whenWord(when)}`

/** Why, in one line: "You have 7 of 9 ingredients. Use the spinach by tomorrow." */
export const ideaReason = (idea: Pick<Suggestion, 'sentences'>): string => idea.sentences.map((s) => s.text).join(' ')

/** What VoiceOver reads for an idea. */
export const ideaLabel = (idea: Pick<Suggestion, 'title' | 'sentences' | 'toBuy'>): string =>
  [`${idea.title}.`, ideaReason(idea), idea.toBuy ?? ''].filter(Boolean).join(' ')

export const plannedText = (title: string, when: When): string => `${title} is planned for ${whenWord(when)}.`
export const takenText = (dinner: string, when: When): string => `${dinner} for ${whenWord(when)} is planned already.`
export const unsuitableText = (title: string): string => `${title} does not fit your food settings any more, so it was not planned.`
export const goneText = (title: string): string => `${title} is no longer among your recipes.`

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
