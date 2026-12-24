import { describe, expect, it, vi } from 'vitest'

// The wrapper's loader imports `expo`, which needs a native runtime; the transport is tested over a scripted module.
vi.mock('expo', () => ({ requireOptionalNativeModule: vi.fn(() => null) }))

import type {
  HouseholdSyncModule,
  NativeError,
  NativeItemFailure,
  NativeModifyResult,
  NativeRecord,
  NativeResult,
  NativeSave,
  NativeScope,
  NativeZone,
} from '../../modules/openslate-household-sync'
import { CloudKitTransport, createCloudKitTransport, engineCode, splitPoint, toTransportError } from './cloudkit-transport'
import { FakeCloudKit } from './testing/fake-cloudkit'
import { makePair, ownerZone, sentNames, syncUntilQuiet } from './testing/device'
import {
  SyncTransportError,
  type BatchOp,
  type MetaFields,
  type ModifyResult,
  type RowFields,
  type Scope,
  type SyncErrorCode,
  type SyncTransport,
} from './types'

const ZONE = { zoneName: 'household', ownerName: '__defaultOwner__' }
type NativeZoneChangesLike = { records: NativeRecord[]; deleted: string[]; token: string; moreComing: boolean }
const META: MetaFields = { proto: 1, householdId: 'h1', ready: 0, uploader: 'dev-a', heartbeatAt: '2026-12-21T10:00:00.000Z' }

const ok = <T>(value: T): NativeResult<T> => ({ value })
const err = (code: string, extra: Partial<NativeError> = {}): NativeResult<never> => ({ error: { code, message: `${code} happened`, ...extra } })

function rec(name: string, fields: NativeRecord['fields'] = {}, type = 'Row'): NativeRecord {
  return { name, type, changeTag: `tag-${name}`, systemFields: `sf-${name}`, fields }
}

const rowFields = (n: number): RowFields => ({ t: 'tasks', rid: `r${n}`, shape: 1, stamp: '2026-12-21T10:00:00.000Z|dev-a', data: `{"id":"r${n}"}` })
const save = (n: number, group?: string): BatchOp => ({ kind: 'save', name: `tasks:r${n}`, fields: rowFields(n), systemFields: n % 2 ? `sf-${n}` : null, ...(group ? { group } : {}) })
const del = (n: number, group?: string): BatchOp => ({ kind: 'delete', name: `tasks:d${n}`, ...(group ? { group } : {}) })

interface ModifyCall {
  scope: NativeScope
  zone: NativeZone
  saves: NativeSave[]
  deletes: string[]
}

/** A native module whose answers a test scripts; unscripted calls fail the test. */
function nativeModule(overrides: Partial<HouseholdSyncModule> = {}) {
  const calls: { method: string; args: unknown[] }[] = []
  const modifyCalls: ModifyCall[] = []
  const notScripted = (method: string) => async () => {
    throw new Error(`${method} not scripted`)
  }
  const base: HouseholdSyncModule = {
    isConfigured: () => true,
    accountStatus: notScripted('accountStatus'),
    findZones: notScripted('findZones'),
    createZone: notScripted('createZone'),
    deleteZone: notScripted('deleteZone'),
    fetchDatabaseChanges: notScripted('fetchDatabaseChanges'),
    fetchZoneChanges: notScripted('fetchZoneChanges'),
    modifyAtomic: notScripted('modifyAtomic'),
    fetchMeta: notScripted('fetchMeta'),
    createMeta: notScripted('createMeta'),
    saveMeta: notScripted('saveMeta'),
  }
  const mod = { ...base, ...overrides } as HouseholdSyncModule
  const spied = new Proxy(mod, {
    get(target, prop: string) {
      const fn = target[prop as keyof HouseholdSyncModule] as unknown
      if (typeof fn !== 'function') return fn
      return (...args: unknown[]) => {
        calls.push({ method: prop, args })
        if (prop === 'modifyAtomic') modifyCalls.push({ scope: args[0] as NativeScope, zone: args[1] as NativeZone, saves: args[2] as NativeSave[], deletes: args[3] as string[] })
        return (fn as (...a: unknown[]) => unknown)(...args)
      }
    },
  })
  return { native: spied, calls, modifyCalls }
}

/** modifyAtomic that saves every record of a request, or answers per request through `answer`. */
function modifyWith(answer: (saves: NativeSave[], deletes: string[], call: number) => NativeResult<NativeModifyResult>) {
  let n = 0
  return async (_scope: NativeScope, _zone: NativeZone, saves: NativeSave[], deletes: string[]) => answer(saves, deletes, n++)
}

const savedAll = (saves: NativeSave[], deletes: string[]): NativeResult<NativeModifyResult> =>
  ok({ saved: saves.map((s) => ({ name: s.name, changeTag: `new-${s.name}`, systemFields: `nsf-${s.name}` })), deleted: deletes, failures: [] })

/** An atomic batch failure: the given items fail, every other item answers batchRequestFailed. */
function failedBatch(saves: NativeSave[], deletes: string[], bad: Record<string, Partial<NativeItemFailure> & { code: string }>): NativeResult<NativeModifyResult> {
  const failures: NativeItemFailure[] = [
    ...saves.map((s) => ({ name: s.name, op: 'save' as const, ...(bad[s.name] ?? { code: 'batchRequestFailed' }) })),
    ...deletes.map((d) => ({ name: d, op: 'delete' as const, ...(bad[d] ?? { code: 'batchRequestFailed' }) })),
  ]
  return ok({ saved: [], deleted: [], failures })
}

async function thrown(p: Promise<unknown>): Promise<SyncTransportError> {
  try {
    await p
  } catch (e) {
    expect(e).toBeInstanceOf(SyncTransportError)
    return e as SyncTransportError
  }
  throw new Error('expected the call to throw')
}

