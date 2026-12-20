import * as SQLite from 'expo-sqlite'
import { CONNECTION_PRAGMAS, createDriver, type Driver, type SqlParams } from './driver'

/** The on-device database file. */
export const DB_NAME = 'openslate.db'

/** The pre-OpenSlate offline cache of the removed cloud design. Superseded by DB_NAME. */
export const LEGACY_DB_NAME = 'skylite.db'

function bind(params: SqlParams): SQLite.SQLiteBindValue[] {
  return params as SQLite.SQLiteBindValue[]
}

/**
 * Open `openslate.db`, apply the connection pragmas and wrap it in a Driver.
 *
 * `useNewConnection: true` keeps this native connection out of expo-sqlite's
 * shared cache, so no other `openDatabaseAsync` caller can be handed the same
 * connection and run SQL around the Driver's queue (in the middle of one of
 * its transactions). Only this file may open the app database; a static test
 * enforces that.
 */
export async function openExpoDriver(name: string = DB_NAME): Promise<Driver> {
  const db = await SQLite.openDatabaseAsync(name, { useNewConnection: true })
  await db.execAsync(CONNECTION_PRAGMAS.join(';\n') + ';')

  return createDriver({
    run: async (sql, params) => {
      const res = await db.runAsync(sql, bind(params))
      return { changes: res.changes }
    },
    all: (sql, params) => db.getAllAsync(sql, bind(params)),
    get: (sql, params) => db.getFirstAsync(sql, bind(params)),
    exec: (sql) => db.execAsync(sql),
    isInTransaction: () => db.isInTransactionAsync(),
    // One native prepare for the whole batch instead of one per row.
    batch: async (sql, rows) => {
      const stmt = await db.prepareAsync(sql)
      try {
        let changes = 0
        for (const params of rows) changes += (await stmt.executeAsync(bind(params))).changes
        return { changes }
      } finally {
        await stmt.finalizeAsync()
      }
    },
  })
}

/**
 * Delete the stale `skylite.db` file.
 *
 * Deliberately not called anywhere: the module that wrote
 * `skylite.db` (its offline cache and queue of unsent cloud writes) is gone,
 * and nothing reads the file, but it may still sit on a device that ran an
 * older build. Deleting it would be a separate, deliberate cleanup.
 *
 * Resolves `true` when the file is gone (deleted now, or never existed) and
 * `false` when it could not be deleted.
 */
export async function deleteLegacyDatabase(): Promise<boolean> {
  try {
    await SQLite.deleteDatabaseAsync(LEGACY_DB_NAME)
    return true
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err)
    return /not found/i.test(message)
  }
}
