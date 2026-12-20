import type { Driver } from '../driver'
import { ICS_STATUS_TABLE, emit } from '../bus'
import { decodeRow } from '../rows'
import { generateId } from '../../utils'
import { feedUrlKey, isStorableFeedUrl } from '../../external-calendar/ics/url'
import type { IcsFeedCache, IcsSubscription, IcsSubscriptionsRepo } from './types'

/** At most this many subscriptions per household. */
export const MAX_ICS_SUBSCRIPTIONS = 20
export const MAX_ICS_NAME_CHARS = 100
/** The longest reason kept after a failed update. */
export const MAX_ICS_ERROR_CHARS = 300

const PATCHABLE = new Set(['name', 'color', 'memberIds', 'enabled'])

/** Every subscription column plus this device's fetch state, joined from ics_feed_cache (never its body). */
const SELECT_SUBSCRIPTION = `SELECT s.*, c.etag AS etag, c.last_modified AS last_modified, c.last_success_at AS last_success_at,
       c.last_error AS last_error, c.fetched_at AS fetched_at
  FROM ics_subscriptions s LEFT JOIN ics_feed_cache c ON c.subscription_id = s.id`

const text = (v: unknown): string | null => (typeof v === 'string' ? v : null)

function toSubscription(raw: Record<string, unknown>): IcsSubscription {
  const { member_ids, ...rest } = decodeRow('ics_subscriptions', raw)
  return {
    ...rest,
    memberIds: member_ids.filter((m): m is string => typeof m === 'string'),
    etag: text(raw.etag),
    last_modified: text(raw.last_modified),
    last_success_at: text(raw.last_success_at),
    last_error: text(raw.last_error),
    fetched_at: text(raw.fetched_at),
  }
}

function cleanName(value: unknown): string {
  const name = typeof value === 'string' ? value.trim() : ''
  if (name === '') throw new Error('A calendar needs a name.')
  if (name.length > MAX_ICS_NAME_CHARS) throw new Error(`A calendar name can have at most ${MAX_ICS_NAME_CHARS} characters.`)
  return name
}