describe('CloudKit error codes to the engine codes', () => {
  it.each([
    ['networkUnavailable', 'networkUnavailable'],
    ['networkFailure', 'responseLost'],
    ['serverResponseLost', 'responseLost'],
    ['changeTokenExpired', 'changeTokenExpired'],
    ['zoneNotFound', 'zoneNotFound'],
    ['userDeletedZone', 'userDeletedZone'],
    ['notAuthenticated', 'notAuthenticated'],
    ['accountTemporarilyUnavailable', 'notAuthenticated'],
    ['quotaExceeded', 'quotaExceeded'],
    ['permissionFailure', 'permissionFailure'],
    ['participantMayNeedVerification', 'participantMayNeedVerification'],
    ['requestRateLimited', 'requestRateLimited'],
    ['zoneBusy', 'zoneBusy'],
    ['serviceUnavailable', 'serviceUnavailable'],
    ['internalError', 'internalError'],
    ['missingEntitlement', 'internalError'],
    ['badContainer', 'internalError'],
    ['notConfigured', 'internalError'],
    ['serverRejectedRequest', 'internalError'],
    ['ckError99', 'internalError'],
  ])('%s -> %s', (from, to) => {
    expect(engineCode(from)).toBe(to)
  })

  it('keeps the retry time and CloudKit name in the error', () => {
    const e = toTransportError({ code: 'requestRateLimited', message: 'slow down', retryAfterSeconds: 30 })
    expect(e).toBeInstanceOf(SyncTransportError)
    expect(e.code).toBe('requestRateLimited')
    expect(e.retryAfterSeconds).toBe(30)
    expect(e.message).toBe('requestRateLimited: slow down')
    expect(toTransportError({ code: 'zoneBusy', retryAfterSeconds: 0 }).retryAfterSeconds).toBeUndefined()
  })

  it.each(['accountStatus', 'findZones', 'fetchMeta'] as const)('%s throws the mapped error of a failed call', async (method) => {
    const { native } = nativeModule({ [method]: async () => err('requestRateLimited', { retryAfterSeconds: 12 }) })
    const t = new CloudKitTransport(native, 'private')
    const e = await thrown(method === 'fetchMeta' ? t.fetchMeta(ZONE) : t[method]())
    expect([e.code, e.retryAfterSeconds]).toEqual(['requestRateLimited', 12])
  })

  it('a native call that rejects (not a CloudKit answer) is internalError', async () => {
    const { native } = nativeModule({ findZones: async () => Promise.reject(new Error('Argument of an incompatible class')) })
    expect((await thrown(new CloudKitTransport(native, 'private').findZones())).code).toBe('internalError')
  })

  it('a native call that never answers fails as responseLost after the timeout (it may have been applied), and its late answer is dropped', async () => {
    let answer: ((v: NativeResult<NativeZoneChangesLike>) => void) | undefined
    const { native } = nativeModule({
      fetchZoneChanges: () => new Promise((resolve) => (answer = resolve as typeof answer)) as never,
    })
    const t = new CloudKitTransport(native, 'private', { timeoutMs: 20 })
    const e = await thrown(t.fetchChanges(ZONE, 'tok', 400))
    expect(e.code).toBe('responseLost')
    expect(e.message).toMatch(/did not answer/)
    answer?.(ok({ records: [], deleted: [], token: 'late', moreComing: false }))
  })

  it('a call that answers in time clears its timer', async () => {
    vi.useFakeTimers()
    try {
      const { native } = nativeModule({ fetchMeta: async () => ok(null) })
      await new CloudKitTransport(native, 'private').fetchMeta(ZONE)
      expect(vi.getTimerCount()).toBe(0)
    } finally {
      vi.useRealTimers()
    }
  })

  it('a malformed answer is internalError, not a crash in the engine', async () => {
    const { native } = nativeModule({
      fetchZoneChanges: async () => ok({ records: [{ name: 1 }], deleted: [], token: 't', moreComing: false }) as unknown as NativeResult<never>,
    })
    expect((await thrown(new CloudKitTransport(native, 'private').fetchChanges(ZONE, null, 400))).code).toBe('internalError')
  })
})

describe('the transport factory', () => {
  it('is null without the native module (Expo Go, Android, web, tests)', () => {
    expect(createCloudKitTransport('private', null)).toBeNull()
    expect(createCloudKitTransport('private')).toBeNull()
  })

  it('is null for a build without OPENSLATE_ICLOUD_SYNC, and never calls CloudKit to find out', () => {
    const { native, calls } = nativeModule({ isConfigured: () => false })
    expect(createCloudKitTransport('private', native)).toBeNull()
    expect(calls.map((c) => c.method)).toEqual(['isConfigured'])
  })

  it('is null when isConfigured throws', () => {
    const { native } = nativeModule({
      isConfigured: () => {
        throw new Error('old build')
      },
    })
    expect(createCloudKitTransport('shared', native)).toBeNull()
  })

  it('binds the transport to one database scope', async () => {
    const { native, calls } = nativeModule({ fetchMeta: async () => ok(null) })
    const t = createCloudKitTransport('shared', native)
    expect(t?.scope).toBe('shared')
    await t?.fetchMeta(ZONE)
    expect(calls.at(-1)).toEqual({ method: 'fetchMeta', args: ['shared', ZONE] })
  })
})

describe('account and zones', () => {
  it('passes the account status through, and anything unknown as unknown', async () => {
    for (const [native, expected] of [
      ['available', 'available'],
      ['noAccount', 'noAccount'],
      ['restricted', 'restricted'],
      ['temporarilyUnavailable', 'temporarilyUnavailable'],
      ['somethingNew', 'unknown'],
    ]) {
      const { native: mod } = nativeModule({ accountStatus: async () => ok(native) })
      expect(await new CloudKitTransport(mod, 'private').accountStatus()).toBe(expected)
    }
  })

  it('creates and deletes zones only in the private database, like the fake', async () => {
    const { native, calls } = nativeModule({ createZone: async () => ok(ZONE), deleteZone: async () => ok(null) })
    const owner = new CloudKitTransport(native, 'private')
    expect(await owner.createZone('household')).toEqual(ZONE)
    await owner.deleteZone(ZONE)
    expect(calls.map((c) => [c.method, ...c.args])).toEqual([
      ['createZone', 'household'],
      ['deleteZone', 'private', ZONE],
    ])
    const participant = new CloudKitTransport(native, 'shared')
    expect((await thrown(participant.createZone('household'))).code).toBe('permissionFailure')
    expect((await thrown(participant.deleteZone(ZONE))).code).toBe('permissionFailure')
    expect(calls).toHaveLength(2)
  })

  it('a zone deleted in iOS Settings is zoneNotFound or userDeletedZone, which turn sync off', async () => {
    for (const code of ['zoneNotFound', 'userDeletedZone']) {
      const { native } = nativeModule({ fetchZoneChanges: async () => err(code) })
      expect((await thrown(new CloudKitTransport(native, 'shared').fetchChanges(ZONE, 'tok', 400))).code).toBe(code)
    }
  })
})

