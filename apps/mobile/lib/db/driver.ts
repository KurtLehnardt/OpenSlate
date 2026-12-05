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
 * the result in one `all`/`get`, rather than looping over rows in JS. For many
 * writes of the same shape use `batch`, which prepares the statement once.
 *
 * Application code should not hold a Driver at all: it gets a `Repos` object
 * from `createRepos()` / `getRepos()` and uses `repos.tx(r => ...)`, which
 * hands the callback repositories that are already bound to the transaction.
 */

export type SqlValue = string | number | boolean | null | Uint8Array
export type SqlParams = readonly SqlValue[]

export interface Driver {
  run(sql: string, params?: SqlParams): Promise<{ changes: number }>
  all<T>(sql: string, params?: SqlParams): Promise<T[]>
  get<T>(sql: string, params?: SqlParams): Promise<T | null>
  exec(sql: string): Promise<void>
  /**
   * Run one statement once per parameter set, using a single prepared
   * statement where the binding supports it. Atomic: on the top-level driver
   * it runs in its own transaction; on a transaction driver it is part of
   * that transaction. Resolves the summed `changes`.
   */
  batch(sql: string, rows: readonly SqlParams[]): Promise<{ changes: number }>
  /**
   * Run `fn` atomically. Use the `d` passed to `fn` for every statement inside
   * it. Calling the outer driver from inside `fn` waits for the transaction
   * to finish and therefore deadlocks; in a dev build the watchdog reports
   * that after two seconds. A nested `d.tx()` becomes a SAVEPOINT.
   *
   * The transaction driver serialises its own statements and nested
   * transactions, so sibling `d.tx()` calls started concurrently (for example
   * under `Promise.all`) run one after the other, each in its own savepoint.
   * Statements still in flight when `fn` settles are awaited before COMMIT or
   * ROLLBACK, and the transaction driver rejects every call after that.
   */
  tx<T>(fn: (d: Driver) => Promise<T>): Promise<T>
}

/** The primitives a concrete SQLite binding has to supply. */
export interface Connection {
  run(sql: string, params: SqlParams): Promise<{ changes: number }>
  all<T>(sql: string, params: SqlParams): Promise<T[]>
  get<T>(sql: string, params: SqlParams): Promise<T | null>
  exec(sql: string): Promise<void>
  /**
   * Optional fast path for `Driver.batch`: run `sql` once per parameter set
   * through one prepared statement. Only ever called inside an open
   * transaction. Without it, `createDriver` loops over `run`.
   */
  batch?(sql: string, rows: readonly SqlParams[]): Promise<{ changes: number }>
}

export interface DriverOptions {
  /**
   * Deadlock watchdog threshold in milliseconds. When a call has waited this
   * long for a busy queue while no SQL is executing, `onStall` is called.
   * Defaults to 2000 in a dev build (`__DEV__`) and off otherwise.
   */
  watchdogMs?: number | false
  /** Where watchdog reports go. Defaults to `console.error`. */
  onStall?: (message: string) => void
}

export const TX_CLOSED_MESSAGE = 'transaction driver used after commit/rollback'

export const STALL_MESSAGE =
  'openslate.db: a database call has been waiting for more than 2s behind a transaction that is not ' +
  'running any SQL. Likely cause: code inside tx(fn) / repos.tx(fn) called the outer driver or repos ' +
  '(for example via getDb() or getRepos()) instead of the transaction-scoped one passed to fn, which ' +
  'deadlocks. Also check for slow non-database awaits (network, timers) inside a transaction.'

const DEFAULT_WATCHDOG_MS = 2000

function isDevBuild(): boolean {
  return typeof __DEV__ !== 'undefined' && __DEV__ === true
}

const noop = () => undefined