function cleanColor(value: unknown): string {
  if (typeof value !== 'string' || !/^#[0-9a-f]{6}$/i.test(value.trim())) throw new Error('Choose a colour from the list.')
  return value.trim()
}

/**
 * Duplicates are dropped. With `dropInactive` an id that is not an active member
 * of the household is dropped too (an update: a member who was removed, or who is
 * missing after a restore, must not make the subscription uneditable); otherwise
 * such an id is refused (a new subscription).
 */
async function cleanMembers(d: Driver, householdId: string, ids: readonly string[] | undefined, dropInactive = false): Promise<string[]> {
  const unique = [...new Set(ids ?? [])]
  if (unique.length === 0) return []
  const rows = await d.all<{ id: string }>(`SELECT id FROM members WHERE household_id = ? AND deleted_at IS NULL`, [householdId])
  const active = new Set(rows.map((r) => r.id))
  if (dropInactive) return unique.filter((id) => typeof id === 'string' && active.has(id))
  if (!unique.every((id) => typeof id === 'string' && active.has(id))) throw new Error('A chosen member is not part of this household.')
  return unique
}

async function getRow(d: Driver, id: string): Promise<IcsSubscription | null> {
  const row = await d.get<Record<string, unknown>>(`${SELECT_SUBSCRIPTION} WHERE s.id = ?`, [id])
  return row ? toSubscription(row) : null
}

/**
 * Calendar subscriptions over `d`. The stored address is never put into an
 * error message.
 */
export function createIcsSubscriptionsRepo(d: Driver): IcsSubscriptionsRepo {
  return {
    async list(householdId) {
      const rows = await d.all<Record<string, unknown>>(
        `${SELECT_SUBSCRIPTION} WHERE s.household_id = ? ORDER BY s.created_at ASC, s.id ASC`,
        [householdId]
      )
      return rows.map(toSubscription)
    },

    get: (id) => getRow(d, id),

    async create(input, feed) {
      if (!isStorableFeedUrl(input.url)) throw new Error('A calendar address must start with https://.')
      const name = cleanName(input.name)
      const color = cleanColor(input.color)
      const id = input.id ?? generateId()
      const created = await d.tx(async (t) => {
        const household = await t.get('SELECT 1 FROM households WHERE id = ?', [input.household_id])
        if (!household) throw new Error('Household not found.')
        const memberIds = await cleanMembers(t, input.household_id, input.memberIds)
        const existing = await t.all<{ url: string }>('SELECT url FROM ics_subscriptions WHERE household_id = ?', [input.household_id])
        if (existing.length >= MAX_ICS_SUBSCRIPTIONS) throw new Error(`You can follow at most ${MAX_ICS_SUBSCRIPTIONS} calendars.`)
        const key = feedUrlKey(input.url)
        if (existing.some((e) => feedUrlKey(e.url) === key)) throw new Error('You already follow this calendar.')
        await t.run(
          `INSERT INTO ics_subscriptions (id, household_id, url, name, color, member_ids) VALUES (?, ?, ?, ?, ?, ?)`,
          [id, input.household_id, input.url, name, color, JSON.stringify(memberIds)]
        )
        if (feed) {
          await t.run(
            `INSERT INTO ics_feed_cache (subscription_id, body, fetched_at, etag, last_modified, last_success_at) VALUES (?, ?, ?, ?, ?, ?)`,
            [id, feed.body, feed.at, feed.etag, feed.lastModified, feed.at]
          )
        }
        return (await getRow(t, id))!
      })
      emit('ics_subscriptions')
      return created
    },

    async update(id, patch) {
      for (const key of Object.keys(patch)) {
        if (!PATCHABLE.has(key)) throw new Error(`The ${key} of a calendar subscription cannot be changed.`)
      }
      const current = await getRow(d, id)
      if (!current) return null
      const sets: string[] = []
      const values: (string | number)[] = []
      if (patch.name !== undefined) {
        sets.push('name = ?')
        values.push(cleanName(patch.name))
      }
      if (patch.color !== undefined) {
        sets.push('color = ?')
        values.push(cleanColor(patch.color))
      }
      if (patch.memberIds !== undefined) {
        const members = await cleanMembers(d, current.household_id, patch.memberIds, true)
        sets.push('member_ids = ?')
        values.push(JSON.stringify(members))
      }
      if (patch.enabled !== undefined) {
        sets.push('enabled = ?')
        values.push(patch.enabled ? 1 : 0)
      }
      if (sets.length > 0) {
        await d.run(`UPDATE ics_subscriptions SET ${sets.join(', ')} WHERE id = ?`, [...values, id])
        emit('ics_subscriptions')
      }
      return getRow(d, id)
    },

    async remove(id) {
      // The copy goes with the row (ON DELETE CASCADE).
      const { changes } = await d.run('DELETE FROM ics_subscriptions WHERE id = ?', [id])
      if (changes > 0) emit('ics_subscriptions')
      return changes > 0
    },

    async saveSuccess(id, { feed, at }) {
      // Only the device-only ics_feed_cache is written: no change_log row, no updated_at bump.
      const changed = await d.tx(async (t) => {
        if (!(await t.get('SELECT 1 FROM ics_subscriptions WHERE id = ?', [id]))) return false
        if (feed) {
          await t.run(
            `INSERT INTO ics_feed_cache (subscription_id, body, fetched_at, etag, last_modified, last_success_at, last_error)
             VALUES (?, ?, ?, ?, ?, ?, NULL)
             ON CONFLICT (subscription_id) DO UPDATE SET body = excluded.body, fetched_at = excluded.fetched_at, etag = excluded.etag,
               last_modified = excluded.last_modified, last_success_at = excluded.last_success_at, last_error = NULL`,
            [id, feed.body, at, feed.etag, feed.lastModified, at]
          )
        } else {
          await t.run(
            `INSERT INTO ics_feed_cache (subscription_id, last_success_at) VALUES (?, ?)
             ON CONFLICT (subscription_id) DO UPDATE SET last_success_at = excluded.last_success_at, last_error = NULL`,
            [id, at]
          )
        }
        return true
      })
      // A new copy can change the events, so everything reloads; a 304 only moves the update time (status only).
      if (changed) emit(feed ? 'ics_subscriptions' : ICS_STATUS_TABLE)
    },

    async saveError(id, message) {
      const changed = await d.tx(async (t) => {
        if (!(await t.get('SELECT 1 FROM ics_subscriptions WHERE id = ?', [id]))) return false
        await t.run(
          `INSERT INTO ics_feed_cache (subscription_id, last_error) VALUES (?, ?)
           ON CONFLICT (subscription_id) DO UPDATE SET last_error = excluded.last_error`,
          [id, String(message).slice(0, MAX_ICS_ERROR_CHARS)]
        )
        return true
      })
      // An error (including "too complex") changes only the status line, not the events.
      if (changed) emit(ICS_STATUS_TABLE)
    },

    async loadCache(id) {
      return (await d.get<IcsFeedCache>('SELECT body, fetched_at FROM ics_feed_cache WHERE subscription_id = ? AND body IS NOT NULL', [id])) ?? null
    },
  }
}