describe('change feeds', () => {
  it('passes a zone page through: records, deletions, token, moreComing and the page size', async () => {
    const page = { records: [rec('tasks:r1', { t: 'tasks', rid: 'r1', shape: 1, stamp: 's', data: '{}' }), rec('cloudkit.zoneshare', {}, 'cloudkit.share')], deleted: ['tasks:r2'], token: 'tok2', moreComing: true }
    const { native, calls } = nativeModule({ fetchZoneChanges: async () => ok(page) })
    const out = await new CloudKitTransport(native, 'private').fetchChanges(ZONE, 'tok1', 400)
    expect(out).toEqual(page)
    expect(calls[0].args).toEqual(['private', ZONE, 'tok1', 400])
  })

  it('keeps text and numbers of a record and drops values the protocol never has', async () => {
    const odd = { ...rec('meta', {}, 'Meta'), fields: { proto: 1, ready: true, uploader: 'dev-a', heartbeatAt: null, bad: { x: 1 }, nan: Number.NaN } }
    const { native } = nativeModule({ fetchMeta: async () => ok(odd as unknown as NativeRecord) })
    expect((await new CloudKitTransport(native, 'private').fetchMeta(ZONE))?.fields).toEqual({ proto: 1, ready: 1, uploader: 'dev-a', heartbeatAt: null })
  })

  it('an expired zone token is changeTokenExpired, which the engine reconciles', async () => {
    const { native } = nativeModule({ fetchZoneChanges: async () => err('changeTokenExpired') })
    expect((await thrown(new CloudKitTransport(native, 'private').fetchChanges(ZONE, 'old', 400))).code).toBe('changeTokenExpired')
  })

  it('passes the database feed through', async () => {
    const feed = { changed: [ZONE], deleted: [], purged: [{ zoneName: 'probe', ownerName: '__defaultOwner__' }], token: 'db2' }
    const { native, calls } = nativeModule({ fetchDatabaseChanges: async () => ok(feed) })
    expect(await new CloudKitTransport(native, 'private').fetchDatabaseChanges('db1')).toEqual(feed)
    expect(calls[0].args).toEqual(['private', 'db1'])
  })

  it('an expired database token is replaced by a fetch from the start, once', async () => {
    const answers = [err('changeTokenExpired'), ok({ changed: [ZONE], deleted: [], purged: [], token: 'db-fresh' })]
    const { native, calls } = nativeModule({ fetchDatabaseChanges: async () => answers.shift() as NativeResult<never> })
    expect(await new CloudKitTransport(native, 'private').fetchDatabaseChanges('db-old')).toEqual({ changed: [ZONE], deleted: [], purged: [], token: 'db-fresh' })
    expect(calls.map((c) => c.args[1])).toEqual(['db-old', null])
  })

  it('an expired database token from the start is an error, not a loop', async () => {
    const { native, calls } = nativeModule({ fetchDatabaseChanges: async () => err('changeTokenExpired') })
    expect((await thrown(new CloudKitTransport(native, 'private').fetchDatabaseChanges(null))).code).toBe('changeTokenExpired')
    expect(calls).toHaveLength(1)
  })
})

describe('modifyAtomic: one atomic batch', () => {
  it('sends saves as Row records with their fields and system fields, and deletes by name', async () => {
    const { native, modifyCalls } = nativeModule({ modifyAtomic: modifyWith(savedAll) })
    const ops = [del(1), save(1), save(2)]
    const res = await new CloudKitTransport(native, 'private').modifyAtomic(ZONE, ops)
    expect(modifyCalls).toEqual([
      {
        scope: 'private',
        zone: ZONE,
        saves: [
          { name: 'tasks:r1', type: 'Row', fields: rowFields(1), systemFields: 'sf-1' },
          { name: 'tasks:r2', type: 'Row', fields: rowFields(2), systemFields: null },
        ],
        deletes: ['tasks:d1'],
      },
    ])
    expect(res).toEqual({
      ok: true,
      saved: [
        { name: 'tasks:r1', changeTag: 'new-tasks:r1', systemFields: 'nsf-tasks:r1' },
        { name: 'tasks:r2', changeTag: 'new-tasks:r2', systemFields: 'nsf-tasks:r2' },
      ],
      deleted: ['tasks:d1'],
    })
  })

  it('an empty batch makes no call', async () => {
    const { native, calls } = nativeModule()
    expect(await new CloudKitTransport(native, 'private').modifyAtomic(ZONE, [])).toEqual({ ok: true, saved: [], deleted: [] })
    expect(calls).toEqual([])
  })

  it('serverRecordChanged is a conflict with the server record; batchRequestFailed is not a failure', async () => {
    const server = rec('tasks:r2', { t: 'tasks', rid: 'r2', shape: 1, stamp: 'later', data: '{}' })
    const { native } = nativeModule({ modifyAtomic: modifyWith((s, d) => failedBatch(s, d, { 'tasks:r2': { code: 'serverRecordChanged', server } })) })
    const res = await new CloudKitTransport(native, 'private').modifyAtomic(ZONE, [save(1), save(2), del(3)])
    expect(res).toEqual({ ok: false, saved: [], deleted: [], conflicts: [{ name: 'tasks:r2', server }], gone: [], failed: [] })
  })

  it('a save answered unknownItem is gone (the record was deleted meanwhile)', async () => {
    const { native } = nativeModule({ modifyAtomic: modifyWith((s, d) => failedBatch(s, d, { 'tasks:r1': { code: 'unknownItem' } })) })
    const res = await new CloudKitTransport(native, 'private').modifyAtomic(ZONE, [save(1), save(2)])
    expect(res).toEqual({ ok: false, saved: [], deleted: [], conflicts: [], gone: ['tasks:r1'], failed: [] })
  })

  it.each([
    ['invalidArguments', undefined],
    ['constraintViolation', undefined],
    ['quotaExceeded', undefined],
    ['permissionFailure', undefined],
    ['requestRateLimited', 20],
    ['zoneBusy', 5],
    ['serviceUnavailable', 60],
  ])('a record that fails with %s is reported with its code and retry time', async (code, retryAfterSeconds) => {
    const bad = { code, ...(retryAfterSeconds ? { retryAfterSeconds } : {}) }
    const { native } = nativeModule({ modifyAtomic: modifyWith((s, d) => failedBatch(s, d, { 'tasks:r2': bad })) })
    const res = await new CloudKitTransport(native, 'private').modifyAtomic(ZONE, [save(1), save(2)])
    expect(res).toEqual({ ok: false, saved: [], deleted: [], conflicts: [], gone: [], failed: [{ name: 'tasks:r2', ...bad }] })
  })

  it.each(['zoneNotFound', 'userDeletedZone', 'notAuthenticated', 'participantMayNeedVerification'])(
    'a record that fails with %s fails the whole call, so the engine turns off or pauses instead of holding a row back',
    async (code) => {
      const { native } = nativeModule({ modifyAtomic: modifyWith((s, d) => failedBatch(s, d, { 'tasks:r1': { code } })) })
      expect((await thrown(new CloudKitTransport(native, 'shared').modifyAtomic(ZONE, [save(1), save(2)]))).code).toBe(code)
    }
  )

  it.each([
    ['networkUnavailable', 'networkUnavailable', undefined],
    ['networkFailure', 'responseLost', undefined],
    ['quotaExceeded', 'quotaExceeded', undefined],
    ['requestRateLimited', 'requestRateLimited', 30],
    ['zoneNotFound', 'zoneNotFound', undefined],
  ])('a whole-call %s throws %s', async (code, expected, retryAfterSeconds) => {
    const { native } = nativeModule({ modifyAtomic: async () => err(code, retryAfterSeconds ? { retryAfterSeconds } : {}) })
    const e = await thrown(new CloudKitTransport(native, 'private').modifyAtomic(ZONE, [save(1)]))
    expect([e.code, e.retryAfterSeconds]).toEqual([expected, retryAfterSeconds])
  })

  it('a batch that failed with only collateral answers is a failure with nothing to handle, so the engine plans again', async () => {
    const { native } = nativeModule({ modifyAtomic: modifyWith((s, d) => failedBatch(s, d, {})) })
    expect(await new CloudKitTransport(native, 'private').modifyAtomic(ZONE, [save(1), del(2)])).toEqual({
      ok: false,
      saved: [],
      deleted: [],
      conflicts: [],
      gone: [],
      failed: [],
    })
  })
})

