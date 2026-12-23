/**
 * The development-only CloudKit check (docs/specs/household-sync.md 16.5, items 16
 * and 17; runCloudKitCheck in ./cloudkit-transport.ts), over a scripted native
 * module that answers the way CloudKit might: it reports what CloudKit said, uses
 * only the probe zone, and always deletes that zone.
 */
import { describe, expect, it, vi } from 'vitest'

vi.mock('expo', () => ({ requireOptionalNativeModule: vi.fn(() => null) }))

import type { HouseholdSyncModule, NativeItemFailure, NativeResult, NativeSave, NativeZone } from '../../modules/openslate-household-sync'
import { runCloudKitCheck } from './cloudkit-transport'

interface Behaviour {
  /** Saving a deleted record with its old system fields re-creates it (otherwise unknownItem). */
  recreate: boolean
  /** A delete of a missing record succeeds (otherwise unknownItem, failing the atomic batch). */
  missingDeleteOk: boolean
  /** The zone feed reports deletions of records created and deleted since the token. */
  feedReportsDeletion: boolean
  /** createZone fails with this code (no schema in Production, no container...). */
  createZoneError?: string
}

/** A native module with one zone's worth of CloudKit-like behaviour; every call is logged. */
function cloudLike(b: Behaviour) {
  const calls: { method: string; zone?: string }[] = []
  const records = new Map<string, number>()
  const deletedLog: { seq: number; name: string }[] = []
  let seq = 0
  let tagSeq = 0
  const ok = <T>(value: T): NativeResult<T> => ({ value })
  const mod: HouseholdSyncModule = {
    isConfigured: () => true,
    accountStatus: async () => ok('available'),
    findZones: async () => ok({ private: [], shared: [] }),
    createZone: async (name) => {
      calls.push({ method: 'createZone', zone: name })
      return b.createZoneError ? { error: { code: b.createZoneError } } : ok({ zoneName: name, ownerName: '__defaultOwner__' })
    },
    deleteZone: async (_scope, zone) => {
      calls.push({ method: 'deleteZone', zone: zone.zoneName })
      return ok(null)
    },
    fetchDatabaseChanges: async () => ok({ changed: [], deleted: [], purged: [], token: 'db' }),
    fetchZoneChanges: async (_scope, zone: NativeZone, token) => {
      calls.push({ method: 'fetchZoneChanges', zone: zone.zoneName })
      const since = token === null ? seq : Number(token)
      const deleted = b.feedReportsDeletion ? deletedLog.filter((d) => d.seq > since && !records.has(d.name)).map((d) => d.name) : []
      return ok({ records: [], deleted, token: String(seq), moreComing: false })
    },
    modifyAtomic: async (_scope, zone, saves: NativeSave[], deletes: string[]) => {
      calls.push({ method: 'modifyAtomic', zone: zone.zoneName })
      const failures: NativeItemFailure[] = []
      for (const s of saves) if (s.systemFields !== null && !records.has(s.name) && !b.recreate) failures.push({ name: s.name, op: 'save', code: 'unknownItem' })
      for (const name of deletes) if (!records.has(name) && !b.missingDeleteOk) failures.push({ name, op: 'delete', code: 'unknownItem' })
      if (failures.length > 0) {
        const failed = new Set(failures.map((f) => f.name))
        const collateral = [
          ...saves.filter((s) => !failed.has(s.name)).map((s) => ({ name: s.name, op: 'save' as const, code: 'batchRequestFailed' })),
          ...deletes.filter((n) => !failed.has(n)).map((name) => ({ name, op: 'delete' as const, code: 'batchRequestFailed' })),
        ]
        return ok({ saved: [], deleted: [], failures: [...failures, ...collateral] })
      }
      for (const s of saves) records.set(s.name, ++seq)
      for (const name of deletes) {
        if (records.delete(name)) deletedLog.push({ seq: ++seq, name })
      }
      return ok({ saved: saves.map((s) => ({ name: s.name, changeTag: `t${++tagSeq}`, systemFields: `sf-${s.name}` })), deleted: deletes, failures: [] })
    },
    fetchMeta: async () => ok(null),
    createMeta: async () => ok({ created: true as const, systemFields: 'sf' }),
    saveMeta: async () => ok({ ok: true as const, systemFields: 'sf' }),
  }
  return { mod, calls }
}

describe('the development-only CloudKit check (16.5, items 16 and 17)', () => {
  it('reports unknownItem answers and a reported deletion, in the probe zone only, and deletes it', async () => {
    const { mod, calls } = cloudLike({ recreate: false, missingDeleteOk: false, feedReportsDeletion: true })
    const r = await runCloudKitCheck(mod)
    expect(r).toMatchObject({
      saveAfterDelete: 'unknownItem',
      deleteMissing: 'unknownItem',
      deleteMissingBatchSave: 'batchRequestFailed',
      feedReportsDeletion: true,
      zoneDeleted: true,
    })
    expect(r.deletionCodes).toEqual(['ok', 'ok', 'unknownItem'])
    expect(new Set(calls.map((c) => c.zone))).toEqual(new Set(['probe']))
    expect(calls.at(-1)).toEqual({ method: 'deleteZone', zone: 'probe' })
    expect(r.steps.length).toBeGreaterThan(5)
  })

  it('reports a re-created record, a missing delete that succeeds and a feed without the deletion', async () => {
    const { mod } = cloudLike({ recreate: true, missingDeleteOk: true, feedReportsDeletion: false })
    const r = await runCloudKitCheck(mod)
    expect(r).toMatchObject({ saveAfterDelete: 'ok', deleteMissing: 'ok', deleteMissingBatchSave: 'ok', feedReportsDeletion: false, zoneDeleted: true })
  })

  it('stops at the first failing step and says why (a Production schema not deployed yet); still deletes the zone once it exists', async () => {
    const noZone = cloudLike({ recreate: false, missingDeleteOk: false, feedReportsDeletion: true, createZoneError: 'badContainer' })
    const r = await runCloudKitCheck(noZone.mod)
    expect(r.steps).toEqual(['createZone(probe): badContainer'])
    expect(r.zoneDeleted).toBe(false)
    expect(noZone.calls.map((c) => c.method)).toEqual(['createZone'])

    const noSchema = cloudLike({ recreate: false, missingDeleteOk: false, feedReportsDeletion: true })
    noSchema.mod.modifyAtomic = async () => ({ error: { code: 'invalidArguments', message: 'Cannot create new type Row in production schema' } })
    const r2 = await runCloudKitCheck(noSchema.mod)
    expect(r2.saveAfterDelete).toBe('not run')
    expect(r2.steps.join('\n')).toContain('invalidArguments')
    expect(r2.zoneDeleted).toBe(true)
  })

  it('does nothing in a build without household sync', async () => {
    const { mod, calls } = cloudLike({ recreate: false, missingDeleteOk: false, feedReportsDeletion: true })
    mod.isConfigured = () => false
    expect((await runCloudKitCheck(mod)).steps).toEqual(['This build has no household sync (OPENSLATE_ICLOUD_SYNC is not 1).'])
    expect((await runCloudKitCheck(null)).zoneDeleted).toBe(false)
    expect(calls).toEqual([])
  })
})
