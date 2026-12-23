/**
 * Unit tests of the pure parts of lib/sync: stamps (8.3), the codec and
 * record names (4.1, 8.1 step 3), the conflict rule (8.3), natural-key winners
 * and the push order (8.1 step 2, 8.5).
 */
import { describe, expect, it } from 'vitest'
import { encodeRow, holdBackReason, parseRecordName, readRowRecord, recordName, upgradeRow, utf8Bytes, MAX_ROW_DATA_BYTES, SYNC_SHAPE_VERSION } from './codec'
import { orderForPush, stronglyConnected } from './engine'
import { decide, keyWinner, localStamp, stickyDeletedAt } from './merge'
import { addMs, compareStamps, EPOCH_ISO, isStamp, makeStamp, nextStamp, stampTime } from './stamps'
import { isValidRecordName } from '../db/row-validator'
import type { BatchOp, RemoteRecord } from './types'

describe('stamps', () => {
  it('a stamp is <ISO-8601 UTC ms>|<device_id>', () => {
    expect(isStamp('2026-12-01T10:00:00.000Z|dev-a')).toBe(true)
    for (const bad of ['2026-12-01T10:00:00Z|dev', '2026-12-01T10:00:00.000Z', '2026-12-01T10:00:00.000Z|', '2026-12-01T10:00:00.000Z|a|b', 'x', 3]) {
      expect(isStamp(bad), String(bad)).toBe(false)
    }
    expect(stampTime(makeStamp('2026-12-01T10:00:00.000Z', 'd'))).toBe('2026-12-01T10:00:00.000Z')
  })

  it('time = max(updated_at, previous stamp time + 1 ms)', () => {
    expect(nextStamp('2026-12-01T10:00:00.000Z', null, 'd')).toBe('2026-12-01T10:00:00.000Z|d')
    expect(nextStamp('2026-12-01T10:00:00.000Z', '2026-12-01T09:00:00.000Z|x', 'd')).toBe('2026-12-01T10:00:00.000Z|d')
    // A clock behind the version the edit replaced: the edit still outranks it.
    expect(nextStamp('2026-12-01T09:50:00.000Z', '2026-12-01T10:00:00.000Z|x', 'd')).toBe('2026-12-01T10:00:00.001Z|d')
    expect(nextStamp('not a time', null, 'd')).toBe(`${EPOCH_ISO}|d`)
    expect(addMs('2026-12-31T23:59:59.999Z', 1)).toBe('2027-01-01T00:00:00.000Z')
  })

  it('stamps compare by time, then device_id', () => {
    expect(compareStamps('2026-12-01T10:00:00.001Z|a', '2026-12-01T10:00:00.000Z|z')).toBe(1)
    expect(compareStamps('2026-12-01T10:00:00.000Z|a', '2026-12-01T10:00:00.000Z|b')).toBe(-1)
    expect(compareStamps('2026-12-01T10:00:00.000Z|a', '2026-12-01T10:00:00.000Z|a')).toBe(0)
  })
})