describe('modifyAtomic: deletes of records already gone (4.2)', () => {
  it('count as done, and the rest of the batch is sent again once', async () => {
    const { native, modifyCalls } = nativeModule({
      modifyAtomic: modifyWith((s, d, call) => (call === 0 ? failedBatch(s, d, { 'tasks:d1': { code: 'unknownItem' } }) : savedAll(s, d))),
    })
    const res = await new CloudKitTransport(native, 'private').modifyAtomic(ZONE, [del(1), del(2), save(3)])
    expect(modifyCalls.map((c) => [c.deletes, c.saves.map((s) => s.name)])).toEqual([
      [['tasks:d1', 'tasks:d2'], ['tasks:r3']],
      [['tasks:d2'], ['tasks:r3']],
    ])
    expect(res).toEqual({ ok: true, saved: [{ name: 'tasks:r3', changeTag: 'new-tasks:r3', systemFields: 'nsf-tasks:r3' }], deleted: ['tasks:d1', 'tasks:d2'] })
  })

  it('a batch of nothing but missing deletes is done without a second call', async () => {
    const { native, modifyCalls } = nativeModule({ modifyAtomic: modifyWith((s, d) => failedBatch(s, d, { 'tasks:d1': { code: 'unknownItem' } })) })
    expect(await new CloudKitTransport(native, 'private').modifyAtomic(ZONE, [del(1)])).toEqual({ ok: true, saved: [], deleted: ['tasks:d1'] })
    expect(modifyCalls).toHaveLength(1)
  })

  it('are sent again only once; a second missing delete is acknowledged and the batch reported failed', async () => {
    const { native, modifyCalls } = nativeModule({
      modifyAtomic: modifyWith((s, d, call) => failedBatch(s, d, { [call === 0 ? 'tasks:d1' : 'tasks:d2']: { code: 'unknownItem' } })),
    })
    const res = await new CloudKitTransport(native, 'private').modifyAtomic(ZONE, [del(1), del(2), save(3)])
    expect(modifyCalls).toHaveLength(2)
    expect(res).toEqual({ ok: false, saved: [], deleted: ['tasks:d1', 'tasks:d2'], conflicts: [], gone: [], failed: [] })
  })

  it('next to a real failure, are acknowledged and the batch is not sent again here (the engine resends it)', async () => {
    const server = rec('tasks:r3')
    const { native, modifyCalls } = nativeModule({
      modifyAtomic: modifyWith((s, d) => failedBatch(s, d, { 'tasks:d1': { code: 'unknownItem' }, 'tasks:r3': { code: 'serverRecordChanged', server } })),
    })
    const res = await new CloudKitTransport(native, 'private').modifyAtomic(ZONE, [del(1), save(3)])
    expect(modifyCalls).toHaveLength(1)
    expect(res).toEqual({ ok: false, saved: [], deleted: ['tasks:d1'], conflicts: [{ name: 'tasks:r3', server }], gone: [], failed: [] })
  })
})

