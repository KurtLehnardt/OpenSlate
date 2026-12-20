import type { Driver } from '../driver'
import { emit } from '../bus'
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

function toSubscription(raw: Record<string, unknown>): IcsSubscription {
  const { member_ids, ...rest } = decodeRow('ics_subscriptions', raw)
  return { ...rest, memberIds: member_ids.filter((m): m is string => typeof m === 'string') }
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

/** Every id must be an active member of the household; duplicates are dropped. */
async function cleanMembers(d: Driver, householdId: string, ids: readonly string[] | undefined): Promise<string[]> {
  const unique = [...new Set(ids ?? [])]
  if (unique.length === 0) return []
  const rows = await d.all<{ id: string }>(`SELECT id FROM members WHERE household_id = ? AND deleted_at IS NULL`, [householdId])
  const active = new Set(rows.map((r) => r.id))
  if (!unique.every((id) => typeof id === 'string' && active.has(id))) throw new Error('A chosen member is not part of this household.')
  return unique
}

async function getRow(d: Driver, id: string): Promise<IcsSubscription | null> {
  const row = await d.get<Record<string, unknown>>('SELECT * FROM ics_subscriptions WHERE id = ?', [id])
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
        'SELECT * FROM ics_subscriptions WHERE household_id = ? ORDER BY created_at ASC, id ASC',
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
          `INSERT INTO ics_subscriptions (id, household_id, url, name, color, member_ids, etag, last_modified, last_success_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [id, input.household_id, input.url, name, color, JSON.stringify(memberIds), feed?.etag ?? null, feed?.lastModified ?? null, feed?.at ?? null]
        )
        if (feed) {
          await t.run('INSERT INTO ics_feed_cache (subscription_id, body, fetched_at) VALUES (?, ?, ?)', [id, feed.body, feed.at])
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
        const members = await cleanMembers(d, current.household_id, patch.memberIds)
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
      const changed = await d.tx(async (t) => {
        const { changes } = feed
          ? await t.run(
              `UPDATE ics_subscriptions SET etag = ?, last_modified = ?, last_success_at = ?, last_error = NULL WHERE id = ?`,
              [feed.etag, feed.lastModified, at, id]
            )
          : await t.run(`UPDATE ics_subscriptions SET last_success_at = ?, last_error = NULL WHERE id = ?`, [at, id])
        if (changes === 0) return false
        if (feed) {
          await t.run(
            `INSERT INTO ics_feed_cache (subscription_id, body, fetched_at) VALUES (?, ?, ?)
             ON CONFLICT (subscription_id) DO UPDATE SET body = excluded.body, fetched_at = excluded.fetched_at`,
            [id, feed.body, at]
          )
        }
        return true
      })
      if (changed) emit('ics_subscriptions')
    },

    async saveError(id, message) {
      const { changes } = await d.run('UPDATE ics_subscriptions SET last_error = ? WHERE id = ?', [String(message).slice(0, MAX_ICS_ERROR_CHARS), id])
      if (changes > 0) emit('ics_subscriptions')
    },

    async loadCache(id) {
      return (await d.get<IcsFeedCache>('SELECT body, fetched_at FROM ics_feed_cache WHERE subscription_id = ?', [id])) ?? null
    },

    async listWithCache(householdId) {
      const rows = await d.all<Record<string, unknown>>(
        `SELECT s.*, c.body AS cache_body, c.fetched_at AS cache_fetched_at
           FROM ics_subscriptions s LEFT JOIN ics_feed_cache c ON c.subscription_id = s.id
          WHERE s.household_id = ? ORDER BY s.created_at ASC, s.id ASC`,
        [householdId]
      )
      return rows.map((r) => ({
        sub: toSubscription(r),
        cache: typeof r.cache_body === 'string' ? { body: r.cache_body, fetched_at: String(r.cache_fetched_at) } : null,
      }))
    },
  }
}
