/**
 * How things on a list are said: every name as a person would say it, and a number where the names alone could be
 * misheard. Used by the command layer of the app (apps/mobile/lib/commands) and by the Alexa skill (apps/web/src/lib/alexa).
 */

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

const listName = (name: string): string => cutText(name) || 'Groceries'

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