describe('modifyAtomic: halving after limitExceeded', () => {
  /** CloudKit refuses requests above `limit` items, and saves everything otherwise (unless `fail` says so). */
  function limited(limit: number, fail?: (saves: NativeSave[], deletes: string[]) => NativeResult<NativeModifyResult> | null) {
    return modifyWith((s, d) => {
      if (s.length + d.length > limit) return err('limitExceeded')
      return fail?.(s, d) ?? savedAll(s, d)
    })
  }
  const names = (c: ModifyCall) => [...c.deletes, ...c.saves.map((s) => s.name)]

  it('halves in order and sends the halves one after the other', async () => {
    const { native, modifyCalls } = nativeModule({ modifyAtomic: limited(2) })
    const ops = [del(1), save(2), save(3), save(4)]
    const res = await new CloudKitTransport(native, 'private').modifyAtomic(ZONE, ops)
    expect(modifyCalls.map(names)).toEqual([
      ['tasks:d1', 'tasks:r2', 'tasks:r3', 'tasks:r4'],
      ['tasks:d1', 'tasks:r2'],
      ['tasks:r3', 'tasks:r4'],
    ])
    expect(res.ok).toBe(true)
    expect(res.saved.map((s) => s.name)).toEqual(['tasks:r2', 'tasks:r3', 'tasks:r4'])
    expect(res.deleted).toEqual(['tasks:d1'])
  })

  it('keeps a deletion placed ahead of a save ahead of it', async () => {
    const { native, modifyCalls } = nativeModule({ modifyAtomic: limited(1) })
    await new CloudKitTransport(native, 'private').modifyAtomic(ZONE, [save(1), del(2), save(3)])
    const sent = modifyCalls.filter((c) => c.saves.length + c.deletes.length === 1).map(names)
    expect(sent).toEqual([['tasks:r1'], ['tasks:d2'], ['tasks:r3']])
  })

  it('never separates a group (an album and its cover)', async () => {
    const { native, modifyCalls } = nativeModule({ modifyAtomic: limited(3) })
    await new CloudKitTransport(native, 'private').modifyAtomic(ZONE, [save(1), save(2, 'g'), save(3, 'g'), save(4)])
    const sent = modifyCalls.slice(1).map(names)
    expect(sent).toEqual([
      ['tasks:r1', 'tasks:r2', 'tasks:r3'],
      ['tasks:r4'],
    ])
  })

  it('stops at the first failing half and still reports what earlier halves saved', async () => {
    const server = rec('tasks:r3')
    const { native, modifyCalls } = nativeModule({
      modifyAtomic: limited(2, (s, d) => (s.some((x) => x.name === 'tasks:r3') ? failedBatch(s, d, { 'tasks:r3': { code: 'serverRecordChanged', server } }) : null)),
    })
    const res = await new CloudKitTransport(native, 'private').modifyAtomic(ZONE, [save(1), save(2), save(3), save(4), save(5), save(6)])
    expect(res.ok).toBe(false)
    expect(res.saved.map((s) => s.name)).toEqual(['tasks:r1', 'tasks:r2'])
    if (!res.ok) expect(res.conflicts).toEqual([{ name: 'tasks:r3', server }])
    // Only the refused first request carried r5 and r6: nothing after the failing half was sent.
    expect(modifyCalls.slice(1).flatMap(names)).not.toContain('tasks:r5')
    expect(modifyCalls.slice(1).flatMap(names)).not.toContain('tasks:r6')
  })

  it('a later half that fails as a whole throws with what the earlier halves saved and deleted, however deep the halving (R2-3)', async () => {
    const { native, modifyCalls } = nativeModule({
      modifyAtomic: modifyWith((s, d) => {
        if (s.length + d.length > 2) return err('limitExceeded')
        return s.some((x) => x.name === 'tasks:r6') ? err('zoneBusy', { retryAfterSeconds: 5 }) : savedAll(s, d)
      }),
    })
    const e = await thrown(new CloudKitTransport(native, 'private').modifyAtomic(ZONE, [del(1), save(2), save(3), save(4), save(5), save(6)]))
    expect(e.code).toBe('zoneBusy')
    expect(e.retryAfterSeconds).toBe(5)
    expect(e.partial?.saved.map((x) => x.name)).toEqual(['tasks:r2', 'tasks:r3', 'tasks:r4', 'tasks:r5'])
    expect(e.partial?.deleted).toEqual(['tasks:d1'])
    expect(modifyCalls.at(-1)?.saves.map((x) => x.name)).toEqual(['tasks:r6'])
  })

  it('a first half that fails as a whole throws with nothing saved', async () => {
    const { native } = nativeModule({ modifyAtomic: modifyWith((s, d) => (s.length + d.length > 2 ? err('limitExceeded') : err('networkFailure'))) })
    const e = await thrown(new CloudKitTransport(native, 'private').modifyAtomic(ZONE, [save(1), save(2), save(3)]))
    expect(e.code).toBe('responseLost')
    expect(e.partial).toBeUndefined()
  })

  it('a resend after deletes of records already gone that fails as a whole still reports those deletes as done', async () => {
    const { native } = nativeModule({
      modifyAtomic: modifyWith((s, d, call) => (call === 0 ? failedBatch(s, d, { 'tasks:d1': { code: 'unknownItem' } }) : err('zoneBusy'))),
    })
    const e = await thrown(new CloudKitTransport(native, 'private').modifyAtomic(ZONE, [del(1), save(2)]))
    expect(e.code).toBe('zoneBusy')
    expect(e.partial).toEqual({ saved: [], deleted: ['tasks:d1'] })
  })

  it('treats limitExceeded on every failing item of a batch as a request that was too large', async () => {
    const { native, modifyCalls } = nativeModule({
      modifyAtomic: modifyWith((s, d) => (s.length > 1 ? failedBatch(s, d, Object.fromEntries(s.map((x) => [x.name, { code: 'limitExceeded' }]))) : savedAll(s, d))),
    })
    const res = await new CloudKitTransport(native, 'private').modifyAtomic(ZONE, [save(1), save(2)])
    expect(res.ok).toBe(true)
    expect(modifyCalls).toHaveLength(3)
  })

  it('limitExceeded next to a delete of a record already gone still halves, and the delete is done', async () => {
    const { native, modifyCalls } = nativeModule({
      modifyAtomic: modifyWith((s, d) => {
        const missing: Record<string, { code: string }> = d.includes('tasks:d1') ? { 'tasks:d1': { code: 'unknownItem' } } : {}
        if (s.length + d.length > 2) return failedBatch(s, d, { ...missing, ...Object.fromEntries(s.map((x) => [x.name, { code: 'limitExceeded' }])) })
        return Object.keys(missing).length > 0 ? failedBatch(s, d, missing) : savedAll(s, d)
      }),
    })
    const res = await new CloudKitTransport(native, 'private').modifyAtomic(ZONE, [del(1), save(2), save(3), save(4)])
    expect(res.ok).toBe(true)
    expect(res.saved.map((x) => x.name)).toEqual(['tasks:r2', 'tasks:r3', 'tasks:r4'])
    expect(res.deleted).toEqual(['tasks:d1'])
    expect(modifyCalls.length).toBeGreaterThan(1)
  })

  it('one record CloudKit cannot take is a held-back limitExceeded, and the batch stops there', async () => {
    const { native } = nativeModule({ modifyAtomic: limited(10, (s, d) => (s.some((x) => x.name === 'tasks:r2') ? failedBatch(s, d, { 'tasks:r2': { code: 'limitExceeded' } }) : null)) })
    const res = await new CloudKitTransport(native, 'private').modifyAtomic(ZONE, [save(1), save(2), save(3)])
    expect(res).toMatchObject({ ok: false, saved: [{ name: 'tasks:r1' }], failed: [{ name: 'tasks:r2', code: 'limitExceeded' }] })
  })

  it('a single request-level limitExceeded on one record, or one indivisible group, is held back', async () => {
    const { native } = nativeModule({ modifyAtomic: async () => err('limitExceeded') })
    const t = new CloudKitTransport(native, 'private')
    expect(await t.modifyAtomic(ZONE, [save(1)])).toEqual({ ok: false, saved: [], deleted: [], conflicts: [], gone: [], failed: [{ name: 'tasks:r1', code: 'limitExceeded' }] })
    const group = await t.modifyAtomic(ZONE, [save(1, 'g'), save(2, 'g')])
    expect(group.ok).toBe(false)
    if (!group.ok) expect(group.failed.map((f) => f.name)).toEqual(['tasks:r1', 'tasks:r2'])
  })

  it('splitPoint halves at the middle, moving past a group and never into one', () => {
    const ops = (groups: (string | undefined)[]) => groups.map((g, i) => save(i, g))
    expect(splitPoint(ops([undefined, undefined, undefined, undefined]))).toBe(2)
    expect(splitPoint(ops([undefined, 'a', 'a', undefined]))).toBe(3)
    expect(splitPoint(ops([undefined, 'a', 'a', 'a']))).toBe(1)
    expect(splitPoint(ops(['a', 'a', 'a']))).toBeNull()
    expect(splitPoint(ops(['a', 'a', 'b', 'b']))).toBe(2)
  })
})

