/**
 * Persisting which Tasks sections are collapsed, in kv (device-level, never
 * synced, and not in BACKUP_KV_KEYS). Parsing lives in ./tasks-group.
 */
import type { Driver } from './db/driver'
import { KV_KEYS, kvGet, kvSet } from './db/kv'
import { parseCollapsed, serializeCollapsed } from './tasks-group'

export async function loadCollapsedGroups(d: Driver): Promise<Set<string>> {
  return parseCollapsed(await kvGet(d, KV_KEYS.tasksCollapsedGroups))
}

export async function saveCollapsedGroups(d: Driver, collapsed: ReadonlySet<string>): Promise<void> {
  await kvSet(d, KV_KEYS.tasksCollapsedGroups, serializeCollapsed(collapsed))
}
