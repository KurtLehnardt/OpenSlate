import { DatabaseSync } from 'node:sqlite'
import {
  CONNECTION_PRAGMAS,
  createDriver,
  type Connection,
  type Driver,
  type DriverOptions,
  type SqlParams,
} from '../driver'

const bind = (params: SqlParams) => params.map((p) => (typeof p === 'boolean' ? (p ? 1 : 0) : p))

/**
 * A `Connection` over Node's built-in `node:sqlite`, with the same pragmas as
 * the device. Exposed separately so tests can wrap it (delays, injected
 * failures) before handing it to `createDriver`.
 */
export function openNodeConnection(location = ':memory:'): Connection & { close(): void } {
  const db = new DatabaseSync(location)
  db.exec(CONNECTION_PRAGMAS.join(';\n') + ';')

  return {
    run: async (sql, params) => {
      const res = db.prepare(sql).run(...bind(params))
      return { changes: Number(res.changes) }
    },
    // Spread: node:sqlite returns null-prototype objects.
    all: async <T>(sql: string, params: SqlParams) =>
      db
        .prepare(sql)
        .all(...bind(params))
        .map((r) => ({ ...r }) as T),
    get: async <T>(sql: string, params: SqlParams) => {
      const row = db.prepare(sql).get(...bind(params))
      return row ? ({ ...row } as T) : null
    },
    exec: async (sql) => db.exec(sql),
    // One prepared statement for the whole batch, like the expo driver.
    batch: async (sql, rows) => {
      const stmt = db.prepare(sql)
      let changes = 0
      for (const params of rows) changes += Number(stmt.run(...bind(params)).changes)
      return { changes }
    },
    // Older Node without db.isTransaction: fall back to createDriver's probe.
    isInTransaction: typeof db.isTransaction === 'boolean' ? async () => db.isTransaction === true : undefined,
    close: () => db.close(),
  }
}

/**
 * A Driver over Node's built-in `node:sqlite` for unit tests.
 *
 * Same pragmas and the same createDriver() as the device, so transactions,
 * savepoints, triggers and FK actions behave identically. In-memory databases
 * report journal_mode=memory rather than wal; nothing depends on that.
 */
export function openNodeDriver(location = ':memory:', opts?: DriverOptions): Driver & { close(): void } {
  const conn = openNodeConnection(location)
  return { ...createDriver(conn, opts), close: () => conn.close() }
}
