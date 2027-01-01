/**
 * The form of the answer about a document (a flyer, an invitation, an email), and its strict reading (#183).
 *
 * The answer comes from a model that read text of a stranger, so nothing in it is trusted. The outer form must be exact.
 * Inside it each item stands for itself: one that is not valid is left out and counted, because the others are as good
 * without it, and a parent looks at every one of them before anything is saved. Nothing is repaired or filled in.
 *
 * Dates are only read here. lib/ai/extract.ts finds the real day, in the household's time zone.
 */
import { INVISIBLE, exact, json, list, object, text, word, words } from './schema-parts'
import { WEEKDAYS, type DocumentItem, type DocumentItems } from './types'

export const DOCUMENT_ITEM_TYPES = ['event', 'task', 'list_item'] as const
/** So many fit into the shortest limit of an answer (openai-compatible.ts). */
export const MAX_DOCUMENT_ITEMS = 40
export const MAX_ITEM_CHARS = 100

/** A weekday that is not written. An empty text in a fixed list is not known to work with every service. */
const NO_WEEKDAY = 'none'

export const DOCUMENT_SCHEMA = object({
  items: list(
    object({
      type: words(DOCUMENT_ITEM_TYPES),
      title: text,
      date: text,
      weekday: words([...WEEKDAYS, NO_WEEKDAY]),
      end_date: text,
      start_time: text,
      end_time: text,
      place: text,
    })
  ),
})

const KEYS = ['type', 'title', 'date', 'weekday', 'end_date', 'start_time', 'end_time', 'place']

/** One line without what nobody sees. Undefined when it is no text or too long. */
function line(v: unknown): string | undefined {
  if (typeof v !== 'string' || v.length > 1000) return undefined
  const plain = v.replace(INVISIBLE, '').replace(/[\p{Cc}\p{Zl}\p{Zp}\s]+/gu, ' ').trim()
  return plain.length <= MAX_ITEM_CHARS ? plain : undefined
}

/** A text of exactly this form, null when it is empty, undefined when it is something else. */
function formed(v: unknown, form: RegExp): string | null | undefined {
  const value = line(v)
  if (value === undefined) return undefined
  return value === '' ? null : form.test(value) ? value : undefined
}
const DATE = /^(?:\d{4}-)?(?:0[1-9]|1[0-2])-(?:0[1-9]|[12]\d|3[01])$/
const TIME = /^(?:[01]\d|2[0-3]):[0-5]\d$/

function readItem(v: unknown): DocumentItem | undefined {
  const o = exact(v, KEYS)
  if (!o) return undefined
  const type = word(o.type, DOCUMENT_ITEM_TYPES)
  const title = line(o.title)
  const weekday = word(o.weekday, [...WEEKDAYS, NO_WEEKDAY])
  const place = line(o.place)
  const date = formed(o.date, DATE)
  const endDate = formed(o.end_date, DATE)
  const startTime = formed(o.start_time, TIME)
  const endTime = formed(o.end_time, TIME)
  // A title of signs only says nothing.
  if (!type || !title || !/[\p{L}\p{N}]/u.test(title) || !weekday || place === undefined) return undefined
  if (date === undefined || endDate === undefined || startTime === undefined || endTime === undefined) return undefined
  return { type, title, date, weekday: weekday === NO_WEEKDAY ? null : weekday, endDate, startTime, endTime, place: place === '' ? null : place }
}

/** The items of an answer, or undefined when it does not have the outer form. An empty list is valid. */
export function readDocumentItems(raw: string): DocumentItems | undefined {
  const found = exact(json(raw), ['items'])?.items
  if (!Array.isArray(found)) return undefined
  const items = found.slice(0, MAX_DOCUMENT_ITEMS).flatMap((v) => readItem(v) ?? [])
  return { items, dropped: found.length - items.length }
}