describe('Meta (7.2, 8.1 step 6, 11.2)', () => {
  it('createMeta sends the protocol fields and reports created or the existing Meta', async () => {
    const server = rec('meta', { proto: 1, householdId: 'h0', ready: 1, uploader: 'dev-b', heartbeatAt: 'x' }, 'Meta')
    const answers = [ok({ created: true as const, systemFields: 'sf-meta' }), ok({ created: false as const, server })]
    const { native, calls } = nativeModule({ createMeta: async () => answers.shift() as NativeResult<never> })
    const t = new CloudKitTransport(native, 'private')
    expect(await t.createMeta(ZONE, META)).toEqual({ created: true, systemFields: 'sf-meta' })
    expect(await t.createMeta(ZONE, META)).toEqual({ created: false, server })
    expect(calls[0].args).toEqual(['private', ZONE, META])
  })

  it('fetchMeta is null when the zone has no Meta', async () => {
    const { native } = nativeModule({ fetchMeta: async () => ok(null) })
    expect(await new CloudKitTransport(native, 'private').fetchMeta(ZONE)).toBeNull()
  })

  it('saveMeta reports a conflict with the server Meta', async () => {
    const server = rec('meta', { ...META, uploader: 'dev-b' }, 'Meta')
    const answers = [ok({ ok: true as const, systemFields: 'sf2' }), ok({ ok: false as const, server })]
    const { native, calls } = nativeModule({ saveMeta: async () => answers.shift() as NativeResult<never> })
    const t = new CloudKitTransport(native, 'private')
    expect(await t.saveMeta(ZONE, META, 'sf1')).toEqual({ ok: true, systemFields: 'sf2' })
    expect(await t.saveMeta(ZONE, META, 'sf1')).toEqual({ ok: false, server })
    expect(calls[0].args).toEqual(['private', ZONE, META, 'sf1'])
  })

  it('saveMeta on a Meta deleted meanwhile answers, like the fake, with a Meta that names no uploader', async () => {
    const { native } = nativeModule({ saveMeta: async () => err('unknownItem') })
    const res = await new CloudKitTransport(native, 'private').saveMeta(ZONE, META, 'sf1')
    expect(res.ok).toBe(false)
    if (!res.ok) expect(res.server.fields).toEqual({ proto: 1, householdId: '', ready: 0, uploader: '', heartbeatAt: '' })
  })

  it('saveMeta throws the other failures', async () => {
    const { native } = nativeModule({ saveMeta: async () => err('quotaExceeded') })
    expect((await thrown(new CloudKitTransport(native, 'private').saveMeta(ZONE, META, 'sf1'))).code).toBe('quotaExceeded')
  })
})

/**
 * The engine over the CloudKit transport: the phase-1 scenarios run with every
 * device's transport replaced by CloudKitTransport over a native module that
 * answers the way the Swift module does (envelopes, CloudKit code names, one
 * atomic request per call, limitExceeded for a request over `requestLimit`
 * items, batchRequestFailed for the collateral of a failed batch). The answers
 * themselves come from FakeCloudKit, so these tests show that the transport
 * keeps the fake's semantics for the engine.
 */
class NativeBackedCloudKit extends FakeCloudKit {
  /** Items CloudKit takes in one request; more answers limitExceeded and the transport halves. */
  requestLimit = Number.MAX_SAFE_INTEGER

  constructor() {
    super()
    // The fake must not halve on its own: the transport does.
    this.itemLimit = Number.MAX_SAFE_INTEGER
  }

  override transport(user: string, scope: Scope): SyncTransport {
    return new CloudKitTransport(nativeOver(this, user), scope)
  }
}

/** A native module over the fake, shaped like the Swift module's answers. */
function nativeOver(ck: NativeBackedCloudKit, user: string): HouseholdSyncModule {
  const wrap = async <T>(run: () => Promise<T>): Promise<NativeResult<T>> => {
    try {
      return { value: await run() }
    } catch (e) {
      if (!(e instanceof SyncTransportError)) throw e
      return { error: { code: e.code, message: e.message, ...(e.retryAfterSeconds ? { retryAfterSeconds: e.retryAfterSeconds } : {}) } }
    }
  }
  const asNativeModify = (res: ModifyResult, saves: NativeSave[], deletes: string[]): NativeModifyResult => {
    if (res.ok) return { saved: res.saved, deleted: res.deleted, failures: [] }
    const failures: NativeItemFailure[] = []
    const named = new Set<string>()
    const opOf = (name: string) => (saves.some((x) => x.name === name) ? ('save' as const) : ('delete' as const))
    for (const c of res.conflicts) failures.push({ name: c.name, op: 'save', code: 'serverRecordChanged', server: c.server })
    for (const g of res.gone) failures.push({ name: g, op: 'save', code: 'unknownItem' })
    for (const f of res.failed) failures.push({ name: f.name, op: opOf(f.name), code: f.code, ...(f.retryAfterSeconds ? { retryAfterSeconds: f.retryAfterSeconds } : {}) })
    for (const f of failures) named.add(f.name)
    for (const x of saves) if (!named.has(x.name)) failures.push({ name: x.name, op: 'save', code: 'batchRequestFailed' })
    for (const d of deletes) if (!named.has(d)) failures.push({ name: d, op: 'delete', code: 'batchRequestFailed' })
    return { saved: res.saved, deleted: res.deleted, failures }
  }
  return {
    isConfigured: () => true,
    accountStatus: () => wrap(() => ck.accountStatus(user, 'private')),
    findZones: () => wrap(() => ck.findZones(user, 'private')),
    createZone: (name) => wrap(() => ck.createZone(user, 'private', name)),
    deleteZone: (scope, zone) =>
      wrap(async () => {
        await ck.deleteZone(user, scope, zone)
        return null
      }),
    fetchDatabaseChanges: (scope, token) => wrap(() => ck.fetchDatabaseChanges(user, scope, token)),
    fetchZoneChanges: (scope, zone, token, pageSize) => wrap(() => ck.fetchChanges(user, scope, zone, token, pageSize)),
    modifyAtomic: (scope, zone, saves, deletes) =>
      wrap(async () => {
        if (saves.length + deletes.length > ck.requestLimit) throw new SyncTransportError('limitExceeded' as SyncErrorCode)
        const ops: BatchOp[] = [
          ...deletes.map((name) => ({ kind: 'delete' as const, name })),
          ...saves.map((x) => ({ kind: 'save' as const, name: x.name, fields: x.fields as unknown as RowFields, systemFields: x.systemFields })),
        ]
        return asNativeModify(await ck.modifyAtomic(user, scope, zone, ops), saves, deletes)
      }),
    fetchMeta: (scope, zone) => wrap(() => ck.fetchMeta(user, scope, zone)),
    createMeta: (scope, zone, fields) => wrap(() => ck.createMeta(user, scope, zone, fields as unknown as MetaFields)),
    saveMeta: (scope, zone, fields, systemFields) => wrap(() => ck.saveMeta(user, scope, zone, fields as unknown as MetaFields, systemFields)),
  }
}

