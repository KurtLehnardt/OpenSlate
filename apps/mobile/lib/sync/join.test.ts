/**
 * Join goes through the sync engine, not restore (docs/specs/household-sync.md
 * 12.4, 7.4): the synced tables are replaced, invalid records and orphans go
 * to quarantine and the join still completes, the PIN and every Keychain item
 * stay, and the busy lock and the join token keep erase, restore, cancel and
 * turn-off from racing it.
 */
import { describe, expect, it, vi } from 'vitest'
import { BACKUP_BUSY_TITLE, backupBusyMessage, currentBackupJob, endBackupJob, subscribeBackupJob, tryStartBackupJob } from '../backup/busy'
import { FakeCloudKit } from './testing/fake-cloudkit'
import { makeDevice, makePair, ownerZone, putRow, seedHousehold, setupHousehold, type SimDevice } from './testing/device'
import { cancelJoin, turnOffSync } from './state'

// The Keychain: the PIN and the Kroger connection live here, and sync never touches them.
const keychain = new Map<string, string>()
const keychainCalls: string[] = []
vi.mock('expo-secure-store', () => ({
  deleteItemAsync: async (k: string) => void (keychainCalls.push(`delete ${k}`), keychain.delete(k)),
  getItemAsync: async (k: string) => keychain.get(k) ?? null,
  setItemAsync: async (k: string, v: string) => void (keychainCalls.push(`set ${k}`), keychain.set(k, v)),
}))

const realLock = { tryStart: () => tryStartBackupJob('join'), end: () => endBackupJob('join') }

/** A phone that already has its own household, PIN and Kroger connection. */
async function phoneWithData(ck: FakeCloudKit, opts: Parameters<typeof makeDevice>[1]['engine'] = {}) {
  const phone = await makeDevice(ck, { name: 'phone', user: 'parent2', scope: 'shared', engine: opts })
  await phone.insert('households', { id: 'hp', name: 'Phone home', timezone: 'Europe/Paris' })
  await phone.insert('members', { id: 'mp', household_id: 'hp', name: 'Me', role: 'admin', color: '#00f' })
  await phone.insert('lists', { id: 'lp', household_id: 'hp', name: 'My list' })
  await phone.db.run(`INSERT INTO kv (key, value) VALUES ('onboarding_complete', '1'), ('current_member_id', 'mp')`)
  keychain.clear()
  keychainCalls.length = 0
  keychain.set('openslate.parental_pin_hash', 'pbkdf2-sha256$1$aa$bb')
  keychain.set('openslate.kroger_refresh_token', 'refresh')
  return phone
}

async function ownerReady(ck: FakeCloudKit, seed?: (d: SimDevice) => Promise<void>) {
  const ipad = await makeDevice(ck, { name: 'ipad', user: 'owner', scope: 'private' })
  await seedHousehold(ipad)
  if (seed) await seed(ipad)
  const zone = await setupHousehold(ck, ipad)
  ck.share(zone, 'parent2')
  return { ipad, zone }
}

const rows = async (d: SimDevice) => ({
  households: await d.all('households'),
  members: await d.all('members'),
  lists: await d.all('lists'),
  items: await d.all('list_items'),
  log: await d.changeLog(),
  kv: await d.db.all(`SELECT key, value FROM kv WHERE key <> 'device_id' ORDER BY key`),
})

