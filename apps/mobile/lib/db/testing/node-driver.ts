import { DatabaseSync } from 'node:sqlite'
import { CONNECTION_PRAGMAS, createDriver, type Driver, type SqlParams } from '../driver'

/**
 * A Driver over Node's built-in `node:sqlite` for unit tests.
 *
 * Same pragmas and the same createDriver() as the device, so transactions,
 * savepoints, triggers and FK actions behave identically. In-memory databases
 * report journal_mode=memory rather than wal; nothing depends on that.
 */
export function openNodeDriver(location = ':memory:'): Driver & { close(): void } {
  const db = new DatabaseSync(location)
  db.exec(CONNECTION_PRAGMAS.join(';\n') + ';')

  const bind = (params: SqlParams) =>
    params.map((p) => (typeof p === 'boolean' ? (p ? 1 : 0) : p))

  const driver = createDriver({
    run: async (sql, params) => {
      const res = db.prepare(sql).run(...bind(params))
      return { changes: Number(res.changes) }
    },
    // Spread: node:sqlite returns null-prototype objects.
    all: async <T>(sql: string, params: SqlParams) =>
      db.prepare(sql).all(...bind(params)).map((r) => ({ ...r }) as T),
    get: async <T>(sql: string, params: SqlParams) => {
      const row = db.prepare(sql).get(...bind(params))
      return row ? ({ ...row } as T) : null
    },
    exec: async (sql) => db.exec(sql),
  })

  return { ...driver, close: () => db.close() }
}
