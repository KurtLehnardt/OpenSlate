/**
 * Instruments a database for the data-flow contracts (integration/dataflow/).
 *
 * Writes: `recordWrites(driver)` adds a TEMP trigger per table and operation that notes every row a
 * statement actually changed (an UPDATE that leaves every column as it was is not a change). SQLite
 * runs these triggers for foreign-key actions (ON DELETE CASCADE, SET NULL) and for statements inside
 * other triggers too, so a cascade shows up under the child table, as the bus contract needs. TEMP
 * objects live on the one connection the driver holds and never reach the database file, a backup or
 * the schema.
 *
 * Reads: `readTables(db, sql)` asks SQLite which tables a statement opens for reading, by compiling
 * it with EXPLAIN and mapping each OpenRead root page back to its table (an index maps to the table it
 * indexes). That sees through joins, subqueries, CTEs and views, which a text scan of the SQL would not.
 * `recordingConnection(conn)` wraps a Connection and keeps every statement it runs, for that purpose.
 */
import type { DatabaseSync } from 'node:sqlite'
import type { Connection, Driver, SqlParams } from '../../lib/db/driver'

/** One changed row. `key` is the row's first primary-key column (kv: its key), for filters such as `sync.*` kv keys. */
export interface Write {
  table: string
  op: 'I' | 'U' | 'D'
  key: string | null
}

export interface WriteRecorder {
  /** The rows changed since the last take(), and forget them. */
  take(): Promise<Write[]>
  /** Drop the triggers and the log table. */
  stop(): Promise<void>
}

const LOG = '__dataflow_writes'
const PREFIX = '__dataflow_'

const q = (name: string) => `"${name.replace(/"/g, '""')}"`

/** Every user table of the main schema. */
export async function userTables(d: Driver): Promise<string[]> {
  const rows = await d.all<{ name: string }>(
    `SELECT name FROM main.sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name`
  )
  return rows.map((r) => r.name)
}

export async function recordWrites(d: Driver): Promise<WriteRecorder> {
  const tables = await userTables(d)
  const statements: string[] = [`CREATE TEMP TABLE IF NOT EXISTS ${LOG} (tbl TEXT NOT NULL, op TEXT NOT NULL, row_key TEXT)`]
  const triggers: string[] = []
  for (const table of tables) {
    const cols = await d.all<{ name: string; pk: number }>(`SELECT name, pk FROM pragma_table_info(?)`, [table])
    const pk = cols.filter((c) => c.pk > 0).sort((a, b) => a.pk - b.pk)[0]?.name ?? cols[0].name
    const changed = cols.map((c) => `OLD.${q(c.name)} IS NOT NEW.${q(c.name)}`).join(' OR ')
    const ops: [string, 'I' | 'U' | 'D', string, string][] = [
      ['INSERT', 'I', '', 'NEW'],
      ['UPDATE', 'U', `WHEN ${changed}`, 'NEW'],
      ['DELETE', 'D', '', 'OLD'],
    ]
    for (const [event, op, when, row] of ops) {
      const name = `${PREFIX}${table}_${op}`
      triggers.push(name)
      statements.push(
        `CREATE TEMP TRIGGER ${q(name)} AFTER ${event} ON main.${q(table)} ${when} BEGIN ` +
          `INSERT INTO temp.${LOG} (tbl, op, row_key) VALUES ('${table}', '${op}', ${row}.${q(pk)}); END`
      )
    }
  }
  await d.exec(statements.join(';\n') + ';')
  return {
    async take() {
      const rows = await d.all<{ tbl: string; op: Write['op']; row_key: unknown }>(`SELECT tbl, op, row_key FROM temp.${LOG} ORDER BY rowid`)
      await d.run(`DELETE FROM temp.${LOG}`)
      return rows.map((r) => ({ table: r.tbl, op: r.op, key: r.row_key == null ? null : String(r.row_key) }))
    },
    async stop() {
      await d.exec([...triggers.map((t) => `DROP TRIGGER IF EXISTS temp.${q(t)}`), `DROP TABLE IF EXISTS temp.${LOG}`].join(';\n') + ';')
    },
  }
}

/** The tables `sql` reads, as SQLite compiles it (EXPLAIN: OpenRead root pages mapped to tables). Parameters stay unbound. */
export function readTables(db: DatabaseSync, sql: string): string[] {
  const pages = new Map<number, string>()
  for (const r of db.prepare(`SELECT rootpage, tbl_name FROM main.sqlite_master WHERE rootpage > 0`).all() as { rootpage: number; tbl_name: string }[]) {
    pages.set(Number(r.rootpage), r.tbl_name)
  }
  const out = new Set<string>()
  const ops = db.prepare(`EXPLAIN ${sql}`).all() as { opcode: string; p2: number; p3: number }[]
  for (const op of ops) {
    // p3 is the schema: 0 main, 1 temp (a recorder's own objects).
    if (op.opcode !== 'OpenRead' || Number(op.p3) !== 0) continue
    const table = pages.get(Number(op.p2))
    if (table) out.add(table)
  }
  return [...out].sort()
}

export interface Statement {
  kind: 'run' | 'all' | 'get' | 'exec' | 'batch'
  sql: string
}

export interface RecordingConnection extends Connection {
  /** Start keeping statements (clears what was kept). */
  start(): void
  /** Stop keeping statements and return them. */
  stop(): Statement[]
}

/** Wraps a Connection so a test can see every statement it runs while recording is on. */
export function recordingConnection<C extends Connection>(conn: C): C & RecordingConnection {
  let log: Statement[] | null = null
  const note = (kind: Statement['kind'], sql: string) => {
    log?.push({ kind, sql })
  }
  return {
    ...conn,
    run: (sql: string, params: SqlParams) => {
      note('run', sql)
      return conn.run(sql, params)
    },
    all: <T>(sql: string, params: SqlParams) => {
      note('all', sql)
      return conn.all<T>(sql, params)
    },
    get: <T>(sql: string, params: SqlParams) => {
      note('get', sql)
      return conn.get<T>(sql, params)
    },
    exec: (sql: string) => {
      note('exec', sql)
      return conn.exec(sql)
    },
    ...(conn.batch
      ? {
          batch: (sql: string, rows: readonly SqlParams[]) => {
            note('batch', sql)
            return conn.batch!(sql, rows)
          },
        }
      : {}),
    start() {
      log = []
    },
    stop() {
      const out = log ?? []
      log = null
      return out
    },
  }
}
