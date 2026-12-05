import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createDriver, STALL_MESSAGE, TX_ABORTED_MESSAGE, TX_CLOSED_MESSAGE, type Connection, type Driver } from './driver'
import { BATCH_EXPECTED, batchScenario } from './testing/batch-scenario'
import { openNodeConnection, openNodeDriver } from './testing/node-driver'

const macrotask = (ms = 0) => new Promise<void>((r) => setTimeout(r, ms))

let conn: ReturnType<typeof openNodeConnection>

beforeEach(() => {
  conn = openNodeConnection()
})
afterEach(() => {
  vi.useRealTimers()
  conn.close()
})

/** A driver over `conn` with selected primitives replaced, plus an exec log. */
function driverWith(overrides: Partial<Connection> = {}, opts?: Parameters<typeof createDriver>[1]) {
  const execs: string[] = []
  const base: Connection = { ...conn, ...overrides }
  const d = createDriver(
    {
      ...base,
      exec: (sql) => {
        execs.push(sql)
        return base.exec(sql)
      },
    },
    opts
  )
  return { d, execs }
}

const ids = async (d: Driver, table = 't') =>
  (await d.all<{ id: string }>(`SELECT id FROM ${table} ORDER BY id`)).map((r) => r.id)

describe('nested transactions', () => {
  it('keeps a sibling savepoint write when a concurrent sibling fails (Promise.all repro)', async () => {
    const { d } = driverWith()
    await d.exec('CREATE TABLE t (id TEXT PRIMARY KEY)')
    const settled = await d.tx((t) =>
      Promise.allSettled([
        t.tx(async (a) => {
          await a.run(`INSERT INTO t VALUES ('A')`)
          await macrotask()
          throw new Error('A failed')
        }),
        t.tx(async (b) => {
          await b.run(`INSERT INTO t VALUES ('B')`)
          return 'B ok'
        }),
      ])
    )
    expect(settled.map((s) => s.status)).toEqual(['rejected', 'fulfilled'])
    expect(await ids(d)).toEqual(['B'])
  })

  it('runs sibling tx() calls one after the other', async () => {
    const { d } = driverWith()
    const order: string[] = []
    const step = (name: string) => async (s: Driver) => {
      order.push(`${name} start`)
      await s.get('SELECT 1')
      await macrotask()
      order.push(`${name} end`)
    }
    await d.tx((t) => Promise.all([t.tx(step('A')), t.tx(step('B')), t.run('SELECT 1').then(() => order.push('stmt'))]))
    expect(order).toEqual(['A start', 'A end', 'B start', 'B end', 'stmt'])
  })

  it('gives every savepoint a unique name', async () => {
    const { d, execs } = driverWith()
    await d.tx(async (t) => {
      await Promise.all([t.tx(async (a) => a.tx(async () => undefined)), t.tx(async () => undefined)])
    })
    await d.tx((t) => t.tx(async () => undefined))
    const names = execs.filter((s) => s.startsWith('SAVEPOINT ')).map((s) => s.slice('SAVEPOINT '.length))
    expect(names).toHaveLength(4)
    expect(new Set(names).size).toBe(4)
  })

  it('surfaces the original error when ROLLBACK TO itself fails', async () => {
    const { d } = driverWith({
      exec: async (sql) => {
        if (sql.startsWith('ROLLBACK TO')) throw new Error('no such savepoint')
        return conn.exec(sql)
      },
    })
    const err = await d
      .tx(async (t) => {
        await t.tx(async () => {
          throw new Error('original')
        })
      })
      .catch((e: Error) => e)
    expect((err as Error).message).toBe('original')
  })
})

