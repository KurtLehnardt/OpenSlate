import type { Driver } from './driver'
import { deleteLegacyDatabase, openExpoDriver } from './expo-driver'
import { runMigrations } from './migrations'

const LEGACY_CLEANUP_KEY = 'legacy_skylite_db_removed'

let pending: Promise<Driver> | null = null

async function open(): Promise<Driver> {
  const d = await openExpoDriver()
  await runMigrations(d)
  await removeLegacyDatabaseOnce(d)
  return d
}

/**
 * Drop the old `skylite.db` once. If it is still open (lib/sqlite.ts has not
 * been retired yet) the flag stays unset and the next launch tries again.
 */
async function removeLegacyDatabaseOnce(d: Driver): Promise<void> {
  const done = await d.get<{ value: string }>('SELECT value FROM kv WHERE key = ?', [LEGACY_CLEANUP_KEY])
  if (done) return
  if (await deleteLegacyDatabase()) {
    await d.run('INSERT OR REPLACE INTO kv (key, value) VALUES (?, ?)', [LEGACY_CLEANUP_KEY, '1'])
  }
}

/**
 * The app-wide database. Opened and migrated on first call; every later call
 * (including concurrent ones during startup) shares the same promise.
 */
export function getDb(): Promise<Driver> {
  if (!pending) {
    pending = open().catch((err) => {
      // Let the next call retry instead of caching a rejected promise forever.
      pending = null
      throw err
    })
  }
  return pending
}

/**
 * Tests only: replace the singleton with `driver` (already migrated, e.g. an
 * in-memory node driver), or clear it with `null`.
 */
export function resetDbForTests(driver: Driver | null = null): void {
  pending = driver ? Promise.resolve(driver) : null
}
