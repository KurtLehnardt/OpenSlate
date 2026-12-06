import { emit } from '../bus'
import type { Driver, SqlValue } from '../driver'
import { decodeRow, encodeRow, type NotificationPrefsRecord } from '../rows'
import type { NotificationPrefsRepo } from './types'

const ID = 'device'
const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/

/**
 * What a device that never saved anything gets. Mirrors the column defaults
 * of the notification_prefs table (migrations.ts); a unit test keeps the two
 * in step. Timestamps are the epoch because nothing was ever written.
 */
export const DEFAULT_NOTIFICATION_PREFS: NotificationPrefsRecord = {
  id: ID,
  event_reminders: true,
  event_reminder_minutes: 15,
  task_digest: true,
  task_digest_time: '08:00',
  quiet_hours_start: null,
  quiet_hours_end: null,
  created_at: '1970-01-01T00:00:00.000Z',
  updated_at: '1970-01-01T00:00:00.000Z',
}

const SQL_ROW = `SELECT * FROM notification_prefs WHERE id = '${ID}'`

function validate(patch: Record<string, unknown>): void {
  const minutes = patch.event_reminder_minutes
  if (minutes !== undefined && (!Number.isInteger(minutes) || (minutes as number) < 0)) {
    throw new Error(`notificationPrefs.update: event_reminder_minutes must be a non-negative integer; got ${String(minutes)}`)
  }
  for (const field of ['task_digest_time', 'quiet_hours_start', 'quiet_hours_end'] as const) {
    const v = patch[field]
    if (v === undefined) continue
    if (v === null && field !== 'task_digest_time') continue
    if (typeof v !== 'string' || !TIME_RE.test(v)) {
      throw new Error(`notificationPrefs.update: ${field} must be 'HH:mm'; got ${JSON.stringify(v)}`)
    }
  }
}

/**
 * The device's notification prefs: one row, id 'device', never synced. `get`
 * returns defaults until the first `update`; `update` is an upsert
 * (INSERT ... ON CONFLICT DO UPDATE), so the table never holds a second row.
 */
export function createNotificationPrefsRepo(d: Driver): NotificationPrefsRepo {
  return {
    async get() {
      const raw = await d.get<Record<string, unknown>>(SQL_ROW)
      return raw ? decodeRow('notification_prefs', raw) : { ...DEFAULT_NOTIFICATION_PREFS }
    },

    async update(patch) {
      validate(patch as Record<string, unknown>)
      const fields = encodeRow('notification_prefs', patch)
      // Identity and timestamps are never the caller's to set.
      delete fields.id
      delete fields.created_at
      delete fields.updated_at
      const cols = Object.keys(fields)
      const row = await d.tx(async (t) => {
        const insertCols = ['id', ...cols]
        const values: SqlValue[] = [ID, ...cols.map((c) => fields[c])]
        const action =
          cols.length > 0 ? `DO UPDATE SET ${cols.map((c) => `${c} = excluded.${c}`).join(', ')}` : 'DO NOTHING'
        await t.run(
          `INSERT INTO notification_prefs (${insertCols.join(', ')}) VALUES (${insertCols.map(() => '?').join(', ')}) ` +
            `ON CONFLICT (id) ${action}`,
          values
        )
        return t.get<Record<string, unknown>>(SQL_ROW)
      })
      emit('notification_prefs')
      return decodeRow('notification_prefs', row!)
    },
  }
}
