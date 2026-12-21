/**
 * Turning the text left over on a line (after the date and time are taken out)
 * into a title and a place. Pure.
 */

const LABEL = /^(?:what|event|title|subject|re|fwd?|reminder|when|date|time|where|location|place|venue|details?|note|inclement\s+weather|weather\s+alert|alert|notice|important)\s*:\s*/i
const LEAD_IN =
  /^(?:(?:please\s+)?join\s+us\s+(?:for|at)|you(?:'|’)re\s+invited\s+to|you\s+are\s+invited\s+to|don(?:'|’)t\s+forget(?:\s+about)?|(?:just\s+a\s+|friendly\s+)?reminder\s*(?:that|about|for)?|come\s+(?:to|join)|save\s+the\s+date\s*(?:for)?)\s*(?:the\s+|a\s+|an\s+|our\s+|your\s+)?/i
/** "Hi all, the party is ...": a greeting at the start of a sentence is not part of the title. */
const GREETING = /^(?:hi|hello|hey|dear)\b[^,.!:]{0,30}[,!]\s*/i
const POSSESSIVE = /^(?:your|our|my)\s+/i
const TRAILING = /(?:\s+|^)(?:is|are|will\s+be|will\s+take\s+place|begins|starts|at|on|from|by|to|for|in|the|and|&|@|-|:|,|;|\|)\s*$/i
const LEADING = /^(?:at|on|from|to|-|:|,|;|\||@|\.)\s+/i
const LEADING_PUNCT = /^[\s\-:,;|.@)]+/
const TRAILING_PUNCT = /[\s\-:,;|(@]+$/
const FILLER = /\b(?:daily)\b/gi

/** Titles that are not events. */
const NOT_EVENTS = /^(?:bye(?:\s+week)?|no\s+game|tbd|tba|n\/a|date|time|location|rsvp|free(?:\s+admission)?|(?:appointment\s+)?reminders?|upcoming\s+(?:appointments?|dates?|events?)|important\s+dates|page\s*\d+|thank\s+you|thanks|total|subtotal)$/i

/** A number, up to three capitalised words, then a street-type word ("410 Industrial Way", "1500 Elm Ave"). */
const STREET_TYPES = 'street|st|avenue|ave|road|rd|boulevard|blvd|drive|dr|lane|ln|court|ct|way|place|pl|circle|cir|parkway|pkwy|highway|hwy'
const NUMBER_STREET = new RegExp(`(?:^|\\s)\\d{1,5}\\s+(?:[A-Z][\\w'.-]*\\s+){0,3}(?:${STREET_TYPES})\\b\\.?(?:\\s|,|$)`, 'i')
/** A capitalised street name that ends the line ("Main St", "Maple Avenue"). Case sensitive, so "use the main st entrance" is not one. */
const NAME_STREET = new RegExp(`^(?:[A-Z][\\w'.-]*\\s+){1,3}(?:${STREET_TYPES.split('|').map((w) => w[0].toUpperCase() + w.slice(1)).join('|')})\\.?$`)
/** Words that name a place when they end a short line ("Westside Park", "Maple Field"). */
const PLACE_WORD = /\b(?:park|field|library|gym|gymnasium|auditorium|church|center|centre|hall|clinic|dental|hospital|stadium|complex)\b/i
/** A short run of capitalised words (and "of", "the", "and"): a name, not a sentence. */
const NAME_WORDS = /^[A-Z][\w'&.-]*(?:\s+(?:of|the|and|&|[A-Z][\w'&.-]*)){0,4}$/
/** Short words that are plain words, not acronyms, when a line is shouting. */
const PLAIN_SHORT = new Set(
  'a an and are at bus camp club day fair for fun game in is it meet new no of on or our out run sale show the to trip we day open race test tour week year with your'.split(' ')
)

export function stripBullets(line: string): string {
  return line.replace(/^\s*(?:[•*·▪◦>]+|-+(?=\s)|\d{1,2}[.)](?=\s))\s*/, '')
}

function titleCaseIfShouting(s: string): string {
  const letters = s.replace(/[^A-Za-z]/g, '')
  if (letters.length < 4 || letters !== letters.toUpperCase()) return s
  // Acronyms of up to four letters ("PTA", "YMCA") keep their capitals; plain short words ("DAY") do not.
  return s.replace(/[A-Za-z][A-Za-z']*/g, (w) => {
    if (w.length <= 4 && w.length >= 2 && !PLAIN_SHORT.has(w.toLowerCase())) return w
    return w.charAt(0) + w.slice(1).toLowerCase()
  })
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
  s = s.replace(GREETING, '').replace(LEAD_IN, '').replace(POSSESSIVE, '')
  s = s.replace(FILLER, ' ').replace(/\s+([,;:])/g, '$1').replace(/\s+/g, ' ').trim()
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

/** A street address: a number, a street name and a street-type word, or a capitalised street name. Safe to reject as a title. */
export function streetLike(s: string): boolean {
  return s.length <= 80 && !/[!?]$/.test(s) && (NUMBER_STREET.test(s) || NAME_STREET.test(s))
}

/** A street address or a named place, for a line that follows an event and may be where it is. */
export function addressLike(s: string): boolean {
  return streetLike(s) || (s.length <= 60 && wordCount(s) <= 5 && PLACE_WORD.test(s) && NAME_WORDS.test(s))
}

/**
 * Takes "@ Place" or "at Place" (a capitalised place) off the end of the text.
 * Returns the text without it and the place.
 */
export function splitLocation(text: string): { rest: string; location: string | null; badTime: boolean } {
  const m = /(?:^|\s)(?:@|at)\s+(?=[A-Z0-9])(.+)$/.exec(text)
  if (!m) return { rest: text, location: null, badTime: false }
  const place = cleanPlace(m[1])
  // "at 7" or "@ 4:30" is a time that could not be read, not a place.
  if (/^\d{1,2}(?::\d{2})?$/.test(place)) return { rest: text, location: null, badTime: true }
  if (!/[A-Za-z]{2}/.test(place) || wordCount(place) > 8) return { rest: text, location: null, badTime: false }
  return { rest: text.slice(0, m.index), location: place, badTime: false }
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