describe('join', () => {
  it('on a device with data: the synced tables are replaced; Keychain kept; current_member_id cleared; only fold entries in change_log; sync_records filled', async () => {
    const ck = new FakeCloudKit()
    const { ipad, zone } = await ownerReady(ck)
    // Two pantry rows in the zone that this build folds (another device made them before it pulled).
    const stamp = '2026-12-01T11:00:00.000Z|other'
    putRow(ck, zone, 'pantry_items', await ipad.fullRow('pantry_items', { id: 'pa', household_id: 'h1', name: 'Rice', name_key: 'rice', quantity: '1' }), stamp)
    putRow(ck, zone, 'pantry_items', await ipad.fullRow('pantry_items', { id: 'pb', household_id: 'h1', name: 'rice', name_key: 'rice-old', quantity: '2' }), stamp)
    const phone = await phoneWithData(ck)
    expect(await phone.engine.join(zone)).toEqual({ kind: 'joined', quarantined: 0 })
    expect(await phone.all('households')).toEqual(await ipad.all('households'))
    expect(await phone.all('members')).toEqual(await ipad.all('members'))
    expect(await phone.all('lists')).toEqual(await ipad.all('lists'))
    expect(await phone.get('lists', 'lp')).toBeNull()
    expect(await phone.kv('current_member_id')).toBeNull()
    expect(await phone.kv('onboarding_complete')).toBe('1')
    expect(await phone.kv('sync.enabled')).toBe('1')
    expect(await phone.kv('sync.join')).toBeNull()
    // Only the fold's entries: the loser's deletion and the survivor written with the merged amount.
    expect(await phone.changeLog()).toEqual([
      { table_name: 'pantry_items', row_id: 'pb', op: 'D' },
      { table_name: 'pantry_items', row_id: 'pa', op: 'I' },
    ])
    expect((await phone.get('pantry_items', 'pa'))?.quantity).toBe('3')
    const known = (await phone.db.get<{ n: number }>('SELECT count(*) AS n FROM sync_records WHERE deleted = 0'))!.n
    expect(known).toBe(ck.rowNames(zone).length - 1) // every record but the folded loser
    expect(keychain.get('openslate.parental_pin_hash')).toBe('pbkdf2-sha256$1$aa$bb')
    expect(keychain.get('openslate.kroger_refresh_token')).toBe('refresh')
    expect(keychainCalls).toEqual([])
    // The fold reaches the cloud with the next cycle.
    await phone.sync()
    expect(ck.rowNames(zone)).not.toContain('pantry_items:pb')
  })

  it('with one invalid row and one orphan in the zone: the join completes, the invalid row is quarantined and reported, the orphan is deleted, the rest applies', async () => {
    const ck = new FakeCloudKit()
    const { ipad, zone } = await ownerReady(ck)
    const stamp = '2026-12-01T11:00:00.000Z|other'
    putRow(ck, zone, 'members', { ...(await ipad.fullRow('members', { id: 'm9', household_id: 'h1', name: 'X', color: '#000' })), role: 'boss' }, stamp)
    putRow(ck, zone, 'list_items', await ipad.fullRow('list_items', { id: 'li9', list_id: 'l404', text: 'Orphan' }), stamp)
    const phone = await phoneWithData(ck)
    expect(await phone.engine.join(zone)).toEqual({ kind: 'joined', quarantined: 1 })
    expect((await phone.quarantine()).map((q) => [q.record_name, q.reason])).toEqual([['members:m9', 'invalid']])
    expect(JSON.parse((await phone.kv('sync.status'))!)).toMatchObject({ quarantined: 1 })
    expect((await phone.all('list_items')).map((r) => r.id)).toEqual(['li1'])
    expect((await phone.all('members')).map((r) => r.id)).toEqual(['m1', 'm2'])
    // The whole zone has no list l404: it was deleted (the push never sends a child before
    // its parent), so the orphan rule applies (8.4, #291) and its deletion is pushed.
    expect(await phone.changeLog()).toEqual([{ table_name: 'list_items', row_id: 'li9', op: 'D' }])
    expect((await phone.sync()).kind).toBe('ok')
    expect(ck.rowNames(zone)).not.toContain('list_items:li9')
  })

  it('a households record that fails here (a timezone this iOS does not know) refuses the join before any local change', async () => {
    const ck = new FakeCloudKit()
    const { zone } = await ownerReady(ck)
    const phone = await phoneWithData(ck, {
      extraValidate: (t, row) => (t === 'households' && row.timezone === 'America/New_York' ? 'the household timezone is not a valid timezone' : null),
    })
    const before = await rows(phone)
    expect(await phone.engine.join(zone)).toEqual({ kind: 'household_invalid', detail: 'the household timezone is not a valid timezone' })
    expect(await rows(phone)).toEqual(before)
  })

  it('a zone that is not ready (an upload still running) is refused', async () => {
    const ck = new FakeCloudKit()
    const ipad = await makeDevice(ck, { name: 'ipad', user: 'owner', scope: 'private' })
    await seedHousehold(ipad)
    await ipad.engine.turnOn()
    ck.share(ownerZone('owner'), 'parent2')
    const phone = await phoneWithData(ck)
    const before = await rows(phone)
    expect(await phone.engine.join(ownerZone('owner'))).toEqual({ kind: 'not_ready' })
    expect(await rows(phone)).toEqual(before)
  })

  it('re-joining the same household takes albums and media from iCloud like every synced table (phase 5), and keeps the PIN and current_member_id', async () => {
    const ck = new FakeCloudKit()
    keychain.set('openslate.parental_pin_hash', 'pin')
    const { phone, zone } = await makePair(ck)
    await phone.insert('albums', { id: 'a1', household_id: 'h1', title: 'Summer' })
    await phone.insert('media', { id: 'x1', household_id: 'h1', album_id: 'a1', file_name: 'x1.jpg' })
    expect((await phone.sync()).kind).toBe('ok')
    // An album added while sync is off never reached iCloud: the join replaces it (Turn on warned about it, 11.2).
    await turnOffSync(phone.db)
    await phone.insert('albums', { id: 'a2', household_id: 'h1', title: 'Not sent' })
    await phone.db.run(`INSERT INTO kv (key, value) VALUES ('current_member_id', 'm2')`)
    expect(await phone.engine.join(zone)).toMatchObject({ kind: 'joined' })
    expect((await phone.all('albums')).map((r) => r.id)).toEqual(['a1'])
    expect((await phone.all('media')).map((r) => r.id)).toEqual(['x1'])
    expect(await phone.kv('current_member_id')).toBe('m2')
    expect(keychain.get('openslate.parental_pin_hash')).toBe('pin')
    expect(await phone.changeLog()).toEqual([])
  })

  it('a zone with a second households record: only the one Meta names is applied, the other is quarantined and reported', async () => {
    const ck = new FakeCloudKit()
    const { ipad, zone } = await ownerReady(ck)
    putRow(ck, zone, 'households', { ...(await ipad.get('households', 'h1')), id: 'h2', name: 'Imposter' }, '2026-12-02T00:00:00.000Z|x')
    const phone = await phoneWithData(ck)
    expect(await phone.engine.join(zone)).toEqual({ kind: 'joined', quarantined: 1 })
    expect((await phone.all('households')).map((r) => r.id)).toEqual(['h1'])
    expect(await phone.quarantine()).toEqual([
      { record_name: 'households:h2', reason: 'invalid', detail: 'it is another household than the one shared' },
    ])
  })
})

