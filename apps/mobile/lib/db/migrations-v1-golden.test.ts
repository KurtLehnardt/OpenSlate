/**
 * v1 has shipped: the current code's v1 step must still produce exactly the
 * schema that shipped (lib/db/testing/v1-schema.json), object for object and
 * byte for byte, however SYNCED_TABLES or installSyncTriggers change later.
 */
import { afterEach, describe, expect, it } from 'vitest'
import { MIGRATIONS, runMigrations } from './migrations'
import { openNodeDriver } from './testing/node-driver'
import { V1_SCHEMA, buildShippedV1, schemaObjects, sha256 } from './testing/v1-fixture'

const dbs: ReturnType<typeof openNodeDriver>[] = []
const fresh = () => {
  const d = openNodeDriver()
  dbs.push(d)
  return d
}
afterEach(() => {
  for (const d of dbs.splice(0)) d.close()
})

const golden = V1_SCHEMA.objects.map(({ type, name, tbl_name, sha256: h }) => ({ type, name, tbl_name, sha256: h }))
const strip = (objs: Awaited<ReturnType<typeof schemaObjects>>) =>
  objs.map(({ type, name, tbl_name, sha256: h }) => ({ type, name, tbl_name, sha256: h }))

describe('v1 golden schema', () => {
  it('the fixture is self-consistent (each sha256 matches its SQL)', () => {
    expect(V1_SCHEMA.userVersion).toBe(1)
    expect(V1_SCHEMA.objects.length).toBeGreaterThan(50)
    for (const o of V1_SCHEMA.objects) expect(o.sha256, o.name).toBe(o.sql === null ? null : sha256(o.sql))
  })

  it("the current code's v1 step produces exactly the shipped sqlite_master", async () => {
    const d = fresh()
    expect(await runMigrations(d, MIGRATIONS.filter((m) => m.v === 1))).toBe(1)
    expect(strip(await schemaObjects(d))).toEqual(golden)
  })

  it('the shipped-v1 builder used by the upgrade tests reproduces the same schema', async () => {
    const d = fresh()
    await buildShippedV1(d)
    const sorted = (xs: typeof golden) => [...xs].sort((a, b) => `${a.type}:${a.name}`.localeCompare(`${b.type}:${b.name}`))
    expect(sorted(strip(await schemaObjects(d)))).toEqual(sorted(golden))
    expect(await d.get('PRAGMA user_version')).toEqual({ user_version: 1 })
  })
})
