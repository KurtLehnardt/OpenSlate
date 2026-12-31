/**
 * The words of the widgets that no screen of the app says (docs/specs/widgets.md, sections 2.3 and 5). Everything else
 * is said by lib/today/words.ts. Pure.
 */
import { dayKeyForms } from '../dates'
import { clusters } from '../graphemes'

/** Titles and names longer than this are cut. */
export const MAX_TEXT_CHARS = 80

/** Above the title of the card. */
export const NEXT_LABEL = 'Next'
export const NOW_LABEL = 'Now'
export const TODAY_LABEL = 'Today'
/** In front of an event that is on. */
export const NOW_LEAD = 'Now'
export const ALL_DAY = 'All day'

/** "As of Tuesday". */
export const asOfDay = (day: string): string => `As of ${dayKeyForms(day)[0].split(',')[0]}`
/** "As of 3:40 PM". */
export const asOfTime = (time: string): string => `As of ${time}`
/** A line that begins with a capital: "Day 2 of 3". */
export const capitalised = (text: string): string => text.charAt(0).toUpperCase() + text.slice(1)

/** Half of a surrogate pair is not text: the reader of the file would refuse all of it. */
const wellFormed = (ch: string): string => (/^[\uD800-\uDFFF]$/.test(ch) ? '\uFFFD' : ch)

/**
 * Text of any length as one line of at most `max` code points, the "…" of a cut one included. An emoji and a letter with
 * its marks stay whole. Only the beginning of an endless text is looked at.
 */
export function clip(text: string, max = MAX_TEXT_CHARS): string {
  const head = Array.from(text.slice(0, 2000), wellFormed).join('')
  const line = head.replace(/[\s\p{Cc}]+/gu, ' ').trim()
  if (text.length <= 2000 && Array.from(line).length <= max) return line
  let kept = ''
  let length = 0
  for (const cluster of clusters(line)) {
    length += Array.from(cluster).length
    if (length > max - 1) break
    kept += cluster
  }
  return `${kept.trimEnd()}…`
}
