/** The words under a suggested recipe (docs/specs/recipe-ideas.md 4.5). Pure. */
import type { Suggestion } from '@skylite/shared'

/** Why, in one line: "You have 7 of 9 ingredients. Use the spinach by tomorrow." */
export const ideaReason = (idea: Pick<Suggestion, 'sentences'>): string => idea.sentences.map((s) => s.text).join(' ')

/** What VoiceOver reads for an idea. */
export const ideaLabel = (idea: Pick<Suggestion, 'title' | 'sentences' | 'toBuy'>): string =>
  [`${idea.title}.`, ideaReason(idea), idea.toBuy ?? ''].filter(Boolean).join(' ')
