import { chosenKey } from './chosen'
import { isCommonFood, splitSpoken } from './spoken'

/**
 * The words heard so far, from the texts that the recogniser sends. It sends the whole text again with
 * every word, but from iOS 18 on it starts from nothing after a pause, and says so with `ended`, or not at
 * all. Without this a list said with pauses would keep its last part only, and could lose its "no". Pure.
 */
export interface Heard {
  /** Parts that will not change any more. */
  closed: readonly string[]
  /** The part that still grows. */
  open: string
}

export const NOTHING: Heard = { closed: [], open: '' }

const wordsOf = (text: string): string[] => text.toLowerCase().match(/[\p{L}\p{N}']+/gu) ?? []

/** Each part ends in a pause. */
export const heardText = ({ closed, open }: Heard): string =>
  [...closed, open].filter((p) => p !== '').reduce((all, part) => (all === '' ? part : `${all}${/[.,;:!?]$/.test(all) ? '' : ','} ${part}`), '')

/** Whether `text` begins with all the words of `before`. */
function repeats(before: string, text: string): boolean {
  const [old, now] = [wordsOf(before), wordsOf(text)]
  return old.length > 0 && now.length >= old.length && old.every((w, i) => now[i] === w)
}

/** Words that say "we do not have it" of what comes next. */
const DENIES = /\b(?:no|not|without|out of|need|buy)\b|n['’]t\b/i

/**
 * Whether `text` is a new start and not a second thought about `open`. In doubt it is a new start when a "no" would be
 * lost: "no milk" and then "eggs" must not become "eggs" alone. A word too many costs a tap.
 */
function startsAgain(open: string, text: string): boolean {
  const [old, now] = [wordsOf(open), wordsOf(text)]
  if (old.length === 0) return false
  // Much shorter, and with another first word.
  if (old.length >= 3 && now.length * 2 <= old.length && old[0] !== now[0]) return true
  const { dontHave } = splitSpoken(open)
  // "No" can still grow into "noodles".
  const grew = now.length >= old.length && old.every((w, i) => now[i].startsWith(w))
  if (!grew && !now.some((w) => old.includes(w)) && (now.length < old.length || dontHave.length > 0 || DENIES.test(open))) return true
  // "No milk, no cheese" and then "no butter", or "no milk" and then "milk".
  const said = now.join(' ')
  const have = new Set(splitSpoken(text).have.map(({ name }) => chosenKey(name)))
  return dontHave.some((name) => isCommonFood(name) && (have.has(chosenKey(name)) || !said.includes(name.toLowerCase().replace(/s$/, ''))))
}

export function hear(heard: Heard, text: string, ended: boolean): Heard {
  const said = text.trim()
  let { closed, open } = heard
  if (said !== '') {
    // Older systems send everything since the start, also after a pause.
    if (repeats(heardText({ closed, open: '' }), said)) closed = []
    else if (startsAgain(open, said)) closed = [...closed, open]
    open = said
  }
  return ended && open !== '' ? { closed: [...closed, open], open: '' } : { closed, open }
}
