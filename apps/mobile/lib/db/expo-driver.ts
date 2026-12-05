import * as SQLite from 'expo-sqlite'
import { CONNECTION_PRAGMAS, createDriver, type Driver, type SqlParams } from './driver'

/** The on-device database file. */
export const DB_NAME = 'openslate.db'

/** The pre-OpenSlate offline cache (lib/sqlite.ts). Superseded by DB_NAME. */
export const LEGACY_DB_NAME = 'skylite.db'

function bind(params: SqlParams): SQLite.SQLiteBindValue[] {
  return params as SQLite.SQLiteBindValue[]
}

/** Open `openslate.db`, apply the connection pragmas and wrap it in a Driver. */
export async function openExpoDriver(name: string = DB_NAME): Promise<Driver> {
  const db = await SQLite.openDatabaseAsync(name)
  await db.execAsync(CONNECTION_PRAGMAS.join(';\n') + ';')

  return createDriver({
    run: async (sql, params) => {
      const res = await db.runAsync(sql, bind(params))
      return { changes: res.changes }
    },
    all: (sql, params) => db.getAllAsync(sql, bind(params)),
    get: (sql, params) => db.getFirstAsync(sql, bind(params)),
    exec: (sql) => db.execAsync(sql),
  })
}

/**
 * Delete the stale `skylite.db` file.
 *
 * Resolves `true` when the file is gone (deleted now, or never existed) and
 * `false` when it could not be deleted -- typically because lib/sqlite.ts
 * still holds it open in this process. The caller retries on a later launch.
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
