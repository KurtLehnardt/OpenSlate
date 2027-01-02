/**
 * Finding what was meant in what Alexa heard. It writes down "the dishes" for the chore "Wash dishes", and "tobi" for Toby.
 * Nothing is guessed when two fit the same: then the person is asked. Pure.
 */
const FILLER = new Set(['the', 'a', 'an', 'my', 'our', 'your', 'his', 'her', 'their', 'chore', 'task', 'to', 'of', 'please'])

/** Small letters, no accents, no marks. "Toby's" is "toby". */
const plain = (text: string): string =>
  text.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase().replace(/['\u2019]s\b/g, '').replace(/['\u2019]/g, '').replace(/[^\p{L}\p{N}]+/gu, ' ').trim()

const stem = (word: string): string => (word.length > 3 ? word.replace(/ies$/, 'y').replace(/(?:es|s|ing|ed)$/, '') : word)

/** The number of letters to change, to add or to leave out. Stops counting above `max`. */
function distance(a: string, b: string, max: number): number {
  if (Math.abs(a.length - b.length) > max) return max + 1
  let row = Array.from({ length: b.length + 1 }, (_, i) => i)
  for (let i = 1; i <= a.length; i++) {
    const next = [i]
    for (let j = 1; j <= b.length; j++) next.push(Math.min(row[j] + 1, next[j - 1] + 1, row[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1)))
    row = next
  }
  return row[b.length]
}

const allowed = (word: string): number => (word.length >= 7 ? 2 : word.length >= 4 ? 1 : 0)
const alike = (a: string, b: string): boolean => a === b || stem(a) === stem(b) || distance(a, b, allowed(a)) <= Math.min(allowed(a), allowed(b))

/** The entries that fit best, or none. More than one means that a person has to be asked. */
function best<T>(entries: readonly T[], score: (entry: T) => number): T[] {
  let top = 0
  let found: T[] = []
  for (const entry of entries) {
    const s = score(entry)
    if (s > top) [top, found] = [s, [entry]]
    else if (s === top && s > 0) found.push(entry)
  }
  return found
}

/** People by their name as said: the whole name, then its first word, then one that sounds nearly the same. */
export function findPeople<T extends { name: string }>(people: readonly T[], said: string): T[] {
  const name = plain(said)
  if (!name) return []
  return best(people, (p) => {
    const whole = plain(p.name)
    if (!whole) return 0
    if (whole === name) return 4
    const first = whole.split(' ')[0]
    if (first === name.split(' ')[0]) return 3
    return distance(first, name, allowed(name)) <= Math.min(allowed(name), allowed(first)) ? 2 : 0
  })
}

/** Chores by their title as said. All words of one of the two have to be in the other one, or most of the words said. */
export function findChores<T extends { title: string }>(chores: readonly T[], said: string): T[] {
  const words = (text: string): string[] => {
    const every = plain(text).split(' ').filter(Boolean)
    const kept = every.filter((w) => !FILLER.has(w))
    return kept.length > 0 ? kept : every
  }
  const want = words(said)
  if (want.length === 0) return []
  return best(chores, (chore) => {
    const title = words(chore.title)
    if (title.length === 0) return 0
    if (title.join(' ') === want.join(' ')) return 100
    // "dish washer" and "dishwasher".
    if (title.join('').includes(want.join('')) && want.join('').length >= 4) return 60
    const hits = want.filter((w) => title.some((t) => alike(w, t))).length
    const share = (2 * hits) / (want.length + title.length)
    if (hits === want.length || title.every((t) => want.some((w) => alike(t, w)))) return 50 + share
    return hits / want.length >= 0.6 ? share : 0
  })
}

/** "dishes as done for Toby" is the chore "dishes" and the person "Toby". */
export function readDone(said: string): { chore: string; who: string | null } {
  let text = said.trim().replace(/[.!?]+$/, '')
  let who: string | null = null
  const person = /\s+(?:for|by)\s+([\p{L}'\u2019-]+(?:\s+[\p{L}'\u2019-]+)?)$/iu
  const state = /(?:^|\s+)(?:(?:is|are|was|were|as|has been|have been)\s+)?(?:all\s+)?(?:done|complete|completed|finished|checked off|off)$/i
  // "dishes for Toby as done" and "dishes as done for Toby".
  for (let i = 0; i < 2; i++) {
    text = text.replace(state, '')
    const found = who === null ? person.exec(text) : null
    if (found) {
      who = found[1]
      text = text.slice(0, found.index)
    }
  }
  return { chore: text.trim(), who }
}

/** "milk to the grocery list" is "milk". The words of the sentence around the slot can end up in it. */
export const readItems = (said: string): string =>
  said.trim().replace(/(?:^|\s+)(?:to|on|onto|in)\s+(?:(?:the|our|my)\s+)?(?:(?:grocery|groceries|shopping)(?:\s+list)?|list)$/i, '').trim()