describe('codec', () => {
  it('record names are <table>:<row id>; the first colon splits them', () => {
    expect(recordName('tasks', '6f1c')).toBe('tasks:6f1c')
    expect(parseRecordName('tasks:6f1c:x')).toEqual({ table: 'tasks', rowId: '6f1c:x' })
    expect(parseRecordName('meta')).toBeNull()
    expect(parseRecordName(':x')).toBeNull()
    expect(parseRecordName('x:')).toBeNull()
  })

  it('a valid CloudKit record name: printable ASCII, 1 to 255 characters, not starting with _', () => {
    expect(isValidRecordName('lists:abc')).toBe(true)
    expect(isValidRecordName('lists:' + 'a'.repeat(249))).toBe(true)
    expect(isValidRecordName('lists:' + 'a'.repeat(250))).toBe(false)
    expect(isValidRecordName('_lists:a')).toBe(false)
    expect(isValidRecordName('lists:é')).toBe(false)
    expect(isValidRecordName('lists:a\nb')).toBe(false)
    expect(isValidRecordName('')).toBe(false)
  })

  it('encodes the raw row as JSON with t, rid, shape and stamp; holds back bad names and oversized rows', () => {
    const fields = encodeRow('lists', { id: 'l1', name: 'A', is_default: 0 }, '2026-12-01T10:00:00.000Z|d')
    expect(fields).toEqual({ t: 'lists', rid: 'l1', shape: SYNC_SHAPE_VERSION, stamp: '2026-12-01T10:00:00.000Z|d', data: '{"id":"l1","name":"A","is_default":0}' })
    expect(holdBackReason('lists:l1', fields)).toBeNull()
    expect(holdBackReason('lists:é', fields)).toBe('badName')
    const big = encodeRow('recipes', { id: 'r', description: 'é'.repeat(MAX_ROW_DATA_BYTES / 2 + 1) }, 's|d')
    expect(holdBackReason('recipes:r', big)).toBe('tooLarge')
    expect(utf8Bytes('aé😀')).toBe(1 + 2 + 4)
  })

  it('reads a Row record, and names what is wrong with a damaged one (never its content)', () => {
    const rec = (fields: RemoteRecord['fields'], name = 'lists:l1'): RemoteRecord => ({ name, type: 'Row', changeTag: 't', systemFields: 's', fields })
    const ok = { t: 'lists', rid: 'l1', shape: 1, stamp: 'st', data: '{"id":"l1"}' }
    expect(readRowRecord(rec(ok))).toEqual({ table: 'lists', rowId: 'l1', shape: 1, stamp: 'st', data: { id: 'l1' } })
    expect(readRowRecord(rec({ ...ok, t: 'tasks' }))).toMatchObject({ error: 'the record fields do not match its name' })
    expect(readRowRecord(rec({ ...ok, shape: 0 }))).toMatchObject({ error: 'the record has no valid shape' })
    expect(readRowRecord(rec({ ...ok, data: '{secret' }))).toEqual({ error: 'the record data is not JSON', table: 'lists', rowId: 'l1' })
    expect(readRowRecord(rec(ok, 'nocolon'))).toMatchObject({ error: 'the record name is not <table>:<id>' })
  })

  it('upgrades a row step by step to the codec shape', () => {
    const codec = { shape: 3, upgrades: { 2: (_t: string, r: Record<string, unknown>) => ({ ...r, a: 1 }), 3: (_t: string, r: Record<string, unknown>) => ({ ...r, b: 2 }) } }
    expect(upgradeRow('lists', { id: 'x' }, 1, codec)).toEqual({ id: 'x', a: 1, b: 2 })
    expect(upgradeRow('lists', { id: 'x' }, 3, codec)).toEqual({ id: 'x' })
    expect(() => upgradeRow('lists', { id: 'x' }, 1, { shape: 2, upgrades: {} })).toThrow(/no sync row upgrade/)
  })
})