interface Queue {
  push<T>(op: () => Promise<T>): Promise<T>
  /** Resolves once every queued op (including ones queued while draining) has settled. */
  drain(): Promise<void>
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
 *
 * Each open transaction (and each savepoint) gets its own queue in turn, which
 * covers its statements, batches and nested transactions alike.
 */
export function createDriver(conn: Connection, opts: DriverOptions = {}): Driver {
  const watchdogMs = opts.watchdogMs ?? (isDevBuild() ? DEFAULT_WATCHDOG_MS : false)
  const onStall = opts.onStall ?? ((message: string) => console.error(message))

  // Watchdog bookkeeping: is any SQL executing right now, and since when idle.
  let inFlight = 0
  let lastActivity = Date.now()
  let savepointSeq = 0

  async function track<T>(op: () => Promise<T>): Promise<T> {
    inFlight++
    try {
      return await op()
    } finally {
      inFlight--
      lastActivity = Date.now()
    }
  }

  async function loopBatch(sql: string, rows: readonly SqlParams[]): Promise<{ changes: number }> {
    let changes = 0
    for (const params of rows) changes += (await conn.run(sql, params)).changes
    return { changes }
  }

  const c = {
    run: (sql: string, params: SqlParams) => track(() => conn.run(sql, params)),
    all: <T>(sql: string, params: SqlParams) => track(() => conn.all<T>(sql, params)),
    get: <T>(sql: string, params: SqlParams) => track(() => conn.get<T>(sql, params)),
    exec: (sql: string) => track(() => conn.exec(sql)),
    batch: (sql: string, rows: readonly SqlParams[]) =>
      track(() => (conn.batch ? conn.batch(sql, rows) : loopBatch(sql, rows))),
  }

  // Arms a timer for a call that has to wait behind a busy queue. Reports once
  // if, at a check, the call has still not started and the connection has
  // been idle for the whole threshold. Returns the disarm function.
  function watch(): () => void {
    if (!watchdogMs) return noop
    const ms = watchdogMs
    let timer: ReturnType<typeof setTimeout> | undefined
    const check = () => {
      if (inFlight === 0 && Date.now() - lastActivity >= ms) {
        timer = undefined
        onStall(STALL_MESSAGE)
        return
      }
      timer = setTimeout(check, ms)
    }
    timer = setTimeout(check, ms)
    return () => {
      if (timer !== undefined) clearTimeout(timer)
    }
  }

  function createQueue(): Queue {
    let tail: Promise<void> = Promise.resolve()
    let pending = 0
    return {
      push<T>(op: () => Promise<T>): Promise<T> {
        const disarm = pending > 0 ? watch() : noop
        pending++
        const result = tail.then(() => {
          disarm()
          return op()
        })
        // Keep the chain alive after a failure; the caller still sees the error.
        const settle = () => {
          pending--
        }
        tail = result.then(settle, settle)
        return result
      },
      async drain() {
        let seen: Promise<void>
        do {
          seen = tail
          await seen
        } while (seen !== tail)
      },
    }
  }

  // A driver bound to an open transaction or savepoint. `end()` waits for its
  // in-flight work and then closes it for good.
  function scope(): { driver: Driver; end(): Promise<void> } {
    const queue = createQueue()
    let closed = false
    const enqueue = <T>(op: () => Promise<T>): Promise<T> =>
      closed ? Promise.reject(new Error(TX_CLOSED_MESSAGE)) : queue.push(op)

    const driver: Driver = {
      run: (sql, params = []) => enqueue(() => c.run(sql, params)),
      all: <T>(sql: string, params: SqlParams = []) => enqueue(() => c.all<T>(sql, params)),
      get: <T>(sql: string, params: SqlParams = []) => enqueue(() => c.get<T>(sql, params)),
      exec: (sql) => enqueue(() => c.exec(sql)),
      batch: (sql, rows) => enqueue(() => c.batch(sql, rows)),
      tx: (fn) => enqueue(() => savepoint(fn)),
    }
    return {
      driver,
      end: async () => {
        await queue.drain()
        closed = true
      },
    }
  }

  async function savepoint<T>(fn: (d: Driver) => Promise<T>): Promise<T> {
    // Unique per connection, so no two savepoints ever share a name.
    const name = `sp_${++savepointSeq}`
    await c.exec(`SAVEPOINT ${name}`)
    const inner = scope()
    try {
      const value = await fn(inner.driver)
      await inner.end()
      await c.exec(`RELEASE ${name}`)
      return value
    } catch (err) {
      await inner.end()
      try {
        await c.exec(`ROLLBACK TO ${name}`)
        await c.exec(`RELEASE ${name}`)
      } catch {
        // SQLite may already have rolled the whole transaction back (e.g.
        // SQLITE_FULL), taking the savepoint with it; the original error is
        // the one worth surfacing.
      }
      throw err
    }
  }

  async function transaction<T>(fn: (d: Driver) => Promise<T>): Promise<T> {
    await c.exec('BEGIN IMMEDIATE')
    const inner = scope()
    try {
      const value = await fn(inner.driver)
      await inner.end()
      await c.exec('COMMIT')
      return value
    } catch (err) {
      await inner.end()
      try {
        await c.exec('ROLLBACK')
      } catch {
        // SQLite may already have rolled back (e.g. SQLITE_FULL); the
        // original error is the one worth surfacing.
      }
      throw err
    }
  }

  const top = createQueue()

  return {
    run: (sql, params = []) => top.push(() => c.run(sql, params)),
    all: <T>(sql: string, params: SqlParams = []) => top.push(() => c.all<T>(sql, params)),
    get: <T>(sql: string, params: SqlParams = []) => top.push(() => c.get<T>(sql, params)),
    exec: (sql) => top.push(() => c.exec(sql)),
    batch: (sql, rows) =>
      rows.length === 0
        ? Promise.resolve({ changes: 0 })
        : top.push(() => transaction((t) => t.batch(sql, rows))),
    tx: (fn) => top.push(() => transaction(fn)),
  }
}

/** Pragmas applied to every connection on open. */
export const CONNECTION_PRAGMAS = [
  'PRAGMA journal_mode = WAL',
  'PRAGMA foreign_keys = ON',
  'PRAGMA synchronous = NORMAL',
] as const
