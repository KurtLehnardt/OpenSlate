/**
 * Turning the text left over on a line (after the date and time are taken out)
 * into a title and a place. Pure.
 */

const LABEL = /^(?:what|event|title|subject|re|fwd?|reminder|when|date|time|where|location|place|venue|details?|note)\s*:\s*/i
const LEAD_IN =
  /^(?:(?:please\s+)?join\s+us\s+(?:for|at)|you(?:'|’)re\s+invited\s+to|you\s+are\s+invited\s+to|don(?:'|’)t\s+forget(?:\s+about)?|(?:just\s+a\s+|friendly\s+)?reminder\s*(?:that|about|for)?|come\s+(?:to|join)|save\s+the\s+date\s*(?:for)?)\s*(?:the\s+|a\s+|an\s+|our\s+|your\s+)?/i
const POSSESSIVE = /^(?:your|our|my)\s+/i
const TRAILING = /(?:\s+|^)(?:is|are|will\s+be|will\s+take\s+place|begins|starts|at|on|from|by|to|for|in|the|and|&|@|-|:|,|;|\|)\s*$/i
const LEADING = /^(?:at|on|from|-|:|,|;|\||@|\.)\s+/i
const LEADING_PUNCT = /^[\s\-:,;|.@)]+/
const TRAILING_PUNCT = /[\s\-:,;|(@]+$/
const FILLER = /\b(?:daily)\b/gi

/** Titles that are not events. */
const NOT_EVENTS = /^(?:bye(?:\s+week)?|no\s+game|tbd|tba|n\/a|date|time|location|rsvp|free(?:\s+admission)?|page\s*\d+|thank\s+you|thanks|total|subtotal)$/i

/** A street number then a capitalised word ("410 Industrial Way"), case sensitive so "10 minutes" is not one. */
const STREET_NUMBER = /(?:^|\s)\d{1,5}\s+[A-Z][a-z]/
const STREET_WORD = /\b(?:street|st\.|avenue|ave\.?|road|rd\.|boulevard|blvd\.?|drive|lane|court|ct\.)(?![a-z])/i
/** Words that name a place when they end a short line ("Westside Park", "Maple Field"). */
const PLACE_WORD = /\b(?:park|field|library|gym|gymnasium|auditorium|church|center|centre|hall|clinic|dental|hospital|stadium|complex)\b/i

export function stripBullets(line: string): string {
  return line.replace(/^\s*(?:[•*·▪◦>]+|-+(?=\s)|\d{1,2}[.)](?=\s))\s*/, '')
}

function titleCaseIfShouting(s: string): string {
  const letters = s.replace(/[^A-Za-z]/g, '')
  if (letters.length < 4 || letters !== letters.toUpperCase()) return s
  return s.toLowerCase().replace(/(^|[\s(-])([a-z])/g, (_m, a: string, b: string) => a + b.toUpperCase())
}

/** The words of a cleaned title. */
export function wordCount(s: string): number {
  return s.split(/\s+/).filter(Boolean).length
}

/** Cleans leftover line text into a title. Returns '' when nothing event-like is left. */
export function cleanTitle(raw: string): string {
  return cleanTitleDetailed(raw).title
}

/** Like cleanTitle, and says when the text was a real word that is just not an event ("BYE WEEK"). */
export function cleanTitleDetailed(raw: string): { title: string; stopped: boolean } {
  let s = stripBullets(raw).replace(/\s+/g, ' ').trim()
  for (let i = 0; i < 3 && LABEL.test(s); i++) s = s.replace(LABEL, '')
  s = s.replace(LEAD_IN, '').replace(POSSESSIVE, '')
  s = s.replace(FILLER, ' ').replace(/\s+/g, ' ').trim()
  for (let i = 0; i < 6; i++) {
    const next = s.replace(TRAILING_PUNCT, '').replace(TRAILING, '').replace(LEADING_PUNCT, '').replace(LEADING, '').trim()
    if (next === s) break
    s = next
  }
  s = s.replace(/[.]+$/, '').trim()
  if (!/[A-Za-z]{2}/.test(s)) return { title: '', stopped: false }
  s = titleCaseIfShouting(s)
  s = s.charAt(0).toUpperCase() + s.slice(1)
  if (NOT_EVENTS.test(s.replace(/[!.?]+$/, ''))) return { title: '', stopped: true }
  return { title: s, stopped: false }
}

/** True when a cleaned title is plausible as an event name. */
export function plausibleTitle(s: string, maxWords = 12): boolean {
  return s.length >= 2 && s.length <= 80 && wordCount(s) <= maxWords
}

/** A short, sentence-free line that could stand alone as an all-day event ("No school", "Picture Day"). */
export function titleLike(s: string): boolean {
  if (!plausibleTitle(s, 6)) return false
  if (/[.!?]$/.test(s) || /[?]/.test(s)) return false
  if (/^(?:please|thank|thanks|dear|hi|hello|questions|call|visit|bring|note|remember|let\s+me)\b/i.test(s)) return false
  return true
}

/** A street address: a number and a street name, or a street word. Safe to reject as a title. */
export function streetLike(s: string): boolean {
  return s.length <= 80 && !/[!?]$/.test(s) && (STREET_NUMBER.test(s) || STREET_WORD.test(s))
}

/** A street address or a named place, for a line that follows an event and may be where it is. */
export function addressLike(s: string): boolean {
  return streetLike(s) || (s.length <= 60 && wordCount(s) <= 6 && PLACE_WORD.test(s) && !/[.!?]$/.test(s))
}

/**
 * Takes "@ Place" or "at Place" (a capitalised place) off the end of the text.
 * Returns the text without it and the place.
 */
export function splitLocation(text: string): { rest: string; location: string | null } {
  const m = /(?:^|\s)(?:@|at)\s+(?=[A-Z0-9])(.+)$/.exec(text)
  if (!m) return { rest: text, location: null }
  const place = cleanPlace(m[1])
  if (place === '' || wordCount(place) > 8) return { rest: text, location: null }
  return { rest: text.slice(0, m.index), location: place }
}

export function cleanPlace(raw: string): string {
  let s = raw.replace(/\s+/g, ' ').trim()
  for (let i = 0; i < 4; i++) {
    const next = s.replace(TRAILING_PUNCT, '').replace(TRAILING, '').replace(/[.]+$/, '').trim()
    if (next === s) break
    s = next
  }
  return s.replace(LEADING_PUNCT, '').trim()
}