describe('the conflict rule', () => {
  const base = { deviceId: 'me', localExists: true, localMatches: true, localUpdatedAt: '2026-12-01T10:00:00.000Z' }
  const known = { changeTag: 'tag1', stamp: '2026-12-01T09:00:00.000Z|other', deleted: false }

  it('rule 1: own change tag; rule 2: own stamp; rule 3: nothing pending; delete wins', () => {
    expect(decide({ ...base, remote: { changeTag: 'tag1', stamp: 'x' }, known, pendingOp: 'U' })).toBe('own')
    const mine = localStamp(base.localUpdatedAt, known.stamp, 'me')
    expect(decide({ ...base, remote: { changeTag: 'tag2', stamp: mine }, known, pendingOp: 'U' })).toBe('ack_lost')
    // The same stamp on another version of the row (an edit made after an unacknowledged save, the clock
    // behind): not this save; the local edit is kept and pushed.
    expect(decide({ ...base, localMatches: false, remote: { changeTag: 'tag2', stamp: mine }, known, pendingOp: 'U' })).toBe('local_wins')
    expect(decide({ ...base, remote: { changeTag: 'tag2', stamp: '2026-12-01T08:00:00.000Z|z' }, known, pendingOp: null })).toBe('accept')
    expect(decide({ ...base, localExists: false, remote: { changeTag: 'tag2', stamp: '2026-12-02T00:00:00.000Z|z' }, known, pendingOp: 'D' })).toBe('local_delete')
    // A pending save of a row deleted here after the push collected it: the later delete is pushed (F6).
    expect(decide({ ...base, localExists: false, remote: { changeTag: 'tag2', stamp: '2026-12-02T00:00:00.000Z|z' }, known, pendingOp: 'U' })).toBe('local_delete')
  })

  it('rule 4: concurrent edits compare stamps, the device id breaking ties', () => {
    const at = (t: string, d: string) => ({ changeTag: 'tag2', stamp: `${t}|${d}` })
    expect(decide({ ...base, remote: at('2026-12-01T10:00:00.001Z', 'a'), known, pendingOp: 'U' })).toBe('remote_wins')
    expect(decide({ ...base, remote: at('2026-12-01T09:59:59.999Z', 'z'), known, pendingOp: 'U' })).toBe('local_wins')
    expect(decide({ ...base, remote: at('2026-12-01T10:00:00.000Z', 'mz'), known, pendingOp: 'U' })).toBe('remote_wins')
    expect(decide({ ...base, remote: at('2026-12-01T10:00:00.000Z', 'ma'), known, pendingOp: 'U' })).toBe('local_wins')
  })

  it("rule 4: R is a save this device sent and never saw acknowledged, and the row was edited since: the edit wins whatever the stamps say", () => {
    // The clock stepped back after the save: the pending edit's stamp is older than R's.
    const r = { changeTag: 'tag2', stamp: '2026-12-01T10:05:00.000Z|me' }
    expect(decide({ ...base, localMatches: false, remote: r, known, pendingOp: 'U', ownSend: true })).toBe('local_wins')
    // R names this device but this device never sent it (a clone restored from a backup of the device
    // that did): the ordinary comparison.
    expect(decide({ ...base, localMatches: false, remote: r, known, pendingOp: 'U', ownSend: false })).toBe('remote_wins')
    // The same R with the row unchanged is rule 2 or, with another stamp, the ordinary comparison.
    expect(decide({ ...base, remote: r, known, pendingOp: 'U', ownSend: true })).toBe('remote_wins')
    // Nothing pending: R is accepted; another device's R still compares stamps.
    expect(decide({ ...base, localMatches: false, remote: r, known, pendingOp: null, ownSend: true })).toBe('accept')
    expect(decide({ ...base, localMatches: false, remote: { ...r, stamp: '2026-12-01T10:05:00.000Z|mf' }, known, pendingOp: 'U', ownSend: true })).toBe('remote_wins')
  })

  it('natural-key winners (never a version stamp) and the sticky deleted_at', () => {
    const holders = [
      { id: 'b', createdAt: '2026-12-01T10:00:00.000Z' },
      { id: 'a', createdAt: '2026-12-01T09:00:00.000Z' },
      { id: 'c', createdAt: '2026-12-01T10:00:00.000Z' },
    ]
    expect(keyWinner('smaller_id', holders).id).toBe('a')
    expect(keyWinner('created_last', holders).id).toBe('b')
    // The same winner whatever order the holders come in.
    expect(keyWinner('created_last', [...holders].reverse()).id).toBe('b')
    expect(stickyDeletedAt(null, '2026-12-01T00:00:00.000Z')).toBe('2026-12-01T00:00:00.000Z')
    expect(stickyDeletedAt('2026-12-02T00:00:00.000Z', '2026-12-01T00:00:00.000Z')).toBeUndefined()
    expect(stickyDeletedAt(null, null)).toBeUndefined()
  })
})

describe('strongly connected components (the Replace movers order)', () => {
  it('dependencies first, cycles together, and a long chain without recursion', () => {
    const graph: Record<string, string[]> = { a: ['b'], b: ['c'], c: ['b'], d: [], e: ['a', 'd'] }
    expect(stronglyConnected(['e', 'a', 'b', 'c', 'd'], (n) => graph[n] ?? [])).toEqual([['b', 'c'], ['a'], ['d'], ['e']])
    const n = 50_000
    const chain = stronglyConnected(['n0'], (x) => {
      const i = Number(x.slice(1))
      return i + 1 < n ? [`n${i + 1}`] : []
    })
    expect(chain).toHaveLength(n)
    expect(chain[0]).toEqual([`n${n - 1}`])
    expect(chain[n - 1]).toEqual(['n0'])
  })
})

