import { describe, expect, it, vi } from 'vitest'
import { TX_ABORTED_MESSAGE } from './driver'
import { BATCH_EXPECTED, batchScenario } from './testing/batch-scenario'

type Params = (string | number | null | Uint8Array)[]

// expo-sqlite's async API, backed by node:sqlite so the real expo-driver code
// (including its prepareAsync batch path) runs under vitest.
const native = vi.hoisted(() => ({ prepares: 0, finalized: 0, runs: 0, deleted: [] as string[], opens: [] as unknown[][] }))

vi.mock('expo-sqlite', async () => {
  const { DatabaseSync } = await import('node:sqlite')
  return {
    openDatabaseAsync: async (...args: unknown[]) => {
      native.opens.push(args)
      const db = new DatabaseSync(':memory:')
      return {
        execAsync: async (sql: string) => db.exec(sql),
        isInTransactionAsync: async () => db.isTransaction === true,
        runAsync: async (sql: string, params: Params) => {
          native.runs++
          const r = db.prepare(sql).run(...params)
          return { changes: Number(r.changes), lastInsertRowId: Number(r.lastInsertRowid) }
        },
        getAllAsync: async (sql: string, params: Params) => db.prepare(sql).all(...params).map((r) => ({ ...r })),
        getFirstAsync: async (sql: string, params: Params) => {
          const r = db.prepare(sql).get(...params)
          return r ? { ...r } : null
        },
        prepareAsync: async (sql: string) => {
          native.prepares++
          const stmt = db.prepare(sql)
          return {
            executeAsync: async (params: Params) => ({ changes: Number(stmt.run(...params).changes) }),
            finalizeAsync: async () => {
              native.finalized++
            },
          }
        },
      }
    },
    deleteDatabaseAsync: async (name: string) => {
      native.deleted.push(name)
    },
  }
})

const { openExpoDriver, deleteLegacyDatabase, LEGACY_DB_NAME } = await import('./expo-driver')

describe('expo driver', () => {
  it('batch matches the node driver and uses one prepared statement per batch', async () => {
    const d = await openExpoDriver()
    const runsBefore = native.runs
    expect(await batchScenario(d)).toEqual(BATCH_EXPECTED)
    // inserted, updated, failed, rolledBack, committed (empty skips the native call).
    expect(native.prepares).toBe(5)
    expect(native.finalized).toBe(native.prepares) // finalized even when a row fails
    expect(native.runs).toBe(runsBefore) // no per-row runAsync
  })

  it('opens its own native connection (useNewConnection), never a shared cached one', async () => {
    native.opens.length = 0
    await openExpoDriver()
    expect(native.opens).toEqual([['openslate.db', { useNewConnection: true }]])
  })

  it('applies the connection pragmas (foreign keys on)', async () => {
    const d = await openExpoDriver()
    expect(await d.get('PRAGMA foreign_keys')).toEqual({ foreign_keys: 1 })
  })

  it('detects an auto-rollback through isInTransactionAsync', async () => {
    const d = await openExpoDriver()
    await d.exec(`
      CREATE TABLE t (id TEXT PRIMARY KEY);
      CREATE TRIGGER t_bomb BEFORE INSERT ON t WHEN NEW.id = 'bomb' BEGIN SELECT RAISE(ROLLBACK, 'boom'); END;
    `)
    const after = await d
      .tx(async (t) => {
        await t.run(`INSERT INTO t VALUES ('bomb')`).catch(() => undefined)
        return t.run(`INSERT INTO t VALUES ('leak')`).then(
          () => 'written',
          (e: Error) => e.message
        )
      })
      .catch((e: Error) => e.message)
    expect(after).toBe(TX_ABORTED_MESSAGE)
    expect(await d.all('SELECT id FROM t')).toEqual([])
  })

  it('still exports deleteLegacyDatabase for a later cleanup', async () => {
    expect(await deleteLegacyDatabase()).toBe(true)
    expect(native.deleted).toEqual([LEGACY_DB_NAME])
  })
})