describe('the sync engine over the CloudKit transport', () => {
  it('turns on, uploads, joins, and a list item added on the phone reaches the iPad', async () => {
    const ck = new NativeBackedCloudKit()
    const { ipad, phone } = await makePair(ck)
    expect(phone.engine).toBeDefined()
    await phone.insert('list_items', { id: 'li2', list_id: 'l1', text: 'Eggs' })
    expect((await phone.sync()).kind).toBe('ok')
    expect((await ipad.sync()).kind).toBe('ok')
    expect(await ipad.get('list_items', 'li2')).toEqual(await phone.get('list_items', 'li2'))
    expect(await ipad.changeLog()).toEqual([])
    expect(await phone.changeLog()).toEqual([])
  })

  it('concurrent edits: a push that races another device conflicts (serverRecordChanged) and both end with the higher stamp', async () => {
    const ck = new NativeBackedCloudKit()
    const { ipad, phone } = await makePair(ck)
    await ipad.update('lists', 'l1', { name: 'iPad name' })
    phone.clock = ipad.clock + 5_000
    await phone.update('lists', 'l1', { name: 'Phone name' })
    // The phone pushes between the iPad's pull and its push.
    let raced = false
    ck.onBefore(async (call) => {
      if (raced || call.method !== 'modifyAtomic' || call.user !== 'owner') return
      raced = true
      expect((await phone.sync()).kind).toBe('ok')
    })
    expect((await ipad.sync()).kind).toBe('ok')
    ck.onBefore(null)
    await syncUntilQuiet([phone, ipad])
    expect(ck.stats.serverRecordChanged).toBeGreaterThan(0)
    expect((await ipad.get('lists', 'l1'))?.name).toBe('Phone name')
    expect((await phone.get('lists', 'l1'))?.name).toBe('Phone name')
    expect(ck.rows(ownerZone('owner'))['lists:l1']).toMatchObject({ name: 'Phone name' })
  })

  it('delete on one device racing an edit on the other: the save answers unknownItem and the row is gone on both', async () => {
    const ck = new NativeBackedCloudKit()
    const { ipad, phone } = await makePair(ck)
    await ipad.remove('list_items', 'li1')
    await phone.update('list_items', 'li1', { text: 'Oat milk' })
    let raced = false
    ck.onBefore(async (call) => {
      if (raced || call.method !== 'modifyAtomic' || call.user !== 'parent2') return
      raced = true
      expect((await ipad.sync()).kind).toBe('ok')
    })
    expect((await phone.sync()).kind).toBe('ok')
    ck.onBefore(null)
    await syncUntilQuiet([phone, ipad])
    expect(ck.stats.unknownItem).toBeGreaterThan(0)
    expect(await ipad.get('list_items', 'li1')).toBeNull()
    expect(await phone.get('list_items', 'li1')).toBeNull()
    expect(ck.rowNames(ownerZone('owner'))).not.toContain('list_items:li1')
  })

  it('a push larger than CloudKit takes in one request is halved, in order, and every row arrives', async () => {
    const ck = new NativeBackedCloudKit()
    const { ipad, phone } = await makePair(ck)
    ck.requestLimit = 3
    for (let i = 0; i < 9; i++) await phone.insert('list_items', { id: `n${i}`, list_id: 'l1', text: `Item ${i}` })
    await phone.remove('list_items', 'li1')
    const from = ck.calls.length
    expect((await phone.sync()).kind).toBe('ok')
    const sent = sentNames(ck, 'parent2', from)
    expect(sent.every((names) => names.length <= 3)).toBe(true)
    expect(sent.flat().sort()).toEqual(['list_items:li1', ...Array.from({ length: 9 }, (_, i) => `list_items:n${i}`)].sort())
    expect((await ipad.sync()).kind).toBe('ok')
    expect((await ipad.all('list_items')).map((r) => r.id)).toEqual(Array.from({ length: 9 }, (_, i) => `n${i}`))
  })

  it('a halved push whose second half CloudKit refuses as a whole: the first half is acknowledged from the error, only the rest is sent again (R2-3)', async () => {
    const ck = new NativeBackedCloudKit()
    const { ipad, phone, zone } = await makePair(ck)
    ck.requestLimit = 2
    for (const id of ['n1', 'n2', 'n3', 'n4']) await phone.insert('list_items', { id, list_id: 'l1', text: id })
    let halves = 0
    ck.onAfter(async (c) => {
      if (c.user === 'parent2' && c.method === 'modifyAtomic' && ++halves === 1) ck.inject({ method: 'modifyAtomic', code: 'serviceUnavailable', user: 'parent2', retryAfterSeconds: 7 })
    })
    expect(await phone.sync()).toEqual({ kind: 'error', code: 'serviceUnavailable', retryAfterSeconds: 7 })
    ck.onAfter(null)
    expect(ck.rowNames(zone)).toEqual(expect.arrayContaining(['list_items:n1', 'list_items:n2']))
    expect((await phone.changeLog()).map((e) => e.row_id)).toEqual(['n3', 'n4'])
    expect(await phone.kv('sync.inflight')).toBeNull()
    const from = ck.calls.length
    expect((await phone.sync()).kind).toBe('ok')
    expect(sentNames(ck, 'parent2', from)).toEqual([['list_items:n3', 'list_items:n4']])
    expect(ck.stats.serverRecordChanged).toBe(0)
    expect((await ipad.sync()).kind).toBe('ok')
    expect((await ipad.all('list_items')).map((r) => r.id)).toEqual(['li1', 'n1', 'n2', 'n3', 'n4'])
  })

  it('a record CloudKit refuses for good is held back and the rest pushes in the same cycle', async () => {
    const ck = new NativeBackedCloudKit()
    const { ipad, phone } = await makePair(ck)
    await phone.insert('list_items', { id: 'bad', list_id: 'l1', text: 'x' })
    await phone.insert('list_items', { id: 'good', list_id: 'l1', text: 'y' })
    ck.inject({ method: 'modifyAtomic', code: 'invalidArguments', record: 'list_items:bad' })
    expect((await phone.sync()).kind).toBe('ok')
    expect(JSON.parse((await phone.kv('sync.heldBack')) ?? '{}')).toEqual({ 'list_items:bad': expect.objectContaining({ code: 'invalidArguments' }) })
    await ipad.sync()
    expect(await ipad.get('list_items', 'good')).not.toBeNull()
    expect(await ipad.get('list_items', 'bad')).toBeNull()
  })

  it('a per-record retryable failure stops the cycle with its retry time', async () => {
    const ck = new NativeBackedCloudKit()
    const { phone } = await makePair(ck)
    await phone.insert('list_items', { id: 'n1', list_id: 'l1', text: 'x' })
    ck.inject({ method: 'modifyAtomic', code: 'serviceUnavailable', record: 'list_items:n1', retryAfterSeconds: 30 })
    expect(await phone.sync()).toEqual({ kind: 'error', code: 'serviceUnavailable', retryAfterSeconds: 30 })
  })

  it('a whole-call rate limit carries its retry time to the engine', async () => {
    const ck = new NativeBackedCloudKit()
    const { phone } = await makePair(ck)
    ck.inject({ method: 'fetchDatabaseChanges', code: 'requestRateLimited', retryAfterSeconds: 42 })
    expect(await phone.sync()).toEqual({ kind: 'error', code: 'requestRateLimited', retryAfterSeconds: 42 })
  })

  it('an expired zone token reconciles; a removed participant turns sync off and keeps its data', async () => {
    const ck = new NativeBackedCloudKit()
    const { ipad, phone, zone } = await makePair(ck)
    await ipad.remove('list_items', 'li1')
    await ipad.sync()
    ck.expireTokens(zone)
    expect((await phone.sync()).kind).toBe('ok')
    expect(await phone.get('list_items', 'li1')).toBeNull()
    ck.removeParticipant(zone, 'parent2')
    const lists = await phone.all('lists')
    expect(await phone.sync()).toEqual({ kind: 'turned_off', notice: 'zone_gone' })
    expect(await phone.all('lists')).toEqual(lists)
  })
})

