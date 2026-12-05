/**
 * Minimal ambient types for Node's built-in `node:sqlite` (Node >= 22.13).
 * The mobile app deliberately has no @types/node; this covers only what
 * testing/node-driver.ts uses.
 */
declare module 'node:sqlite' {
  type SQLInputValue = null | number | bigint | string | Uint8Array

  interface StatementResultingChanges {
    changes: number | bigint
    lastInsertRowid: number | bigint
  }

  class StatementSync {
    run(...params: SQLInputValue[]): StatementResultingChanges
    all(...params: SQLInputValue[]): Record<string, unknown>[]
    get(...params: SQLInputValue[]): Record<string, unknown> | undefined
  }

  class DatabaseSync {
    constructor(location: string, options?: { open?: boolean })
    exec(sql: string): void
    prepare(sql: string): StatementSync
    close(): void
    /** Node >= 22.16: true while a transaction is open (not autocommit). */
    readonly isTransaction?: boolean
  }
}
