/**
 * The v1 schema exactly as it shipped to devices, for upgrade tests that must
 * not depend on the current code's v1 step.
 *
 * v1-schema.json is sqlite_master of a fresh v1 database built by the v1
 * migration at the commit named in its `source` (rows in rowid order, each
 * with the SHA-256 of its SQL). Do not regenerate it from current code: it is
 * the golden reference that migrations-v1-golden.test.ts compares against.
 */
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import type { Driver } from '../driver'

export interface SchemaObject {
  type: string
  name: string
  tbl_name: string
  sql: string | null
  sha256: string | null
}

export interface SchemaFixture {
  source: string
  userVersion: number
  objects: SchemaObject[]
}

export const V1_SCHEMA: SchemaFixture = JSON.parse(readFileSync(new URL('./v1-schema.json', import.meta.url), 'utf8'))

export const sha256 = (text: string) => createHash('sha256').update(text).digest('hex')

/** sqlite_master of `d` as fixture rows, in rowid order. */
export async function schemaObjects(d: Driver): Promise<SchemaObject[]> {
  const rows = await d.all<Omit<SchemaObject, 'sha256'>>('SELECT type, name, tbl_name, sql FROM sqlite_master ORDER BY rowid')
  return rows.map((r) => ({ ...r, sha256: r.sql === null ? null : sha256(r.sql) }))
}

/**
 * Turn an empty database into the shipped v1 schema by replaying the
 * fixture's SQL (internal sqlite_* objects are recreated by SQLite itself),
 * seed kv device_id as v1 does, and set user_version 1.
 */
export async function buildShippedV1(d: Driver): Promise<void> {
  await d.tx(async (t) => {
    for (const o of V1_SCHEMA.objects) {
      if (o.sql !== null && !o.name.startsWith('sqlite_')) await t.exec(o.sql)
    }
    await t.run(`INSERT INTO kv (key, value) VALUES ('device_id', '6f1c2d3e-4a5b-4c6d-8e7f-0123456789ab')`)
    await t.exec(`PRAGMA user_version = ${V1_SCHEMA.userVersion}`)
  })
}