describe('File records (phase 5, section 9)', () => {
  const FILE = { kind: 'photo' as const, name: 'x1.jpg', bytes: 1234, stamp: '2026-12-23T10:00:00.000Z|dev-a' }

  it('saveFile sends one File record with its plain fields and the asset path, and answers saved, a conflict, or a refusal of that file', async () => {
    const saves: unknown[] = []
    let answer: NativeResult<unknown> = ok({ ok: true, changeTag: 't1', systemFields: 'sf1' })
    const { native } = nativeModule({
      saveFile: async (scope: NativeScope, zone: NativeZone, save: NativeSave, path: string | null) => {
        saves.push({ scope, zone, save, path })
        return answer as never
      },
    } as Partial<HouseholdSyncModule>)
    const t = new CloudKitTransport(native, 'shared')
    expect(await t.saveFile(ZONE, FILE, null, '/docs/photos/x1.jpg')).toEqual({ ok: true, changeTag: 't1', systemFields: 'sf1' })
    expect(saves).toEqual([
      {
        scope: 'shared',
        zone: ZONE,
        save: { name: 'file:photo:x1.jpg', type: 'File', fields: { kind: 'photo', name: 'x1.jpg', bytes: 1234, stamp: FILE.stamp }, systemFields: null },
        path: '/docs/photos/x1.jpg',
      },
    ])
    answer = ok({ ok: false, server: rec('file:photo:x1.jpg', { kind: 'photo', name: 'x1.jpg', bytes: 1234 }, 'File') })
    expect(await t.saveFile(ZONE, FILE, 'sf0', null)).toMatchObject({ ok: false, server: { name: 'file:photo:x1.jpg', type: 'File' } })
    for (const code of ['assetFileNotFound', 'unknownItem', 'invalidArguments', 'limitExceeded']) {
      answer = err(code)
      expect(await t.saveFile(ZONE, FILE, null, '/docs/photos/x1.jpg'), code).toEqual({ ok: false, code })
    }
    // A whole-call failure throws with the engine's code: iCloud storage full pauses pushes.
    answer = err('quotaExceeded')
    expect((await thrown(t.saveFile(ZONE, FILE, null, '/docs/photos/x1.jpg'))).code).toBe('quotaExceeded')
    answer = err('networkFailure')
    expect((await thrown(t.saveFile(ZONE, FILE, null, '/docs/photos/x1.jpg'))).code).toBe('responseLost')
  })

  it('downloadFile asks for one asset and its destination; a record gone or without an asset is that file\'s answer', async () => {
    const calls: unknown[] = []
    let answer: NativeResult<unknown> = ok({ bytes: 1234 })
    const { native } = nativeModule({
      downloadFile: async (scope: NativeScope, zone: NativeZone, name: string, dest: string) => {
        calls.push([scope, zone, name, dest])
        return answer as never
      },
    } as Partial<HouseholdSyncModule>)
    const t = new CloudKitTransport(native, 'private')
    expect(await t.downloadFile(ZONE, 'file:photo:x1.jpg', '/docs/photos/x1.jpg')).toEqual({ ok: true })
    expect(calls).toEqual([['private', ZONE, 'file:photo:x1.jpg', '/docs/photos/x1.jpg']])
    for (const code of ['unknownItem', 'assetNotAvailable', 'invalidArguments']) {
      answer = err(code)
      expect(await t.downloadFile(ZONE, 'file:photo:x1.jpg', '/docs/photos/x1.jpg'), code).toEqual({ ok: false, code })
    }
    answer = err('networkUnavailable')
    expect((await thrown(t.downloadFile(ZONE, 'file:photo:x1.jpg', '/docs/photos/x1.jpg'))).code).toBe('networkUnavailable')
    answer = ok({ nothing: true })
    expect((await thrown(t.downloadFile(ZONE, 'file:photo:x1.jpg', '/docs/photos/x1.jpg'))).code).toBe('internalError')
  })

  it('a module without the file calls (an older native build) fails the call as internalError, never silently', async () => {
    const { native } = nativeModule()
    const t = new CloudKitTransport(native, 'private')
    expect((await thrown(t.saveFile(ZONE, FILE, null, null))).code).toBe('internalError')
    expect((await thrown(t.downloadFile(ZONE, 'file:photo:x1.jpg', '/d/photos/x1.jpg'))).code).toBe('internalError')
  })
})