describe('transaction aborted by SQLite (auto-rollback)', () => {
  // RAISE(ROLLBACK) in a trigger rolls back the whole transaction, savepoints
  // included -- the same state SQLITE_FULL or an I/O error leaves behind.
  async function setup(d: Driver) {
    await d.exec(`
      CREATE TABLE t (id TEXT PRIMARY KEY);
      CREATE TRIGGER t_bomb BEFORE INSERT ON t WHEN NEW.id = 'bomb'
      BEGIN SELECT RAISE(ROLLBACK, 'disk on fire'); END;
    `)
  }

  it('rejects every later call on the tx and never writes outside a transaction', async () => {
    const { d } = driverWith()
    await setup(d)
    let inner: unknown
    let after: unknown
    let savepointAfter: unknown
    const outer = await d
      .tx(async (t) => {
        await t.run(`INSERT INTO t VALUES ('before')`)
        inner = await t
          .tx(async (s) => {
            await s.run(`INSERT INTO t VALUES ('bomb')`)
          })
          .catch((e: Error) => e)
        // A caller that catches and carries on must not reach autocommit mode.
        after = await t.run(`INSERT INTO t VALUES ('after')`).catch((e: Error) => e)
        savepointAfter = await t.tx(async () => 1).catch((e: Error) => e)
      })
      .catch((e: Error) => e)

    expect((inner as Error).message).toMatch(/disk on fire/) // original error rethrown
    expect((after as Error).message).toBe(TX_ABORTED_MESSAGE)
    expect((savepointAfter as Error).message).toBe(TX_ABORTED_MESSAGE)
    expect((outer as Error).message).toBe(TX_ABORTED_MESSAGE)
    expect(await ids(d)).toEqual([])
    // The driver is usable again afterwards.
    await d.tx((t) => t.run(`INSERT INTO t VALUES ('next')`))
    expect(await ids(d)).toEqual(['next'])
  })

  it('also rejects statements already queued on the tx when it dies', async () => {
    const { d } = driverWith()
    await setup(d)
    const results = await d
      .tx(async (t) => {
        const sp = t.tx((s) => s.run(`INSERT INTO t VALUES ('bomb')`)).catch((e: Error) => e.message)
        const queued = t.run(`INSERT INTO t VALUES ('queued')`).catch((e: Error) => e.message)
        return Promise.all([sp, queued])
      })
      .catch((e: Error) => e.message)
    expect(results).toBe(TX_ABORTED_MESSAGE)
    expect(await ids(d)).toEqual([])
  })

  it('(a) a caught failed statement on the top-level tx: the next write never commits in autocommit', async () => {
    const { d, execs } = driverWith()
    await setup(d)
    let caught: unknown
    let after: unknown
    const outer = await d
      .tx(async (t) => {
        await t.run(`INSERT INTO t VALUES ('before')`)
        caught = await t.run(`INSERT INTO t VALUES ('bomb')`).catch((e: Error) => e)
        after = await t.run(`INSERT INTO t VALUES ('after')`).catch((e: Error) => e)
      })
      .catch((e: Error) => e)
    expect((caught as Error).message).toMatch(/disk on fire/)
    expect((after as Error).message).toBe(TX_ABORTED_MESSAGE)
    expect((outer as Error).message).toBe(TX_ABORTED_MESSAGE)
    expect(execs).not.toContain('COMMIT')
    expect(await ids(d)).toEqual([])
  })

  it('(b) a caught failed statement inside a savepoint: later writes in and after it reject', async () => {
    const { d } = driverWith()
    await setup(d)
    let inSavepoint: unknown
    let afterSavepoint: unknown
    let spResult: unknown
    const outer = await d
      .tx(async (t) => {
        spResult = await t
          .tx(async (s) => {
            await s.run(`INSERT INTO t VALUES ('sp-before')`)
            await s.run(`INSERT INTO t VALUES ('bomb')`).catch(() => undefined)
            inSavepoint = await s.run(`INSERT INTO t VALUES ('sp-after')`).catch((e: Error) => e)
          })
          .catch((e: Error) => e)
        afterSavepoint = await t.run(`INSERT INTO t VALUES ('after')`).catch((e: Error) => e)
      })
      .catch((e: Error) => e)
    expect((inSavepoint as Error).message).toBe(TX_ABORTED_MESSAGE)
    expect((spResult as Error).message).toBe(TX_ABORTED_MESSAGE)
    expect((afterSavepoint as Error).message).toBe(TX_ABORTED_MESSAGE)
    expect((outer as Error).message).toBe(TX_ABORTED_MESSAGE)
    expect(await ids(d)).toEqual([])
  })

  it('(c) a nested tx() after the abort never runs SAVEPOINT in autocommit', async () => {
    const { d, execs } = driverWith()
    await setup(d)
    let nested: unknown
    await d
      .tx(async (t) => {
        await t.run(`INSERT INTO t VALUES ('bomb')`).catch(() => undefined)
        execs.length = 0
        nested = await t.tx((s) => s.run(`INSERT INTO t VALUES ('nested')`)).catch((e: Error) => e)
      })
      .catch(() => undefined)
    expect((nested as Error).message).toBe(TX_ABORTED_MESSAGE)
    expect(execs.filter((s) => s.startsWith('SAVEPOINT') || s.startsWith('RELEASE'))).toEqual([])
    expect(await ids(d)).toEqual([])
  })

  it('does not abort on an ordinary statement error (the transaction is still open)', async () => {
    const { d } = driverWith()
    await setup(d)
    await d.tx(async (t) => {
      await t.run(`INSERT INTO t VALUES ('a')`)
      await expect(t.run(`INSERT INTO t VALUES ('a')`)).rejects.toThrow(/UNIQUE/)
      await t.run(`INSERT INTO t VALUES ('b')`)
    })
    expect(await ids(d)).toEqual(['a', 'b'])
  })

  it('checks the connection only on the error path', async () => {
    const isInTransaction = vi.fn(async () => true)
    const { d } = driverWith({ isInTransaction })
    await setup(d)
    await d.tx(async (t) => {
      await t.run(`INSERT INTO t VALUES ('a')`)
      await t.tx((s) => s.run(`INSERT INTO t VALUES ('b')`))
    })
    expect(isInTransaction).not.toHaveBeenCalled()
  })

  it('falls back to a BEGIN probe when the connection has no isInTransaction', async () => {
    const { d } = driverWith({ isInTransaction: undefined })
    await setup(d)
    const after = await d
      .tx(async (t) => {
        await t.run(`INSERT INTO t VALUES ('bomb')`).catch(() => undefined)
        return t.run(`INSERT INTO t VALUES ('after')`).catch((e: Error) => e.message)
      })
      .catch((e: Error) => e.message)
    expect(after).toBe(TX_ABORTED_MESSAGE)
    expect(await ids(d)).toEqual([])
    // ...and the probe leaves a live transaction alone.
    await d.tx(async (t) => {
      await t.run(`INSERT INTO t VALUES ('x')`)
      await t.run(`INSERT INTO t VALUES ('x')`).catch(() => undefined)
      await t.run(`INSERT INTO t VALUES ('y')`)
    })
    expect(await ids(d)).toEqual(['x', 'y'])
  })

  it('treats a failed ROLLBACK TO (injected) as a dead transaction', async () => {
    const { d, execs } = driverWith({
      exec: async (sql) => {
        if (sql.startsWith('ROLLBACK TO')) {
          await conn.exec('ROLLBACK') // what SQLITE_FULL already did
          throw new Error('no such savepoint')
        }
        return conn.exec(sql)
      },
    })
    await d.exec('CREATE TABLE t (id TEXT PRIMARY KEY)')
    const err = await d
      .tx(async (t) => {
        await t.tx(async () => Promise.reject(new Error('original'))).catch(() => undefined)
        await t.run(`INSERT INTO t VALUES ('leak')`)
      })
      .catch((e: Error) => e)
    expect((err as Error).message).toBe(TX_ABORTED_MESSAGE)
    expect(((err as Error).cause as Error).message).toBe('original')
    expect(execs).not.toContain('COMMIT')
    expect(await ids(d)).toEqual([])
  })
})

