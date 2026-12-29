/** The words of "Photo" on "What can I make?" (docs/specs/recipe-ideas.md 5.4). Pure. */
import { AI_ERRORS } from '../ai/errors'
import { infoOf } from '../ai/providers'
import type { Receiver } from '../ai/types'
import type { PhotoProblem, PhotoState } from './photo'
import type { Problem } from './speak-words'

export const PHOTO_HINT = 'Open the door wide and take one photo per shelf.'
/** While the service has the photo. Before that, a parent is asked. */
export const lookingText = (by: Receiver): string => `${infoOf(by).product} is looking at your photo.`
export const PHOTO_LIMITS = 'A photo cannot show whether food is still good or what is in a jar. Check labels.'
export const MAYBE_TITLE = 'Maybe'
export const MAYBE_NOTE = 'Tap what you have.'

const PROBLEMS: Record<Extract<PhotoProblem, string>, Problem> = {
  denied: { text: 'OpenSlate may not use the camera. Allow it in the Settings app, or choose a photo.', settings: true },
  pick: { text: 'Could not get a photo. Try again, or type instead.', settings: false },
  read: { text: 'Could not look at that photo. Try another one, or type instead.', settings: false },
  left: { text: 'The photo was deleted, because OpenSlate was not in front. Add it again.', settings: false },
}
export const photoProblem = (problem: PhotoProblem): Problem => (typeof problem === 'string' ? PROBLEMS[problem] : { text: problem.text, settings: false })

/** What to say when a request is out and somebody ends it. */
export const endedText = (why: 'cancel' | 'background'): string => (why === 'cancel' ? AI_ERRORS.cancelled : `${PROBLEMS.left.text} The request may still be billed.`)

/** Under the photos once they were read, or null. Every name is a suggestion, so it is a question. */
export function foundInPhoto({ busy, read, sure, maybe }: PhotoState): string | null {
  if (!read || busy === 'reading') return null
  if (sure.length > 0) return 'Is this right? Tap what is wrong. Add what is missing.'
  if (maybe.length > 0) return 'Is this right? Add what is missing.'
  return 'No food was recognized. Try another photo, or add what you have.'
}

/** What VoiceOver says once the photos were read. */
export function foundInPhotoSpoken(state: PhotoState): string | null {
  const text = foundInPhoto(state)
  if (text === null) return null
  const said = [text]
  if (state.sure.length > 0) said.push(`Added: ${state.sure.join(', ')}.`)
  if (state.maybe.length > 0) said.push(`${MAYBE_TITLE}: ${state.maybe.join(', ')}.`)
  return said.join(' ')
}
