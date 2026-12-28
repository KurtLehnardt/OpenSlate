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

/** Text that starts with another word and is much shorter is a new start, not a second thought about the old one. */
function startsAgain(open: string, text: string): boolean {
  const [old, now] = [wordsOf(open), wordsOf(text)]
  return old.length >= 3 && now.length * 2 <= old.length && old[0] !== now[0]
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
