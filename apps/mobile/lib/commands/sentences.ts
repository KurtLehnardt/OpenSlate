/** What is said. One sentence that can be understood without a screen, with every name as a person would say it. */
import type { Verdict } from './rules'

/** The names and the counts are said the same way by the Alexa skill, so they are in the shared package. */
export { addedSentence, countToHear, cutText, isCut, joinSpoken, listSentence, SPOKEN_NAMES, spokenName } from '@skylite/shared'

export const SAY = {
  nothingHeard: "I didn't hear what to add.",
  tooLong: 'That was too much at once. Nothing was added.',
  unreadable: "I couldn't read that. Nothing was changed.",
  unknownCommand: "This version of OpenSlate can't do that.",
  before: 'That was already done.',
  old: 'That was said more than a week ago. Please open OpenSlate to decide about it.',
  notSetUp: 'Please set up OpenSlate first.',
  noList: 'There is no grocery list yet.',
  added: 'Added.',
  /** For the name of an event. It is read out whole, or not at all. */
  longTitle: 'That name is too long to read back. Please say it shorter.',
  repeats: "I can't add events that repeat. Please add it in OpenSlate.",
  endFirst: 'The event has to end after it starts. Nothing was added.',
  /** A question while a backup, a restore, an erase or a join runs. */
  busy: 'OpenSlate is busy. Please try again.',
  /** For everything that stays in the queue. "Nothing was changed" would make a person say it again, and add it twice. */
  saved: 'I saved that. OpenSlate will add it when it opens next.',
  /** The same for what a person has to confirm first. */
  savedToAsk: 'I saved that. OpenSlate will ask you about it when it opens next.',
  /** It was started, and nobody knows whether it was done. */
  unsure: "I'm not sure that worked. Please check in OpenSlate.",
  /** The same in the app, where a person can look. After it, Add adds the event again. */
  maybeThere: 'This may already be in your calendar. Please look there first. Add it again?',
  /** For everything that does not. */
  failed: "That didn't work. Nothing was changed.",
} as const

/** What is said when a rule does not simply allow the action. */
export const REFUSALS: Record<Exclude<Verdict, 'allow'>, string> = {
  setting: 'Please unlock your device for that.',
  unlock: 'Please unlock your device for that.',
  phone: 'Please use your phone for that.',
  readBack: 'Please open OpenSlate for that.',
  confirm: 'Please open OpenSlate for that.',
  app: 'Please open OpenSlate for that.',
  never: "OpenSlate can't do that.",
}
