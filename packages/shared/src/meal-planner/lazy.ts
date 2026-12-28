/**
 * Tables that are made when they are first asked for. The app loads this package when it starts, and the
 * lists of foods and kitchen words take longer to prepare than everything else in it together. Most starts
 * never need them.
 */

/** The value of `make`, made at the first call and kept. When it throws, nothing is kept and the next call tries again. */
export function once<T>(make: () => T): () => T {
  let made: { value: T } | null = null
  return () => (made ??= { value: make() }).value
}

/** What the lists here are asked: a `ReadonlySet` has it too. */
export interface WordSet extends Iterable<string> {
  has(word: string): boolean
}

export function lazySet(words: () => Iterable<string>): WordSet {
  const set = once(() => new Set(words()))
  return { has: (word) => set().has(word), [Symbol.iterator]: () => set()[Symbol.iterator]() }
}

export interface WordMap<T> extends Iterable<[string, T]> {
  has(word: string): boolean
  get(word: string): T | undefined
}

export function lazyMap<T>(entries: () => Iterable<readonly [string, T]>): WordMap<T> {
  const map = once(() => new Map(entries()))
  return { has: (word) => map().has(word), get: (word) => map().get(word), [Symbol.iterator]: () => map()[Symbol.iterator]() }
}

export function lazyList<T>(items: () => T[]): Iterable<T> {
  const list = once(items)
  return { [Symbol.iterator]: () => list()[Symbol.iterator]() }
}
