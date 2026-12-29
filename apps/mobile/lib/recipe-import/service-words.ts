/** What the photo import says when the family's AI service reads the pages (docs/specs/recipe-ideas.md 5.8). Pure. */
import { AI_ERRORS } from '../ai/errors'
import { infoOf } from '../ai/providers'
import type { Receiver } from '../ai/types'

/** The name of what reads, as in "Read by Claude". */
export const readerName = (by: Receiver): string => infoOf(by).product
export const readWithLabel = (by: Receiver): string => `Read with ${readerName(by)}`
export const READ_WITH_HINT = 'For handwriting, or when the text below has many mistakes.'
export const readingWithText = (by: Receiver, pages: number): string => `${readerName(by)} is reading your ${pages === 1 ? 'photo' : 'photos'}.`
export const noRecipeText = (by: Receiver): string => `${readerName(by)} found no recipe in this.`
/** The photos of the pages are gone, because the app was not in front. */
export const addAgainText = (by: Receiver, pages: number): string =>
  pages === 1 ? `To read it with ${readerName(by)}, remove the page and add its photo again.` : `To read them with ${readerName(by)}, remove the pages and add their photos again.`

/** What to say when a request is out and somebody ends it. */
export const endedText = (why: 'cancel' | 'background'): string =>
  why === 'cancel' ? AI_ERRORS.cancelled : 'The request was stopped, because OpenSlate was not in front. It may still be billed.'