describe('races with the join', () => {
  it('erase and restore are refused with "Please wait" while the join runs (busy lock)', async () => {
    const ck = new FakeCloudKit()
    const { zone } = await ownerReady(ck)
    const phone = await phoneWithData(ck, { joinLock: realLock })
    const seen: unknown[] = []
    ck.onBefore(() => {
      if (seen.length > 0) return
      seen.push(currentBackupJob(), tryStartBackupJob('erase'), tryStartBackupJob('restore'), BACKUP_BUSY_TITLE, backupBusyMessage('join'))
    })
    expect(await phone.engine.join(zone)).toMatchObject({ kind: 'joined' })
    ck.onBefore(null)
    expect(seen).toEqual(['join', false, false, 'Please wait', 'Joining a household is still running. Try again when it has finished.'])
    expect(currentBackupJob()).toBeNull()
  })

  it('says that the data was replaced after the commit, still under the lock, and in no other case (smart-home.md 5.2)', async () => {
    const ck = new FakeCloudKit()
    const { zone } = await ownerReady(ck)
    const seen: unknown[] = []
    let phone = await phoneWithData(ck, { joinLock: realLock })
    const lockEnds: number[] = []
    const stop = subscribeBackupJob(() => void (currentBackupJob() === null && lockEnds.push(seen.length)))
    const onReplaced = vi.fn(() => void seen.push(currentBackupJob()))
    expect(await phone.engine.join(zone, { onReplaced })).toMatchObject({ kind: 'joined' })
    expect(seen).toEqual(['join'])
    expect(lockEnds).toEqual([1])
    stop()

    onReplaced.mockClear()
    phone = await phoneWithData(ck, { joinLock: realLock })
    expect(await phone.engine.join(zone, { onReplaced, expectNoHousehold: true })).toEqual({ kind: 'household_here' })
    ck.onBefore(async () => {
      await cancelJoin(phone.db)
    })
    expect(await phone.engine.join(zone, { onReplaced })).toEqual({ kind: 'cancelled' })
    ck.onBefore(null)
    const tx = phone.db.tx
    phone.db.tx = async (fn) => tx(async (t) => (await fn(t), Promise.reject(new Error('disk full'))))
    await expect(phone.engine.join(zone, { onReplaced })).rejects.toThrow('disk full')
    phone.db.tx = tx
    expect((await phone.all('households')).map((r) => r.id)).toEqual(['hp'])
    expect(onReplaced).not.toHaveBeenCalled()
  })

  it('a second join cannot start while one runs', async () => {
    const ck = new FakeCloudKit()
    const { zone } = await ownerReady(ck)
    const phone = await phoneWithData(ck, { joinLock: realLock })
    let second: unknown = null
    ck.onBefore(async () => {
      if (second === null) second = await phone.engine.join(zone)
    })
    expect(await phone.engine.join(zone)).toMatchObject({ kind: 'joined' })
    ck.onBefore(null)
    expect(second).toEqual({ kind: 'busy' })
  })

  for (const action of ['Cancel', 'Turn off'] as const) {
    it(`${action} during the join's zone fetch: the join's transaction sees the changed token and writes nothing`, async () => {
      const ck = new FakeCloudKit()
      const { zone } = await ownerReady(ck)
      const phone = await phoneWithData(ck)
      const before = await rows(phone)
      ck.onBefore(async (call) => {
        if (call.method === 'fetchChanges') {
          if (action === 'Cancel') await cancelJoin(phone.db)
          else await turnOffSync(phone.db)
        }
      })
      expect(await phone.engine.join(zone)).toEqual({ kind: 'cancelled' })
      ck.onBefore(null)
      expect(await rows(phone)).toEqual(before)
    })
  }
})
