/** Wording for when a subscription was last updated (settings screen). Pure. */

import { TOO_COMPLEX_MESSAGE } from './provider'

const MIN = 60_000
const HOUR = 60 * MIN
const DAY = 24 * HOUR

const plural = (n: number, unit: string) => `${n} ${unit}${n === 1 ? '' : 's'}`

/** "Updated 5 minutes ago", "Updated just now", or "Not updated yet" when there is no valid time. */
export function describeUpdated(iso: string | null, now: Date): string {
  if (!iso) return 'Not updated yet'
  const at = Date.parse(iso)
  if (!Number.isFinite(at)) return 'Not updated yet'
  const age = now.getTime() - at
  if (age < 45_000) return 'Updated just now'
  if (age < HOUR) return `Updated ${plural(Math.max(1, Math.floor(age / MIN)), 'minute')} ago`
  if (age < DAY) return `Updated ${plural(Math.floor(age / HOUR), 'hour')} ago`
  return `Updated ${plural(Math.floor(age / DAY), 'day')} ago`
}

export interface UpdateState {
  kind: 'ok' | 'error' | 'never'
  /** The line to show. */
  text: string
  /** A second line (when it last worked), or null. */
  detail: string | null
}

/** The state line of a subscription: the error first, then when it last worked. */
export function describeUpdateState(sub: { last_success_at: string | null; last_error: string | null }, now: Date): UpdateState {
  const updated = describeUpdated(sub.last_success_at, now)
  const never = updated === 'Not updated yet'
  if (sub.last_error === TOO_COMPLEX_MESSAGE) return { kind: 'error', text: `This calendar is too complex: ${TOO_COMPLEX_MESSAGE.replace('this calendar is too complex to show in full, so ', '')}`, detail: never ? null : updated }
  if (sub.last_error) return { kind: 'error', text: `Couldn't update: ${sub.last_error}`, detail: never ? null : updated }
  return never ? { kind: 'never', text: updated, detail: null } : { kind: 'ok', text: updated, detail: null }
}