describe('the push order', () => {
  const save = (table: string, id: string, master: string | null = null) => ({
    table,
    id,
    child: master !== null,
    master: master === null ? null : `events:${master}`,
    op: { kind: 'save', name: `${table}:${id}` } as BatchOp,
  })
  const del = (table: string, id: string) => ({ table, id, child: false, op: { kind: 'delete', name: `${table}:${id}` } as BatchOp })

  it('saves in foreign-key order (series masters first), deletions children first, natural-key deletions ahead of their table\'s first save', () => {
    const ordered = orderForPush([
      del('lists', 'l9'),
      save('event_members', 'em2'),
      del('event_members', 'em1'),
      save('events', 'x1', 'e0'),
      save('events', 'e1'),
      del('list_items', 'li9'),
      save('pantry_items', 'p2'),
      del('pantry_items', 'p1'),
      save('households', 'h1'),
      del('events', 'e9'),
      save('meals', 'm2'),
      del('meals', 'm1'),
    ]).map((i) => `${i.op.kind === 'save' ? '+' : '-'}${i.op.name}`)
    expect(ordered).toEqual([
      '+households:h1',
      // An exception (whose master is not pending) goes ahead of the events deletions sent early (#286).
      '+events:x1',
      // meals: its own deletions and its cascade children's (events, event_members), children first.
      '-event_members:em1',
      '-events:e9',
      '-meals:m1',
      '+meals:m2',
      '+events:e1',
      '-pantry_items:p1',
      '+pantry_items:p2',
      '+event_members:em2',
      // Every other deletion after the saves, children first.
      '-list_items:li9',
      '-lists:l9',
    ])
  })

  it('a series split: the moved exceptions and their new master go ahead of the old master\'s deletion, masters first; other saves keep their place (#286)', () => {
    const ordered = orderForPush([
      del('events', 'S'),
      del('event_members', 'emS'),
      save('events', 'O2', 'N'),
      save('events', 'O1', 'N'),
      save('events', 'N'),
      save('events', 'plain'),
      save('events', 'X', 'other'),
      save('event_members', 'emO1'),
      save('meals', 'm1'),
      save('recipes', 'r1'),
    ]).map((i) => `${i.op.kind === 'save' ? '+' : '-'}${i.op.name}`)
    expect(ordered).toEqual([
      '+recipes:r1',
      '+events:N',
      '+events:O1',
      '+events:O2',
      '+events:X',
      '-event_members:emS',
      '-events:S',
      '+meals:m1',
      '+events:plain',
      '+event_members:emO1',
    ])
    // In a natural-key table, a record already in the cloud (it may move off its key) goes ahead of new rows.
    const saved = (table: string, id: string, systemFields: string | null) => ({ table, id, child: false, op: { kind: 'save', name: `${table}:${id}`, fields: {} as never, systemFields } as BatchOp })
    expect(orderForPush([saved('meals', 'a1', null), saved('meals', 'z1', 'sf'), saved('lists', 'b1', null), saved('lists', 'a9', 'sf')]).map((i) => i.op.name)).toEqual([
      'lists:a9',
      'lists:b1',
      'meals:z1',
      'meals:a1',
    ])
    // Without an events deletion sent early, nothing moves.
    expect(orderForPush([save('events', 'O1', 'N'), save('events', 'N'), save('events', 'plain'), del('lists', 'l1')]).map((i) => i.op.name)).toEqual([
      'events:N',
      'events:plain',
      'events:O1',
      'lists:l1',
    ])
  })

  it("a split that keeps the old series: every pending series master's save goes with the moves, ahead of the overrides, so the old series' end lands with them (R2-2)", () => {
    // S and T are already in the cloud (system fields), N is new: masters in the cloud go first (F1).
    const series = (id: string, systemFields: string | null) => ({ ...save('events', id), series: true, op: { kind: 'save', name: `events:${id}`, fields: {} as never, systemFields } as BatchOp })
    const ordered = orderForPush([
      del('events', 'X'),
      save('events', 'O', 'N'),
      series('S', 'sf'),
      series('N', null),
      series('T', 'sf'),
      save('events', 'plain'),
      save('meals', 'm1'),
    ]).map((i) => `${i.op.kind === 'save' ? '+' : '-'}${i.op.name}`)
    expect(ordered).toEqual(['+events:S', '+events:T', '+events:N', '+events:O', '-events:X', '+meals:m1', '+events:plain'])
  })

  it('a pending split without an events deletion: every pending series master and the moves form the same run, masters in the cloud first, reported as the moves (#314)', () => {
    const series = (id: string, systemFields: string | null) => ({ ...save('events', id), series: true, op: { kind: 'save', name: `events:${id}`, fields: {} as never, systemFields } as BatchOp })
    const items = [save('events', 'O', 'N'), series('S', 'sf'), series('N', null), series('T', 'sf'), save('events', 'plain'), save('meals', 'm1'), del('lists', 'l1')]
    let moves: readonly { op: BatchOp }[] = []
    const ordered = orderForPush(items, (run) => (moves = run), true).map((i) => i.op.name)
    expect(ordered).toEqual(['meals:m1', 'events:S', 'events:T', 'events:N', 'events:O', 'events:plain', 'lists:l1'])
    expect(moves.map((i) => i.op.name)).toEqual(['events:S', 'events:T', 'events:N', 'events:O'])
    // Without a split, the same saves keep the plain order and report no moves.
    moves = []
    expect(orderForPush(items, (run) => (moves = run)).map((i) => i.op.name)).toEqual(['meals:m1', 'events:S', 'events:T', 'events:plain', 'events:N', 'events:O', 'lists:l1'])
    expect(moves).toEqual([])
  })
})
