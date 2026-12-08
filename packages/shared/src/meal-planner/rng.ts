/**
 * Seeded randomness. Math.random is never used: the same seed always gives
 * the same numbers, on every engine (Node and Hermes alike).
 */

/** FNV-1a, 32 bit. Hashes any string to an unsigned integer. */
export function hashString(text: string): number {
  let h = 0x811c9dc5
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i)
    h = Math.imul(h, 0x01000193)
  }
  return h >>> 0
}

/** Mulberry32: a small, fast generator. Returns a function that yields numbers in [0, 1). */
export function createRng(seed: number): () => number {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

/**
 * A seed (number or text) as an unsigned 32-bit integer. Safe integers map to
 * themselves (modulo 2^32). Anything else, such as 0.25 or 0.75 or "reroll-3",
 * is hashed from its text, so fractional seeds never collapse to 0.
 */
export function seedToInt(seed: number | string): number {
  if (typeof seed === 'number' && Number.isSafeInteger(seed)) return seed >>> 0
  return hashString(String(seed))
}

/**
 * One number in [0, 1) for a key under a seed. It depends only on the seed
 * and the key, not on how many numbers were drawn before, so the plan does not
 * change when recipes are reordered or candidates are filtered differently.
 */
export function keyedRandom(seed: number | string, key: string): number {
  return createRng(hashString(`${seedToInt(seed)}|${key}`))()
}