describe('transaction driver lifetime', () => {
  it('rejects calls on a transaction driver after commit and after rollback', async () => {
    const { d } = driverWith()
    let leaked: Driver | undefined
    await d.tx(async (t) => {
      leaked = t
    })
    await expect(leaked!.get('SELECT 1')).rejects.toThrow(TX_CLOSED_MESSAGE)
    await expect(leaked!.tx(async () => 1)).rejects.toThrow(TX_CLOSED_MESSAGE)
    await expect(leaked!.batch('SELECT ?', [[1]])).rejects.toThrow(TX_CLOSED_MESSAGE)

    await d
      .tx(async (t) => {
        leaked = t
        throw new Error('x')
      })
      .catch(() => undefined)
    await expect(leaked!.run('SELECT 1')).rejects.toThrow(TX_CLOSED_MESSAGE)
  })

  it('rejects calls on a savepoint driver after it is released', async () => {
    const { d } = driverWith()
    await d.tx(async (t) => {
      let inner: Driver | undefined
      await t.tx(async (s) => {
        inner = s
      })
      await expect(inner!.get('SELECT 1')).rejects.toThrow(TX_CLOSED_MESSAGE)
    })
  })

  it('awaits statements still in flight before COMMIT', async () => {
    const { d } = driverWith({
      run: async (sql, params) => {
        await macrotask(10)
        return conn.run(sql, params)
      },
    })
    await d.exec('CREATE TABLE t (id TEXT PRIMARY KEY)')
    await d.tx(async (t) => {
      void t.run(`INSERT INTO t VALUES ('late')`) // deliberately not awaited
    })
    expect(await ids(d)).toEqual(['late'])
  })

  it('awaits statements still in flight before ROLLBACK, so they are rolled back too', async () => {
    const { d, execs } = driverWith({
      run: async (sql, params) => {
        await macrotask(10)
        return conn.run(sql, params)
      },
    })
    await d.exec('CREATE TABLE t (id TEXT PRIMARY KEY)')
    await expect(
      d.tx(async (t) => {
        void t.run(`INSERT INTO t VALUES ('late')`)
        throw new Error('boom')
      })
    ).rejects.toThrow('boom')
    expect(await ids(d)).toEqual([])
    expect(execs.at(-1)).toBe('ROLLBACK')
  })
})

