/** What is said. One sentence that can be understood without a screen, with every name as a person would say it. */
import { GROCERIES_LIST_NAME } from '../list-types'
import type { Verdict } from './rules'

/** How many items of a longer list are named; the number of all of them is always said. */
export const SPOKEN_NAMES = 5
/** A name longer than this is cut when a list is read out. It comes from the list, where it can have any length. */
const MAX_NAME_CHARS = 80

const WORDS = ['no', 'one', 'two', 'three', 'four', 'five']

const cut = (text: string): string => {
  const chars = Array.from(text)
  if (chars.length <= MAX_NAME_CHARS) return text
  const kept = chars.slice(0, MAX_NAME_CHARS - 1).join('')
  const space = kept.lastIndexOf(' ')
  return `${(space > kept.length / 2 ? kept.slice(0, space) : kept).trimEnd()}…`
}

/** One line, without the marks at its end that would break the sentence. Only the beginning of an endless text is looked at. */
const line = (text: string): string => text.slice(0, 1000).replace(/[\s\p{Cc}]+/gu, ' ').trim().replace(/[\s.,;:!?]+$/, '')

/** Text of any length on one short line. */
export const cutText = (text: string): string => cut(line(text))
/** Whether `cutText` would leave something of it out. */
export const isCut = (text: string): boolean => text.length > 1000 || Array.from(line(text)).length > MAX_NAME_CHARS

/**
 * An item within a sentence. The keyboard begins every item with a capital, so the first word loses it, unless another
 * word has one too ("Diet Coke") or it is more than a first letter ("BBQ").
 */
export function spokenName(text: string): string {
  const name = cutText(text)
  return /^\p{Lu}(?!\p{Lu})\P{Lu}*$/u.test(name) ? name.charAt(0).toLowerCase() + name.slice(1) : name
}

const listName = (name: string): string => cutText(name) || GROCERIES_LIST_NAME

/** "a", "a and b", "a, b and c". With "and" inside a name there is a comma before the last one, so that it can be heard. */
export function joinSpoken(names: readonly string[]): string {
  if (names.length <= 1) return names[0] ?? ''
  const comma = names.some((n) => /\sand\s/i.test(n)) ? ',' : ''
  return `${names.slice(0, -1).join(', ')}${comma} and ${names[names.length - 1]}`
}

/** Said as "and": then a listener cannot tell one name from two. */
const SOUNDS_LIKE_TWO = /\band\b|&/i

/**
 * The number, to be said with the names. They alone do not tell how "and" was understood: "milk and eggs" sounds the same as
 * one thing and as two. null for one name in which nothing could be split.
 */
export const countToHear = (items: readonly string[], names: string): string | null =>
  items.length > 1 ? `${items.length} things` : SOUNDS_LIKE_TWO.test(names) ? 'one thing' : null

/** Names everything that was added, with the number where it is needed. */
export function addedSentence(items: readonly string[], list: string): string {
  const names = joinSpoken(items.map(spokenName))
  const on = listName(list)
  const count = countToHear(items, names)
  return count ? `Added ${count} to ${on}: ${names}.` : `Added ${names} to ${on}.`
}

/** What is still to buy, in the order of the screen. */
export function listSentence(open: readonly string[], list: string): string {
  const on = listName(list)
  const names = joinSpoken(open.slice(0, SPOKEN_NAMES).map(spokenName))
  if (open.length === 0) return `There is nothing to buy on ${on}.`
  if (open.length === 1) return `There is one thing on ${on}: ${names}.`
  const count = `There are ${open.length} things on ${on}`
  return open.length <= SPOKEN_NAMES ? `${count}: ${names}.` : `${count}. The first ${WORDS[SPOKEN_NAMES]} are ${names}.`
}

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
