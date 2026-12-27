import { dayToDate } from './dates'

/**
 * The text under a suggested recipe (docs/specs/recipe-ideas.md, section 4.5): at most two
 * sentences, the first ones that apply. Pure: every day is a day number that the caller gives.
 */

/** Most sentences under one idea. */
export const MAX_SENTENCES = 2
/** An item that expires at most this many days after the meal is named. */
export const EXPIRY_SENTENCE_DAYS = 3
/** Meals in 180 days from which "You make this often." is true. */
export const OFTEN_TIMES = 4
/** The most missing ingredients that are named. */
export const MAX_TO_BUY = 3

export interface ReasonFacts {
  /** The day the text is read, as a day number. */
  today: number
  /** What is on hand, counted as the recipe screen counts it. Null when the pantry is not in use or the recipe has no readable ingredient. */
  stock: { have: number; total: number } | null
  /** The pantry item to use first, when one expires soon enough. */
  expiring: { name: string; day: number } | null
  favorite: boolean
  /** The day it was last made, or null for never. */
  lastMadeDay: number | null
  /** It was made inside the no-repeat window, and the text must say so. */
  insideWindow: boolean
  /** Meals in the last 180 days. */
  timesMade: number
  /** The preferred cuisine it is tagged with ('middle-eastern'), or null. */
  cuisine: string | null
}

export type SentenceCode = 'stock' | 'expiring' | 'favorite' | 'made' | 'rested' | 'never_made' | 'often' | 'cuisine'

export interface Sentence {
  code: SentenceCode
  text: string
}

const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']

/** "today", "by tomorrow", "by Friday", and from a week on "by October 23", because "Friday" would then be the wrong one. */
function byDay(day: number, today: number): string {
  const left = day - today
  if (left <= 0) return 'today'
  if (left === 1) return 'by tomorrow'
  if (left < 7) return `by ${WEEKDAYS[(((day + 4) % 7) + 7) % 7]}`
  const [, month, date] = dayToDate(day).split('-').map(Number)
  return `by ${MONTHS[month - 1]} ${date}`
}

/** "Chicken Thighs" as it reads inside a sentence. A word with more capitals ("BBQ") stays as it is. */
function inSentence(name: string): string {
  return name
    .trim()
    .split(/\s+/)
    .map((w) => (w.slice(1) === w.slice(1).toLowerCase() ? w.toLowerCase() : w))
    .join(' ')
}

/** 'middle-eastern' as "Middle Eastern". */
function cuisineName(tag: string): string {
  return tag
    .split('-')
    .filter(Boolean)
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
    .join(' ')
}

function stockText({ have, total }: { have: number; total: number }): string | null {
  if (total <= 0) return null
  if (have >= total) return 'You have everything.'
  return have * 2 >= total ? `You have ${have} of ${total} ingredients.` : null
}

function madeText(days: number): string {
  if (days <= 0) return 'Made today.'
  return days === 1 ? 'Made yesterday.' : `Made ${days} days ago.`
}

function restText(days: number): string | null {
  if (days < 14) return null
  if (days < 28) return 'Not made for 2 weeks.'
  return days < 60 ? 'Not made for a month.' : 'Not made for 2 months.'
}

/**
 * The sentences for one idea, best first, at most `MAX_SENTENCES`. "Made 4 days ago." is never
 * crowded out: a recipe from inside the no-repeat window always says so.
 */
export function ideaSentences(facts: ReasonFacts): Sentence[] {
  const all: Sentence[] = []
  const add = (code: SentenceCode, text: string | null) => {
    if (text !== null) all.push({ code, text })
  }
  if (facts.stock !== null) add('stock', stockText(facts.stock))
  if (facts.expiring !== null) add('expiring', `Use the ${inSentence(facts.expiring.name)} ${byDay(facts.expiring.day, facts.today)}.`)
  if (facts.favorite) add('favorite', 'A favorite.')
  if (facts.lastMadeDay === null) add('never_made', 'Not planned before.')
  else {
    const days = facts.today - facts.lastMadeDay
    if (facts.insideWindow) add('made', madeText(days))
    else add('rested', restText(days))
  }
  if (facts.timesMade >= OFTEN_TIMES) add('often', 'You make this often.')
  if (facts.cuisine !== null) add('cuisine', `You like ${cuisineName(facts.cuisine)} food.`)
  const made = all.findIndex((s) => s.code === 'made')
  if (made >= MAX_SENTENCES) return [...all.slice(0, MAX_SENTENCES - 1), all[made]]
  return all.slice(0, MAX_SENTENCES)
}

/** "To buy: chicken broth, lemon.", or null unless one to three things are missing. */
export function toBuyText(missing: readonly string[]): string | null {
  return missing.length >= 1 && missing.length <= MAX_TO_BUY ? `To buy: ${missing.map(inSentence).join(', ')}.` : null
}
