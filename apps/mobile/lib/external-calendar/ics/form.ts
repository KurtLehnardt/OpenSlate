/**
 * The pure parts of the Calendars settings screens: validating the subscribe
 * form, default name and colour, how members are summed up, the help text, the
 * delete confirmation and the accessibility label of a row. No React, no
 * database.
 */
import { EVENT_COLOR_OPTIONS } from '../../event-colors'
import { joinNames } from '../../member-assign'
import { isDuplicateFeed, normalizeFeedUrl } from './url'

export const MAX_SUBSCRIPTIONS = 20
export const MAX_NAME_CHARS = 100

export const SECRET_ADDRESS_WARNING = 'Anyone who has this address can read the calendar. Do not share it.'

export const FEED_HELP = {
  google:
    'Google Calendar (on the web): Settings, choose the calendar, Integrate calendar, then copy the "Secret address in iCal format". Paste it here.',
  icloud:
    'iCloud: in the Calendar app, tap the calendar\'s info button, turn on Public Calendar, then tap Share Link and copy the link. Paste it here.',
  others: 'School, team and club calendars often show a "subscribe" or "iCal" link. Outlook: publish the calendar and copy the ICS link.',
} as const

export type SubscribeCheck = { ok: true; url: string; host: string } | { ok: false; field: 'url'; message: string }

/** Checks the address before anything is downloaded. */
export function validateSubscribe(input: { url: string; existingUrls: readonly string[] }): SubscribeCheck {
  const check = normalizeFeedUrl(input.url)
  if (!check.ok) return { ok: false, field: 'url', message: check.message }
  if (input.existingUrls.length >= MAX_SUBSCRIPTIONS) {
    return { ok: false, field: 'url', message: `You can follow at most ${MAX_SUBSCRIPTIONS} calendars. Remove one first.` }
  }
  if (isDuplicateFeed(input.existingUrls, check.url)) return { ok: false, field: 'url', message: 'You already follow this calendar.' }
  return { ok: true, url: check.url, host: check.host }
}

/** The name to save: what was typed, else the feed's own name, else its host. */
export function resolveName(input: { typed: string; feedName: string | null; host: string }): string {
  const typed = input.typed.trim()
  if (typed !== '') return typed.slice(0, MAX_NAME_CHARS).trim()
  const feed = (input.feedName ?? '').trim()
  if (feed !== '') return feed.slice(0, MAX_NAME_CHARS).trim()
  return input.host.trim() === '' ? 'Calendar' : input.host.trim().slice(0, MAX_NAME_CHARS)
}

/** The first palette colour no subscription uses; when all are used, the palette cycles. */
export function nextFreeColor(used: readonly string[]): string {
  const palette = EVENT_COLOR_OPTIONS.map((o) => o.value)
  const taken = new Set(used.map((c) => c.toUpperCase()))
  return palette.find((c) => !taken.has(c.toUpperCase())) ?? palette[used.length % palette.length]
}

/** "Family" for none (or only removed members), else the names of the active members. */
export function memberSummary(memberIds: readonly string[], members: readonly { id: string; name: string }[]): string {
  const names = memberIds.map((id) => members.find((m) => m.id === id)?.name).filter((n): n is string => !!n)
  return names.length === 0 ? 'Family' : joinNames(names)
}

export type DeleteFlowState = 'idle' | 'confirming'

/** The delete confirmation: ask, then confirm or keep. Removing needs both steps. */
export function deleteFlowReducer(state: DeleteFlowState, action: 'ask' | 'keep' | 'confirm'): { state: DeleteFlowState; remove: boolean } {
  if (action === 'ask') return { state: 'confirming', remove: false }
  if (action === 'keep') return { state: 'idle', remove: false }
  return { state: 'idle', remove: state === 'confirming' }
}

/** What VoiceOver reads for a row. Never the address. */
export function rowAccessibilityLabel(row: { name: string; host: string; enabled: boolean; stateText: string; members: string }): string {
  return [row.name, row.host, row.enabled ? 'shown on the calendar' : 'hidden from the calendar', row.members, row.stateText].filter((p) => p !== '').join(', ')
}