describe('deadlock watchdog', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] })
  })

  it('reports a call on the outer driver from inside tx() after 2s', async () => {
    const onStall = vi.fn()
    const { d } = driverWith({}, { watchdogMs: 2000, onStall })
    void d.tx(async (t) => {
      await t.run('CREATE TABLE x (a)')
      await d.get('SELECT 1') // the bug: outer driver inside the transaction
    })
    await vi.advanceTimersByTimeAsync(1999)
    expect(onStall).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(2)
    expect(onStall).toHaveBeenCalledTimes(1)
    expect(onStall.mock.calls[0][0]).toBe(STALL_MESSAGE)
    expect(STALL_MESSAGE).toMatch(/outer driver or repos/)
    await vi.advanceTimersByTimeAsync(10_000)
    expect(onStall).toHaveBeenCalledTimes(1)
  })

  it('reports a call on the parent transaction driver from inside a savepoint', async () => {
    const onStall = vi.fn()
    const { d } = driverWith({}, { watchdogMs: 2000, onStall })
    void d.tx((t) => t.tx(() => t.get('SELECT 1')))
    await vi.advanceTimersByTimeAsync(2001)
    expect(onStall).toHaveBeenCalledTimes(1)
  })

  it('stays quiet while a long transaction keeps running SQL', async () => {
    const onStall = vi.fn()
    const { d } = driverWith({}, { watchdogMs: 2000, onStall })
    const tx = d.tx(async (t) => {
      for (let i = 0; i < 10; i++) {
        await new Promise((r) => setTimeout(r, 500))
        await t.get('SELECT 1')
      }
    })
    const waiting = d.get<{ one: number }>('SELECT 1 AS one')
    await vi.advanceTimersByTimeAsync(6000)
    await tx
    expect(await waiting).toEqual({ one: 1 })
    expect(onStall).not.toHaveBeenCalled()
  })

  it('is on by default in a dev build (console.error) and off otherwise', async () => {
    const g = globalThis as { __DEV__?: boolean }
    const saved = g.__DEV__
    const spy = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    try {
      g.__DEV__ = false
      const prod = createDriver(conn)
      void prod.tx(async () => {
        await prod.get('SELECT 1')
      })
      await vi.advanceTimersByTimeAsync(10_000)
      expect(spy).not.toHaveBeenCalled()

      const other = openNodeConnection()
      g.__DEV__ = true
      const dev = createDriver(other)
      void dev.tx(async () => {
        await dev.get('SELECT 1')
      })
      await vi.advanceTimersByTimeAsync(2001)
      expect(spy).toHaveBeenCalledWith(STALL_MESSAGE)
      other.close()
    } finally {
      g.__DEV__ = saved
      spy.mockRestore()
    }
  })
})

describe('batch', () => {
  it('node driver (prepared statement) matches the expected results', async () => {
    const d = openNodeDriver()
    expect(await batchScenario(d)).toEqual(BATCH_EXPECTED)
    d.close()
  })

  it('falls back to a run() loop when the connection has no batch, with identical results', async () => {
    const runs: string[] = []
    const { d } = driverWith({
      batch: undefined,
      run: (sql, params) => {
        runs.push(sql)
        return conn.run(sql, params)
      },
    })
    expect(await batchScenario(d)).toEqual(BATCH_EXPECTED)
    expect(runs.filter((s) => s.startsWith('INSERT INTO b')).length).toBe(7) // 3 + 2 (second fails) + 1 + 1
  })

  it('wraps a top-level batch in one transaction', async () => {
    const { d, execs } = driverWith()
    await d.exec('CREATE TABLE b (id INTEGER PRIMARY KEY)')
    execs.length = 0
    await d.batch('INSERT INTO b (id) VALUES (?)', [[1], [2]])
    expect(execs).toEqual(['BEGIN IMMEDIATE', 'COMMIT'])
  })
})
