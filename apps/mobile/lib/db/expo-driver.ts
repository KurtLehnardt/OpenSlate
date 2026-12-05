import * as SQLite from 'expo-sqlite'
import { CONNECTION_PRAGMAS, createDriver, type Driver, type SqlParams } from './driver'

/** The on-device database file. */
export const DB_NAME = 'openslate.db'

/** The pre-OpenSlate offline cache (lib/sqlite.ts). Superseded by DB_NAME. */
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
 * Deliberately not called anywhere yet: `skylite.db` still holds
 * lib/sqlite.ts's offline_queue_v2, whose unsent writes would be lost if the
 * file went away before that module is retired. The purge task that retires
 * lib/sqlite.ts calls this, once the queue has been drained or migrated.
 *
 * Resolves `true` when the file is gone (deleted now, or never existed) and
 * `false` when it could not be deleted -- typically because lib/sqlite.ts
 * still holds it open in this process.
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
