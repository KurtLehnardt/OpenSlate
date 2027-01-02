/**
 * Whether a shared text is a recipe or has events, without AI (docs/specs/share-extension.md, section 3.5). Pure. Only a
 * first guess: both import screens can hand the text to the other one (components/share/ImportSwitch.tsx).
 */
import { findDates } from '../event-import/dates'
import { parseEvents } from '../event-import/parse'

/** A heading, and not "Ingredients must be nut free". */
const INGREDIENTS = /^[^\p{L}\n]*(?:ingredients?|ingrédients?|ingredientes|zutaten)[*_ \t]*(?:[:(\d-].*|(?:for|serves|für|pour|para)\b.{0,25})?$/imu
/** "2 cups flour", "1/2 tsp salt". */
const AMOUNT = /^[^\w½⅓⅔¼¾]*(?:\d+\s*[½⅓⅔¼¾]?|[½⅓⅔¼¾])(?:[\d\s./-]*\d)?\s*(?:cups?|tbsp|tsp|tablespoons?|teaspoons?|oz|ounces?|lbs?|pounds?|g|grams?|kg|ml|l|cloves?|pinch|cans?|sticks?|slices?|pints?|quarts?|gallons?)\b/gim
const AMOUNTS = 2
/** A step of a recipe: it begins a line or a part of a sentence. "Bake sale" is none. */
const STEP =
  /(?:^[\W\d_]*|[.;,!]\s+|\b(?:and|then)\s+)(?:preheat|bake|roast|boil|simmer|fry|saut[eé]|stir|whisk|mix|chop|mash|melt|knead|drain|dice|mince|marinate|soak|blend|grill|grate|peel|combine|pour|cook|rub|soften|let (?:it |them )?(?:rise|rest|cool|stand))(?![\w-])(?!\s+(?:sale|off|out|night|dinner|lunch|party|class|day)\b)/gim

/** Nobody writes this in a recipe. */
const INVITATION = /\b(?:you(?:['’]| a)re (?:\w+ )?invited|rsvp|permission slip|please (?:bring|return|sign|reply|rsvp)|dear (?:families|parents|all|team|neighbou?rs)|liebe eltern|estimad[ao]s|chers parents)\b/i
const GATHERING = /\b(?:potluck|sale|run|trip|class|concert|meeting|practice|tournament|rehearsal|recital|workshop)\b/i

const TIME = /\b\d{1,2}(?::\d{2})?\s*[ap]\.?m\b|\b(?:[01]?\d|2[0-3]):[0-5]\d\b|\b(?:[01]?\d|2[0-3])\s?(?:uhr|h(?:[0-5]\d)?)\b/i
const WEEKDAY = /\b(?:(?:mon|tues|wednes|thurs|fri|satur|sun)days?|today|tonight|tomorrow)\b/i
/** "12. Dezember", "12.12.", "12 de diciembre", "15 décembre". The reader of the app knows English only, but this is no recipe. */
const OTHER_DATE =
  /\b\d{1,2}\.\s?(?:\d{1,2}\.|(?:jan|feb|mär|apr|mai|jun|jul|aug|sep|okt|nov|dez))|\b\d{1,2}(?:er)?\s+(?:de\s+)?(?:enero|febrero|marzo|abril|mayo|junio|julio|agosto|se[p]?tiembre|octubre|noviembre|diciembre|janvier|février|mars|avril|mai|juin|juillet|août|septembre|octobre|novembre|décembre)/i
/** When the recipe was written, and not when something takes place. */
const WRITTEN = /^\W*(?:posted|published|updated|printed|added|saved)\b/i

/** A line with a day and a time. */
const isDated = (line: string) => TIME.test(line) && !WRITTEN.test(line) && (WEEKDAY.test(line) || OTHER_DATE.test(line) || findDates(line).length > 0)

export type ImportSide = 'recipe' | 'events'

/** In doubt a recipe, as before there was a choice. `today`: YYYY-MM-DD. */
export function guessSide(text: string, today: string): ImportSide {
  if (INGREDIENTS.test(text)) return 'recipe'
  const invitation = INVITATION.test(text)
  // An invitation can ask somebody to bake a cake.
  if ((text.match(STEP)?.length ?? 0) > (invitation ? 1 : 0)) return 'recipe'
  const isDatedIn = (part: string) => part.split('\n').some(isDated)
  if ((text.match(AMOUNT)?.length ?? 0) >= AMOUNTS) {
    // What everybody brings has amounts too, but first comes what takes place and when.
    const head = text.slice(0, text.search(AMOUNT))
    return isDatedIn(head) && (invitation || GATHERING.test(head)) ? 'events' : 'recipe'
  }
  return invitation || isDatedIn(text) || parseEvents(text, today).candidates.length > 0 ? 'events' : 'recipe'
}
