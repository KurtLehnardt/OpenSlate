/**
 * The one database seam every repository talks to.
 *
 * The app runs on expo-sqlite (`expo-driver.ts`); unit tests run on Node's
 * built-in `node:sqlite` (`testing/node-driver.ts`). Both are built from the
 * same `createDriver()` below, so the transaction and serialisation logic the
 * tests exercise is the logic the device runs.
 *
 * Parameters are positional (`?`) only. Booleans are bound as 0/1.
 *
 * Every JSI hop on the target iPad is expensive: aggregate in SQL and fetch
 * the result in one `all`/`get`, rather than looping over rows in JS.
 */

export type SqlValue = string | number | boolean | null | Uint8Array
export type SqlParams = readonly SqlValue[]

export interface Driver {
  run(sql: string, params?: SqlParams): Promise<{ changes: number }>
  all<T>(sql: string, params?: SqlParams): Promise<T[]>
  get<T>(sql: string, params?: SqlParams): Promise<T | null>
  exec(sql: string): Promise<void>
  /**
   * Run `fn` atomically. Use the `d` passed to `fn` for every statement inside
   * it -- calling the outer driver from inside `fn` waits for the transaction
   * to finish and therefore deadlocks. A nested `d.tx()` becomes a SAVEPOINT.
   */
  tx<T>(fn: (d: Driver) => Promise<T>): Promise<T>
}

/** The four primitives a concrete SQLite binding has to supply. */
export interface Connection {
  run(sql: string, params: SqlParams): Promise<{ changes: number }>
  all<T>(sql: string, params: SqlParams): Promise<T[]>
  get<T>(sql: string, params: SqlParams): Promise<T | null>
  exec(sql: string): Promise<void>
}

/**
 * Wrap a single connection in a `Driver`.
 *
 * Every top-level call goes through one promise queue, so a transaction owns
 * the connection from BEGIN to COMMIT and no unrelated statement can land in
 * the middle of it. That is why transactions run on the main connection with
 * `BEGIN IMMEDIATE` instead of expo-sqlite's `withExclusiveTransactionAsync`:
 * the latter opens a fresh native connection per call and issues BEGIN before
 * handing it over, so `PRAGMA foreign_keys=ON` can never take effect there and
 * every ON DELETE CASCADE / SET NULL would be silently skipped.
 */
export function createDriver(conn: Connection): Driver {
  let queue: Promise<unknown> = Promise.resolve()

  function serialize<T>(op: () => Promise<T>): Promise<T> {
    const result = queue.then(op)
    // Keep the chain alive after a failure; the caller still sees the error.
    queue = result.then(
      () => undefined,
      () => undefined
    )
    return result
  }

  // A driver bound to an open transaction: statements go straight to the
  // connection (the queue is already held), nested tx() uses savepoints.
  function inner(depth: number): Driver {
    return {
      run: (sql, params = []) => conn.run(sql, params),
      all: (sql, params = []) => conn.all(sql, params),
      get: (sql, params = []) => conn.get(sql, params),
      exec: (sql) => conn.exec(sql),
      tx: async (fn) => {
        const name = `sp_${depth}`
        await conn.exec(`SAVEPOINT ${name}`)
        try {
          const value = await fn(inner(depth + 1))
          await conn.exec(`RELEASE ${name}`)
          return value
        } catch (err) {
          await conn.exec(`ROLLBACK TO ${name}`)
          await conn.exec(`RELEASE ${name}`)
          throw err
        }
      },
    }
  }

  return {
    run: (sql, params = []) => serialize(() => conn.run(sql, params)),
    all: (sql, params = []) => serialize(() => conn.all(sql, params)),
    get: (sql, params = []) => serialize(() => conn.get(sql, params)),
    exec: (sql) => serialize(() => conn.exec(sql)),
    tx: (fn) =>
      serialize(async () => {
        await conn.exec('BEGIN IMMEDIATE')
        try {
          const value = await fn(inner(1))
          await conn.exec('COMMIT')
          return value
        } catch (err) {
          try {
            await conn.exec('ROLLBACK')
          } catch {
            // SQLite may already have rolled back (e.g. SQLITE_FULL); the
            // original error is the one worth surfacing.
          }
          throw err
        }
      }),
  }
}

/** Pragmas applied to every connection on open. */
export const CONNECTION_PRAGMAS = [
  'PRAGMA journal_mode = WAL',
  'PRAGMA foreign_keys = ON',
  'PRAGMA synchronous = NORMAL',
] as const
