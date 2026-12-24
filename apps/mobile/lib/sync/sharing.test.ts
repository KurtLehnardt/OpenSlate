/**
 * Inviting and joining across Apple IDs (docs/specs/household-sync.md 7.3, 7.4, 7.6,
 * 11.1, 16.2; phase 4, #280), through the real runtime against FakeCloudKit: the owner
 * invites with a share that is never public, the invited parent's device holds a tapped
 * or pasted invitation and accepts it only after the person confirms, the join installs
 * the household through the engine (an invalid row and an orphan in the zone included),
 * and leave, remove and stop sharing each turn sync off on the invited device while its
 * data stays. Sync off still calls no transport method.
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createBus } from '../db/bus'
import { FakeCloudKit } from './testing/fake-cloudkit'
import { makeDevice, putRow, seedHousehold, type SimDevice } from './testing/device'
import { createSyncRuntime, parseInvitationLink, type DeviceMarker, type SyncRuntime } from './runtime'
import { SharingError, type Invitation, type ZoneRef } from './types'

vi.mock('expo-secure-store', () => ({
  deleteItemAsync: async () => undefined,
  getItemAsync: async () => null,
  setItemAsync: async () => undefined,
}))

const settle = async (rounds = 6) => {
  for (let i = 0; i < rounds; i++) await new Promise((r) => setTimeout(r, 0))
}

function fakeAppState() {
  const listeners = new Set<(active: boolean) => void>()
  return {
    isActive: () => true,
    subscribe(fn: (active: boolean) => void) {
      listeners.add(fn)
      return () => void listeners.delete(fn)
    },
    set(next: boolean) {
      for (const fn of [...listeners]) fn(next)
    },
  }
}

const runtimes: SyncRuntime[] = []
afterEach(() => {
  for (const rt of runtimes.splice(0)) rt.stop()
})

/** The real runtime for a simulated device, with the fake's transport and sharing for its Apple ID; timers never fire by themselves. */
function runtimeFor(ck: FakeCloudKit, d: SimDevice) {
  const app = fakeAppState()
  const bus = createBus()
  let marker: string | null = d.deviceId
  const keychain: DeviceMarker = { read: async () => marker, write: async (v) => void (marker = v) }
  const errors: unknown[] = []
  /** The app's locks (a backup, restore, erase, join or photo import): none unless a test takes one. */
  const lock = { held: () => false }
  const rt = createSyncRuntime({
    db: d.db,
    transport: (scope) => ck.transport(d.user, scope),
    sharing: ck.sharing(d.user),
    marker: keychain,
    build: d.build,
    osVersion: d.osVersion,
    appState: app,
    bus,
    emit: bus.emit,
    emitAll: bus.emitAll,
    isBlocked: () => lock.held(),
    isDimmed: () => false,
    now: () => new Date(d.clock),
    setTimer: () => 0,
    clearTimer: () => undefined,
    onError: (err) => errors.push(err),
  })
  runtimes.push(rt)
  return { rt, app, bus, errors, lock }
}

/** The owner's wall iPad: the seed household, sync on and the first upload finished, through the runtime. */
async function ownerOnline(ck: FakeCloudKit, seed?: (d: SimDevice) => Promise<void>) {
  const ipad = await makeDevice(ck, { name: 'ipad', user: 'owner', scope: 'private' })
  await seedHousehold(ipad)
  if (seed) await seed(ipad)
  const owner = runtimeFor(ck, ipad)
  await owner.rt.start()
  expect(await owner.rt.turnOn()).toEqual({ kind: 'uploading', mode: 'first' })
  for (let i = 0; i < 10 && (await ipad.kv('sync.upload')); i++) await owner.rt.syncNow()
  expect(await ipad.kv('sync.upload')).toBeNull()
  const zone = JSON.parse((await ipad.kv('sync.zone'))!) as ZoneRef & { scope: string }
  return { ipad, owner, zone: { zoneName: zone.zoneName, ownerName: zone.ownerName } }
}

/** The second parent's iPhone, another Apple ID: a fresh install (no household) unless `withData`. */
async function invitedPhone(ck: FakeCloudKit, user = 'parent2', withData = false) {
  const phone = await makeDevice(ck, { name: `phone-${user}`, user, scope: 'shared', start: '2026-12-01T10:00:00.500Z' })
  if (withData) {
    await phone.insert('households', { id: 'hp', name: 'Phone home', timezone: 'Europe/Paris' })
    await phone.insert('members', { id: 'mp', household_id: 'hp', name: 'Me', role: 'admin', color: '#00f' })
    await phone.insert('lists', { id: 'lp', household_id: 'hp', name: 'My list' })
    await phone.db.run(`INSERT INTO kv (key, value) VALUES ('onboarding_complete', '1'), ('current_member_id', 'mp')`)
  }
  const h = runtimeFor(ck, phone)
  await h.rt.start()
  return { phone, ...h }
}

/** The owner adds `user` in Apple's sharing sheet. */
async function inviteBySheet(ck: FakeCloudKit, owner: SyncRuntime, user: string) {
  ck.onShareSheet = (ref) => ck.invite(ref, user)
  const r = await owner.invite(null)
  ck.onShareSheet = null
  return r
}

const acceptCalls = (ck: FakeCloudKit, user: string) => ck.sharingCalls.filter((c) => c.method === 'acceptInvitation' && c.user === user).length

describe('invite and join across Apple IDs (7.3, 7.4)', () => {
  it('the owner invites through the sheet with a share that is never public; the tapped link is held, nothing is accepted before the person confirms; the join installs the household, an invalid row quarantined and an orphan deleted; edits then go both ways', async () => {
    const ck = new FakeCloudKit()
    const { ipad, owner, zone } = await ownerOnline(ck)
    // Another device of this build wrote an invalid member and an orphan item (its list is gone) into the zone.
    const stamp = '2026-12-01T11:00:00.000Z|other'
    putRow(ck, zone, 'members', { ...(await ipad.fullRow('members', { id: 'm9', household_id: 'h1', name: 'X', color: '#000' })), role: 'boss' }, stamp)
    putRow(ck, zone, 'list_items', await ipad.fullRow('list_items', { id: 'li9', list_id: 'l404', text: 'Orphan' }), stamp)

    expect(await owner.rt.people()).toEqual([])
    expect(await inviteBySheet(ck, owner.rt, 'parent2')).toEqual({ kind: 'done', changed: true, publicReset: false })
    const share = ck.shareOf(zone)!
    expect(share).toMatchObject({ title: 'Home', publicPermission: 'none' })
    expect(await owner.rt.people()).toEqual([
      { id: 'owner', name: 'owner', owner: true, status: 'joined', me: true },
      { id: 'parent2', name: 'parent2', owner: false, status: 'invited', me: false },
    ])

    const { phone, rt } = await invitedPhone(ck)
    const offered: (Invitation | null)[] = []
    rt.onInvitation((inv) => offered.push(inv))
    // She taps the link while OpenSlate runs: the module wakes the runtime, which takes it from the slot.
    ck.tapLink('parent2', share.url)
    await settle()
    const inv = rt.invitation()!
    expect(inv).toMatchObject({ title: 'Home', ownerName: 'owner (iCloud)', url: share.url, zone, isOwner: false })
    expect(offered).toEqual([inv])
    // Nothing accepted, nothing written yet: only the question is shown.
    expect(acceptCalls(ck, 'parent2')).toBe(0)
    expect(ck.zone(zone)!.participants.has('parent2')).toBe(false)
    expect(await phone.kv('sync.enabled')).toBeNull()
    expect(await rt.joinPreview(null)).toMatchObject({ hasHousehold: false, pending: 0 })

    expect(await rt.joinInvitation(inv)).toEqual({ kind: 'joined', quarantined: 1 })
    expect(acceptCalls(ck, 'parent2')).toBe(1)
    expect(rt.invitation()).toBeNull()
    expect(offered.at(-1)).toBeNull()
    expect(JSON.parse((await phone.kv('sync.zone'))!)).toEqual({ scope: 'shared', ...zone })
    expect(await phone.kv('onboarding_complete')).toBe('1')
    expect((await phone.all('households')).map((r) => r.id)).toEqual(['h1'])
    expect((await phone.quarantine()).map((q) => [q.record_name, q.reason])).toEqual([['members:m9', 'invalid']])
    expect((await phone.all('list_items')).map((r) => r.id)).toEqual(['li1'])
    // The orphan's deletion is pushed by the first cycle.
    expect(await phone.changeLog()).toEqual([{ table_name: 'list_items', row_id: 'li9', op: 'D' }])
    expect((await rt.syncNow())?.kind).toBe('ok')
    expect(ck.rowNames(zone)).not.toContain('list_items:li9')
    expect((await owner.rt.people())?.find((p) => p.id === 'parent2')?.status).toBe('joined')

    // A grocery item added on the phone reaches the iPad, and an event added on the iPad reaches the phone.
    await phone.insert('list_items', { id: 'li2', list_id: 'l1', text: 'Eggs' })
    expect((await rt.syncNow())?.kind).toBe('ok')
    expect((await owner.rt.syncNow())?.kind).toBe('ok')
    expect(await ipad.get('list_items', 'li2')).toEqual(await phone.get('list_items', 'li2'))
    await ipad.insert('tasks', { id: 't2', household_id: 'h1', title: 'Bins', star_value: 1 })
    expect((await owner.rt.syncNow())?.kind).toBe('ok')
    expect((await rt.syncNow())?.kind).toBe('ok')
    expect(await phone.get('tasks', 't2')).toEqual(await ipad.get('tasks', 't2'))
  })

  it('a link that launched the app is taken from the slot at start, and again on a return to the foreground', async () => {
    const ck = new FakeCloudKit()
    const { owner, zone } = await ownerOnline(ck)
    await inviteBySheet(ck, owner.rt, 'parent2')
    const url = ck.shareOf(zone)!.url
    ck.tapLink('parent2', url)
    const { rt, app } = await invitedPhone(ck)
    await settle()
    expect(rt.invitation()?.url).toBe(url)

    // Cancel forgets it; a link tapped while the app was in the background comes back on the return.
    rt.dismissInvitation()
    expect(rt.invitation()).toBeNull()
    app.set(false)
    ck.tapLink('parent2', url)
    app.set(true)
    await settle()
    expect(rt.invitation()?.url).toBe(url)
  })

  it('the paste-link fallback: the link is found in pasted text, resolved and held; anything else is refused before any call', async () => {
    const ck = new FakeCloudKit()
    const { owner, zone } = await ownerOnline(ck)
    // A share link looks like this; the fake's are its own.
    expect(parseInvitationLink('Join us! https://www.icloud.com/share/0aBc_9#Home, thanks')).toBe('https://www.icloud.com/share/0aBc_9#Home')
    expect(parseInvitationLink('https://icloud.com/share/x).')).toBe('https://icloud.com/share/x')
    expect(parseInvitationLink('https://example.com/share/x')).toBeNull()

    await inviteBySheet(ck, owner.rt, 'parent2')
    const url = ck.shareOf(zone)!.url
    const { rt } = await invitedPhone(ck)
    // The fake's links are not iCloud addresses, so resolve the link as the module would see it.
    await expect(rt.resolveInvitationLink('hello')).rejects.toMatchObject({ code: 'invalidLink' })
    expect(ck.sharingCalls.filter((c) => c.method === 'fetchInvitation')).toHaveLength(0)
    const sharing = ck.sharing('parent2')
    const inv = await sharing.fetchInvitation(url)
    expect(inv).toMatchObject({ title: 'Home', zone, isOwner: false })

    // Someone who was not added cannot open the link: the share is never public.
    await expect(ck.sharing('stranger').fetchInvitation(url)).rejects.toMatchObject({ code: 'unknownItem' })
    expect(ck.zone(zone)!.participants.has('stranger')).toBe(false)
  })

  it("the owner's own link is the owner's household: nothing is accepted and nothing changes", async () => {
    const ck = new FakeCloudKit()
    const { ipad, owner, zone } = await ownerOnline(ck)
    await inviteBySheet(ck, owner.rt, 'parent2')
    ck.tapLink('owner', ck.shareOf(zone)!.url)
    await owner.rt.checkInvitations()
    const inv = owner.rt.invitation()!
    expect(inv.isOwner).toBe(true)
    const before = await ipad.db.all(`SELECT key, value FROM kv ORDER BY key`)
    expect(await owner.rt.joinInvitation(inv)).toEqual({ kind: 'own_household' })
    expect(acceptCalls(ck, 'owner')).toBe(0)
    expect(await ipad.db.all(`SELECT key, value FROM kv ORDER BY key`)).toEqual(before)
  })

  it('a phone with its own household: the question counts what it loses; the join replaces the synced tables', async () => {
    const ck = new FakeCloudKit()
    const { owner, zone } = await ownerOnline(ck)
    await inviteBySheet(ck, owner.rt, 'parent2')
    const { phone, rt } = await invitedPhone(ck, 'parent2', true)
    ck.tapLink('parent2', ck.shareOf(zone)!.url)
    await rt.checkInvitations()
    expect(await rt.joinPreview(null)).toMatchObject({ hasHousehold: true, sameHousehold: false })
    expect(await rt.joinInvitation(rt.invitation()!)).toEqual({ kind: 'joined', quarantined: 0 })
    expect((await phone.all('households')).map((r) => r.id)).toEqual(['h1'])
    expect(await phone.get('lists', 'lp')).toBeNull()
    expect(await phone.kv('current_member_id')).toBeNull()
  })

  it('accepted while the household is not ready: nothing local changes, and the retry joins without accepting again', async () => {
    const ck = new FakeCloudKit()
    const { ipad, owner, zone } = await ownerOnline(ck)
    await inviteBySheet(ck, owner.rt, 'parent2')
    // Another device of the owner starts a Replace: Meta is not ready while it runs.
    const meta = ck.record(zone, 'meta')!
    ck.put(zone, 'meta', 'Meta', { ...meta.fields, ready: 0 })
    const { phone, rt } = await invitedPhone(ck, 'parent2', true)
    ck.tapLink('parent2', ck.shareOf(zone)!.url)
    const inv = (await rt.checkInvitations())!
    expect(await rt.joinInvitation(inv)).toEqual({ kind: 'not_ready' })
    expect((await phone.all('households')).map((r) => r.id)).toEqual(['hp'])
    expect(await phone.kv('sync.enabled')).toBeNull()
    expect(acceptCalls(ck, 'parent2')).toBe(1)
    ck.put(zone, 'meta', 'Meta', { ...meta.fields, ready: 1 })
    expect(await rt.joinInvitation(inv)).toMatchObject({ kind: 'joined' })
    expect(acceptCalls(ck, 'parent2')).toBe(1)
    expect((await phone.all('households')).map((r) => r.id)).toEqual(['h1'])
    expect(await ipad.kv('sync.enabled')).toBe('1')
  })

  it('a device that iCloud must verify (participantMayNeedVerification) opens the link again: accepted again, it syncs, nothing re-joined', async () => {
    const ck = new FakeCloudKit()
    const { owner, zone } = await ownerOnline(ck)
    await inviteBySheet(ck, owner.rt, 'parent2')
    const { phone, rt } = await invitedPhone(ck)
    ck.tapLink('parent2', ck.shareOf(zone)!.url)
    expect(await rt.joinInvitation((await rt.checkInvitations())!)).toMatchObject({ kind: 'joined' })
    const epoch = await phone.kv('sync.epoch')
    // The run the join started, first.
    expect((await rt.syncNow())?.kind).toBe('ok')
    ck.inject({ method: 'fetchDatabaseChanges', code: 'participantMayNeedVerification', user: 'parent2' })
    expect(await rt.syncNow()).toEqual({ kind: 'paused', reason: 'needs_verification' })
    ck.tapLink('parent2', ck.shareOf(zone)!.url)
    const again = (await rt.checkInvitations())!
    // The sheet's automatic path (no question): it may only accept again (#335 B2).
    expect(await rt.joinInvitation(again, { onlyRejoin: true })).toEqual({ kind: 'already_joined' })
    expect(acceptCalls(ck, 'parent2')).toBe(2)
    await settle()
    expect(await phone.kv('sync.epoch')).toBe(epoch)
    expect((await rt.syncNow())?.kind).toBe('ok')
    expect(JSON.parse((await phone.kv('sync.status'))!).paused).toBeNull()
  })
})

describe('leave, remove and stop sharing (11.1)', () => {
  async function joinedPair() {
    const ck = new FakeCloudKit()
    const { ipad, owner, zone } = await ownerOnline(ck)
    await inviteBySheet(ck, owner.rt, 'parent2')
    const p = await invitedPhone(ck)
    ck.tapLink('parent2', ck.shareOf(zone)!.url)
    expect(await p.rt.joinInvitation((await p.rt.checkInvitations())!)).toMatchObject({ kind: 'joined' })
    expect((await p.rt.syncNow())?.kind).toBe('ok')
    return { ck, ipad, owner, zone, ...p }
  }

  const syncKeys = async (d: SimDevice) => (await d.db.all<{ key: string }>(`SELECT key FROM kv WHERE key LIKE 'sync.%' ORDER BY key`)).map((r) => r.key)

  it('leave: the participant leaves the share, sync turns off on that device and its data stays; the owner keeps syncing', async () => {
    const { ck, ipad, owner, zone, phone, rt } = await joinedPair()
    const lists = await phone.all('lists')
    expect(await owner.rt.leave()).toBe('not_participant')
    expect(await rt.leave()).toBe('left')
    expect(ck.zone(zone)!.participants.has('parent2')).toBe(false)
    expect(await syncKeys(phone)).toEqual([])
    expect(await phone.all('lists')).toEqual(lists)
    expect((await rt.view()).enabled).toBe(false)
    expect(await rt.syncNow()).toBeNull()
    expect((await owner.rt.people())?.map((p) => p.id)).toEqual(['owner'])
    await ipad.insert('list_items', { id: 'li3', list_id: 'l1', text: 'Bread' })
    expect((await owner.rt.syncNow())?.kind).toBe('ok')
    expect(await phone.get('list_items', 'li3')).toBeNull()
  })

  it('leaving when the owner already removed this device counts as left', async () => {
    const { ck, zone, phone, rt } = await joinedPair()
    ck.removeParticipant(zone, 'parent2')
    expect(await rt.leave()).toBe('left')
    expect(await syncKeys(phone)).toEqual([])
  })

  it('remove: the owner removes the participant; that device turns sync off with a notice at its next sync and keeps its data', async () => {
    const { ipad, owner, phone, rt } = await joinedPair()
    expect(await rt.removePerson('owner')).toEqual({ kind: 'not_owner' })
    expect(await owner.rt.removePerson('parent2')).toEqual({ kind: 'removed' })
    expect((await owner.rt.people())?.map((p) => p.id)).toEqual(['owner'])
    const lists = await phone.all('lists')
    expect(await rt.syncNow()).toEqual({ kind: 'turned_off', notice: 'zone_gone' })
    expect((await rt.view()).status.notice).toBe('zone_gone')
    expect(await phone.all('lists')).toEqual(lists)
    expect((await syncKeys(phone)).filter((k) => k !== 'sync.status')).toEqual([])
    // The owner goes on syncing; the removed phone gets nothing more.
    await ipad.insert('list_items', { id: 'li4', list_id: 'l1', text: 'Jam' })
    expect((await owner.rt.syncNow())?.kind).toBe('ok')
    expect(await phone.get('list_items', 'li4')).toBeNull()
  })

  it('stop sharing: every participant turns sync off with a notice and keeps its data; the owner keeps syncing and can invite again', async () => {
    const { ck, ipad, owner, zone, phone, rt } = await joinedPair()
    const second = await invitedPhone(ck, 'parent3')
    await inviteBySheet(ck, owner.rt, 'parent3')
    ck.tapLink('parent3', ck.shareOf(zone)!.url)
    expect(await second.rt.joinInvitation((await second.rt.checkInvitations())!)).toMatchObject({ kind: 'joined' })
    expect((await second.rt.syncNow())?.kind).toBe('ok')

    const oldUrl = ck.shareOf(zone)!.url
    expect(await rt.stopSharing()).toEqual({ kind: 'not_owner' })
    expect(await owner.rt.stopSharing()).toEqual({ kind: 'stopped' })
    expect(ck.shareOf(zone)).toBeNull()
    expect(await owner.rt.people()).toEqual([])
    for (const p of [{ d: phone, r: rt }, { d: second.phone, r: second.rt }]) {
      const items = await p.d.all('list_items')
      expect(await p.r.syncNow()).toEqual({ kind: 'turned_off', notice: 'zone_gone' })
      expect(await p.d.all('list_items')).toEqual(items)
    }
    await ipad.insert('list_items', { id: 'li5', list_id: 'l1', text: 'Tea' })
    expect((await owner.rt.syncNow())?.kind).toBe('ok')
    expect(await ipad.kv('sync.enabled')).toBe('1')
    // Inviting again makes a new share with a new link; the old link no longer opens anything.
    expect(await inviteBySheet(ck, owner.rt, 'parent2')).toMatchObject({ kind: 'done' })
    expect(ck.shareOf(zone)!.url).not.toBe(oldUrl)
    await expect(ck.sharing('parent2').fetchInvitation(oldUrl)).rejects.toMatchObject({ code: 'unknownItem' })
  })
})

describe('the share is never public (7.3 step 1)', () => {
  it('made public by the sharing sheet: set back to none when it closes, and the invite says so', async () => {
    const ck = new FakeCloudKit()
    const { owner, zone } = await ownerOnline(ck)
    ck.onShareSheet = (ref) => ck.setPublicPermission(ref, 'readWrite')
    expect(await owner.rt.invite(null)).toEqual({ kind: 'done', changed: true, publicReset: true })
    expect(ck.shareOf(zone)!.publicPermission).toBe('none')
  })

  it('made public elsewhere: the owner device resets it at the start of its next run and keeps a warning until dismissed', async () => {
    const ck = new FakeCloudKit()
    const { owner, zone } = await ownerOnline(ck)
    await inviteBySheet(ck, owner.rt, 'parent2')
    ck.setPublicPermission(zone, 'readOnly')
    expect((await owner.rt.syncNow())?.kind).toBe('ok')
    expect(ck.shareOf(zone)!.publicPermission).toBe('none')
    expect((await owner.rt.view()).status.shareReset).toEqual(expect.any(String))
    // An ordinary cycle after it keeps the warning; dismissing clears it.
    expect((await owner.rt.syncNow())?.kind).toBe('ok')
    expect((await owner.rt.view()).status.shareReset).toEqual(expect.any(String))
    await owner.rt.dismissShareWarning()
    expect((await owner.rt.view()).status.shareReset).toBeNull()
  })

  it('a failed permission check changes nothing and the run goes on', async () => {
    const ck = new FakeCloudKit()
    const { owner } = await ownerOnline(ck)
    await inviteBySheet(ck, owner.rt, 'parent2')
    ck.inject({ method: 'resetPublicPermission', code: 'networkUnavailable' })
    expect((await owner.rt.syncNow())?.kind).toBe('ok')
    expect((await owner.rt.view()).status.shareReset ?? null).toBeNull()
  })
})

describe('owner actions elsewhere', () => {
  it('a device that is not the owner, or an owner still uploading, cannot invite', async () => {
    const ck = new FakeCloudKit()
    const ipad = await makeDevice(ck, { name: 'ipad', user: 'owner', scope: 'private' })
    await seedHousehold(ipad)
    const { rt } = runtimeFor(ck, ipad)
    await rt.start()
    expect(await rt.invite(null)).toEqual({ kind: 'not_owner' })
    expect(await rt.people()).toBeNull()
    expect(await rt.turnOn()).toMatchObject({ kind: 'uploading' })
    expect(await rt.invite(null)).toEqual({ kind: 'not_ready' })
    expect(await rt.inviteCode(600)).toEqual({ kind: 'not_ready' })
    expect(ck.sharingCalls.filter((c) => c.method !== 'takePendingInvitation' && c.method !== 'resetPublicPermission')).toEqual([])
  })

  it('the QR code holds the share link, made on the device', async () => {
    const ck = new FakeCloudKit()
    const { owner, zone } = await ownerOnline(ck)
    const r = await owner.rt.inviteCode(600)
    expect(r).toEqual({ kind: 'done', uri: `file:///fake-qr/${encodeURIComponent(ck.shareOf(zone)!.url)}-600.png` })
    expect(ck.shareOf(zone)!.publicPermission).toBe('none')
  })

  it('sharing errors reach the caller as SharingError with the CloudKit code', async () => {
    const ck = new FakeCloudKit()
    const { owner } = await ownerOnline(ck)
    ck.network = false
    await expect(owner.rt.invite(null)).rejects.toBeInstanceOf(SharingError)
    ck.network = true
  })
})

describe('sync off (16.2): an invitation can arrive, the transport is never called', () => {
  it('app start, foreground, local writes and a tapped link call no transport method; only the module slot is read', async () => {
    const ck = new FakeCloudKit()
    const { owner, zone } = await ownerOnline(ck)
    await inviteBySheet(ck, owner.rt, 'parent2')
    const before = ck.calls.length
    const sharingBefore = ck.sharingCalls.length
    const { phone, rt, app, bus } = await invitedPhone(ck, 'parent2', true)
    app.set(false)
    app.set(true)
    bus.emit('list_items')
    await phone.insert('lists', { id: 'l9', household_id: 'hp', name: 'More' })
    ck.tapLink('parent2', ck.shareOf(zone)!.url)
    await settle()
    expect(await rt.syncNow()).toBeNull()
    expect(ck.calls.slice(before).filter((c) => c.user === 'parent2')).toEqual([])
    expect(new Set(ck.sharingCalls.slice(sharingBefore).map((c) => c.method))).toEqual(new Set(['takePendingInvitation']))
    expect(rt.invitation()).not.toBeNull()
    expect((await phone.db.all<{ key: string }>(`SELECT key FROM kv WHERE key LIKE 'sync.%'`)).map((r) => r.key)).toEqual([])
  })
})

describe('review round 1 (#335)', () => {
  it('N1: a device that syncs another household is refused before anything is accepted, as owner with people or as a participant', async () => {
    const ck = new FakeCloudKit()
    const { owner, zone } = await ownerOnline(ck)
    await inviteBySheet(ck, owner.rt, 'parent2')
    // A second owner, with their own household shared with parent2 too.
    const other = await makeDevice(ck, { name: 'other', user: 'other', scope: 'private' })
    await seedHousehold(other, 'h9')
    const o = runtimeFor(ck, other)
    await o.rt.start()
    expect(await o.rt.turnOn()).toMatchObject({ kind: 'uploading' })
    for (let i = 0; i < 10 && (await other.kv('sync.upload')); i++) await o.rt.syncNow()
    const otherZone = { zoneName: 'household', ownerName: 'other' }
    await inviteBySheet(ck, o.rt, 'owner')

    // The owner (sync on, its own household shared with parent2) taps the other household's link.
    ck.tapLink('owner', ck.shareOf(otherZone)!.url)
    const inv = (await owner.rt.checkInvitations())!
    expect(await owner.rt.previewInvitation(inv)).toEqual({ kind: 'sync_on' })
    const before = await owner.rt.view()
    expect(await owner.rt.joinInvitation(inv)).toEqual({ kind: 'sync_on' })
    expect(acceptCalls(ck, 'owner')).toBe(0)
    expect((await owner.rt.view()).zone).toEqual(before.zone)
    expect(ck.zone(zone)!.invited?.has('parent2')).toBe(true)

    // A participant of household A taps household B's link: refused the same way.
    const { rt } = await invitedPhone(ck)
    ck.tapLink('parent2', ck.shareOf(zone)!.url)
    expect(await rt.joinInvitation((await rt.checkInvitations())!)).toMatchObject({ kind: 'joined' })
    await inviteBySheet(ck, o.rt, 'parent2')
    ck.tapLink('parent2', ck.shareOf(otherZone)!.url)
    const second = (await rt.checkInvitations())!
    expect(second.zone).toEqual(otherZone)
    expect(await rt.joinInvitation(second)).toEqual({ kind: 'sync_on' })
    expect(acceptCalls(ck, 'parent2')).toBe(1)
    // After Turn off on this device, the same invitation asks and joins.
    await rt.turnOff()
    expect((await rt.previewInvitation(second)).kind).toBe('ask')
    expect(await rt.joinInvitation(second)).toMatchObject({ kind: 'joined' })
  })

  it('N3: the preview says own household and already joined before any question', async () => {
    const ck = new FakeCloudKit()
    const { owner, zone } = await ownerOnline(ck)
    await inviteBySheet(ck, owner.rt, 'parent2')
    const url = ck.shareOf(zone)!.url
    ck.tapLink('owner', url)
    expect(await owner.rt.previewInvitation((await owner.rt.checkInvitations())!)).toEqual({ kind: 'own_household' })
    const { rt } = await invitedPhone(ck)
    ck.tapLink('parent2', url)
    const inv = (await rt.checkInvitations())!
    expect(await rt.previewInvitation(inv)).toEqual({ kind: 'ask', impact: expect.objectContaining({ hasHousehold: false }) })
    expect(await rt.joinInvitation(inv)).toMatchObject({ kind: 'joined' })
    ck.tapLink('parent2', url)
    expect(await rt.previewInvitation((await rt.checkInvitations())!)).toEqual({ kind: 'already_joined' })
  })

  it('N4: removing someone who is not in the share is an error, not a removal', async () => {
    const ck = new FakeCloudKit()
    const { owner } = await ownerOnline(ck)
    await inviteBySheet(ck, owner.rt, 'parent2')
    await expect(owner.rt.removePerson('nobody')).rejects.toMatchObject({ code: 'participantNotFound' })
    expect((await owner.rt.people())?.map((p) => p.id)).toEqual(['owner', 'parent2'])
  })

  it('N6: a join that commits while the leave call runs is never turned off by it', async () => {
    const ck = new FakeCloudKit()
    const { zone, owner } = await ownerOnline(ck)
    await inviteBySheet(ck, owner.rt, 'parent2')
    const { phone, rt } = await invitedPhone(ck)
    ck.tapLink('parent2', ck.shareOf(zone)!.url)
    expect(await rt.joinInvitation((await rt.checkInvitations())!)).toMatchObject({ kind: 'joined' })
    expect((await rt.syncNow())?.kind).toBe('ok')
    // While the leave call is in flight, another session takes over (a new epoch, as a join commits).
    ck.onBefore(async (c) => {
      if (c.method === 'leaveShare') await phone.db.run(`UPDATE kv SET value = 'newer-session' WHERE key = 'sync.epoch'`)
    })
    expect(await rt.leave()).toBe('left')
    ck.onBefore(null)
    expect(await phone.kv('sync.enabled')).toBe('1')
    expect(await phone.kv('sync.epoch')).toBe('newer-session')
  })
})

describe('review round 2 (#335)', () => {
  /** parent2 joined and synced; then the owner removed them and invited them again while their app was in the background. */
  async function removedAndReinvited() {
    const ck = new FakeCloudKit()
    const { owner, zone } = await ownerOnline(ck)
    await inviteBySheet(ck, owner.rt, 'parent2')
    const { phone, rt } = await invitedPhone(ck)
    ck.tapLink('parent2', ck.shareOf(zone)!.url)
    expect(await rt.joinInvitation((await rt.checkInvitations())!)).toMatchObject({ kind: 'joined' })
    expect((await rt.syncNow())?.kind).toBe('ok')
    ck.removeParticipant(zone, 'parent2')
    ck.invite(zone, 'parent2')
    // She taps the new link: this device still has sync on for that zone, so the preview is stale.
    ck.tapLink('parent2', ck.shareOf(zone)!.url)
    await settle()
    const inv = rt.invitation()!
    expect(await rt.previewInvitation(inv)).toEqual({ kind: 'already_joined' })
    return { ck, zone, phone, rt, inv }
  }

  /** Holds every accept by parent2 until a sync run of that device has finished (the run that coming to the front started). */
  function holdAcceptForRun(ck: FakeCloudKit, rt: SyncRuntime) {
    const runs: unknown[] = []
    ck.onBefore(async (c) => {
      if (c.method === 'acceptInvitation' && c.user === 'parent2') runs.push(await rt.syncNow())
    })
    return runs
  }

  it('B2: removed and re-invited, the automatic re-accept waits for the run and answers ask_again: nothing accepted, no "already joined"; the question then joins', async () => {
    const { ck, zone, phone, rt, inv } = await removedAndReinvited()
    const heldRuns = holdAcceptForRun(ck, rt)
    // The foreground run is still in flight when the sheet asks to accept again.
    const foreground = rt.syncNow()
    expect(await rt.joinInvitation(inv, { onlyRejoin: true })).toEqual({ kind: 'ask_again' })
    // That run found the zone gone and turned sync off (its last pass then had nothing to do).
    await foreground
    ck.onBefore(null)
    // Not accepted again behind the person's back: still only invited.
    expect(heldRuns).toEqual([])
    expect(acceptCalls(ck, 'parent2')).toBe(1)
    expect(ck.zone(zone)!.participants.has('parent2')).toBe(false)
    expect(await phone.kv('sync.enabled')).toBeNull()
    expect((await rt.view()).status.notice).toBe('zone_gone')
    // The sheet reads it again: now the question (and, on this device with a household, the PIN).
    expect(await rt.previewInvitation(inv)).toEqual({ kind: 'ask', impact: expect.objectContaining({ hasHousehold: true }) })
    expect(await rt.joinInvitation(inv)).toMatchObject({ kind: 'joined' })
    expect(ck.zone(zone)!.participants.has('parent2')).toBe(true)
  })

  it('B2: the run turned sync off between the preview and the automatic re-accept: ask_again, never a full join, and local changes stay', async () => {
    const { ck, zone, phone, rt, inv } = await removedAndReinvited()
    await phone.insert('lists', { id: 'lx', household_id: 'h1', name: 'Made after removal' })
    const heldRuns = holdAcceptForRun(ck, rt)
    expect(await rt.syncNow()).toEqual({ kind: 'turned_off', notice: 'zone_gone' })
    expect(await rt.joinInvitation(inv, { onlyRejoin: true })).toEqual({ kind: 'ask_again' })
    ck.onBefore(null)
    expect(heldRuns).toEqual([])
    expect(acceptCalls(ck, 'parent2')).toBe(1)
    expect(ck.zone(zone)!.participants.has('parent2')).toBe(false)
    expect(await phone.kv('sync.enabled')).toBeNull()
    expect(await phone.get('lists', 'lx')).toMatchObject({ name: 'Made after removal' })
    expect((await rt.previewInvitation(inv)).kind).toBe('ask')
  })

  it('B2: a run that turns sync off while the held accept is under way: ask_again, not "already joined"; the confirmed join reuses that accept', async () => {
    const ck = new FakeCloudKit()
    const { owner, zone } = await ownerOnline(ck)
    await inviteBySheet(ck, owner.rt, 'parent2')
    const { phone, rt } = await invitedPhone(ck)
    ck.tapLink('parent2', ck.shareOf(zone)!.url)
    expect(await rt.joinInvitation((await rt.checkInvitations())!)).toMatchObject({ kind: 'joined' })
    expect((await rt.syncNow())?.kind).toBe('ok')
    // Still a participant: the link again is a re-accept. While that accept is held, the owner
    // removes and re-invites her, and a run of this device finds the zone gone.
    ck.tapLink('parent2', ck.shareOf(zone)!.url)
    const inv = (await rt.checkInvitations())!
    const runs: unknown[] = []
    ck.onBefore(async (c) => {
      if (c.method !== 'acceptInvitation' || c.user !== 'parent2' || runs.length) return
      ck.removeParticipant(zone, 'parent2')
      ck.invite(zone, 'parent2')
      runs.push(await rt.syncNow())
    })
    expect(await rt.joinInvitation(inv, { onlyRejoin: true })).toEqual({ kind: 'ask_again' })
    ck.onBefore(null)
    expect(runs).toEqual([{ kind: 'turned_off', notice: 'zone_gone' }])
    expect(await phone.kv('sync.enabled')).toBeNull()
    expect((await rt.previewInvitation(inv)).kind).toBe('ask')
    const accepts = acceptCalls(ck, 'parent2')
    expect(await rt.joinInvitation(inv)).toMatchObject({ kind: 'joined' })
    expect(acceptCalls(ck, 'parent2')).toBe(accepts)
    expect(await phone.kv('sync.enabled')).toBe('1')
  })
})

describe('the held-back record is named on the screen (#342)', () => {
  it('sync.status keeps only the record names; the view reads the title and start from the row here', async () => {
    const ck = new FakeCloudKit()
    const { ipad, owner } = await ownerOnline(ck)
    ipad.tick(60_000)
    await ipad.insert('events', {
      id: 'X',
      household_id: 'h1',
      title: 'Grandparents visit',
      description: 'x'.repeat(1_050_000),
      start_time: '2026-12-27T15:00:00',
      recurrence_rule: 'FREQ=WEEKLY',
    })
    await ipad.insert('members', { id: 'm9', household_id: 'h1', name: 'Gran', role: 'child', color: '#123456' })
    ck.inject({ method: 'modifyAtomic', code: 'invalidArguments', record: 'members:m9', op: 'save', user: 'owner', times: 1_000_000 })
    expect((await owner.rt.syncNow())?.kind).toBe('ok')
    const raw = (await ipad.kv('sync.status'))!
    expect(JSON.parse(raw)).toMatchObject({ heldBack: 2, heldBackRecords: ['events:X', 'members:m9'] })
    // Nothing of the rows is kept: no title, no name.
    expect(raw).not.toContain('Grandparents')
    expect(raw).not.toContain('Gran')
    expect((await owner.rt.view()).heldBack).toEqual([
      { table: 'events', id: 'X', exists: true, event: { title: 'Grandparents visit', start: '2026-12-27T15:00:00', allDay: false, recurring: true } },
      { table: 'members', id: 'm9', exists: true },
    ])
    // Renamed here: the view reads the new title; shortened, it goes and nothing is named.
    await ipad.update('events', 'X', { title: 'Grandparents (Sunday)' })
    expect((await owner.rt.view()).heldBack[0].event?.title).toBe('Grandparents (Sunday)')
    await ipad.update('events', 'X', { description: 'Bring photos' })
    ck.clearInjections()
    await ipad.update('members', 'm9', { color: '#654321' })
    expect((await owner.rt.syncNow())?.kind).toBe('ok')
    expect(JSON.parse((await ipad.kv('sync.status'))!)).toMatchObject({ heldBack: 0, heldBackRecords: [] })
    expect((await owner.rt.view()).heldBack).toEqual([])
  })
})

describe('the automatic re-accept never trusts what a run could not check (#338)', () => {
  /** parent2 joined and synced; then CloudKit asked her device to wait two minutes (sync.status.retryAt). */
  async function joinedThenToldToWait() {
    const ck = new FakeCloudKit()
    const { owner, zone } = await ownerOnline(ck)
    await inviteBySheet(ck, owner.rt, 'parent2')
    const { phone, rt } = await invitedPhone(ck)
    ck.tapLink('parent2', ck.shareOf(zone)!.url)
    expect(await rt.joinInvitation((await rt.checkInvitations())!)).toMatchObject({ kind: 'joined' })
    expect((await rt.syncNow())?.kind).toBe('ok')
    ck.inject({ method: 'fetchDatabaseChanges', code: 'requestRateLimited', retryAfterSeconds: 120, user: 'parent2' })
    expect(await rt.syncNow()).toEqual({ kind: 'error', code: 'requestRateLimited', retryAfterSeconds: 120 })
    expect(JSON.parse((await phone.kv('sync.status'))!).retryAt).toBe(new Date(phone.clock + 120_000).toISOString())
    return { ck, zone, phone, rt }
  }

  it('removed and re-invited while the wait holds every run: the automatic re-accept answers ask_again and accepts nothing; after the wait, the run finds the removal and the question follows', async () => {
    const { ck, zone, phone, rt } = await joinedThenToldToWait()
    ck.removeParticipant(zone, 'parent2')
    ck.invite(zone, 'parent2')
    ck.tapLink('parent2', ck.shareOf(zone)!.url)
    const inv = (await rt.checkInvitations())!
    // What this device knows is stale: it still thinks it syncs that household.
    expect(await rt.previewInvitation(inv)).toEqual({ kind: 'already_joined' })
    const accepts = acceptCalls(ck, 'parent2')
    const calls = ck.calls.length
    expect(await rt.joinInvitation(inv, { onlyRejoin: true })).toEqual({ kind: 'ask_again' })
    // Not a participant again behind her back, and no call while the wait holds.
    expect(acceptCalls(ck, 'parent2')).toBe(accepts)
    expect(ck.zone(zone)!.participants.has('parent2')).toBe(false)
    expect(ck.calls.length).toBe(calls)
    expect(await phone.kv('sync.enabled')).toBe('1')
    // The wait is over: the run goes first, finds her removed and turns sync off; then the question.
    phone.clock += 121_000
    expect(await rt.joinInvitation(inv, { onlyRejoin: true })).toEqual({ kind: 'ask_again' })
    expect(acceptCalls(ck, 'parent2')).toBe(accepts)
    expect(ck.zone(zone)!.participants.has('parent2')).toBe(false)
    expect(await phone.kv('sync.enabled')).toBeNull()
    expect(await rt.previewInvitation(inv)).toEqual({ kind: 'ask', impact: expect.objectContaining({ hasHousehold: true }) })
  })

  /** parent2 joined and synced; then the owner removed her and invited her again, and she taps the new link. */
  async function removedAndTapped() {
    const ck = new FakeCloudKit()
    const { owner, zone } = await ownerOnline(ck)
    await inviteBySheet(ck, owner.rt, 'parent2')
    const { phone, rt, lock } = await invitedPhone(ck)
    ck.tapLink('parent2', ck.shareOf(zone)!.url)
    expect(await rt.joinInvitation((await rt.checkInvitations())!)).toMatchObject({ kind: 'joined' })
    expect((await rt.syncNow())?.kind).toBe('ok')
    ck.removeParticipant(zone, 'parent2')
    ck.invite(zone, 'parent2')
    ck.tapLink('parent2', ck.shareOf(zone)!.url)
    const inv = (await rt.checkInvitations())!
    expect(await rt.previewInvitation(inv)).toEqual({ kind: 'already_joined' })
    return { ck, zone, phone, rt, inv, lock }
  }

  it.each(['responseLost', 'networkUnavailable', 'zoneBusy', 'internalError'])(
    'removed and re-invited, and the run before the re-accept fails (%s, no retryAfter): ask_again, nothing accepted; the next run finds the removal and the question follows',
    async (code) => {
      const { ck, zone, phone, rt, inv } = await removedAndTapped()
      const accepts = acceptCalls(ck, 'parent2')
      ck.inject({ method: 'fetchDatabaseChanges', code, user: 'parent2' })
      expect(await rt.joinInvitation(inv, { onlyRejoin: true })).toEqual({ kind: 'ask_again' })
      expect(acceptCalls(ck, 'parent2')).toBe(accepts)
      expect(ck.zone(zone)!.participants.has('parent2')).toBe(false)
      expect(await phone.kv('sync.enabled')).toBe('1')
      const status = JSON.parse((await phone.kv('sync.status'))!)
      expect(status.lastError).toBe(code)
      expect(status.retryAt ?? null).toBeNull()
      // The next run reaches iCloud, finds her removed and turns sync off; then the question.
      expect(await rt.joinInvitation(inv, { onlyRejoin: true })).toEqual({ kind: 'ask_again' })
      expect(acceptCalls(ck, 'parent2')).toBe(accepts)
      expect(await phone.kv('sync.enabled')).toBeNull()
      expect((await rt.previewInvitation(inv)).kind).toBe('ask')
    }
  )

  // The run's database fetch failed with the account signed out or changed, or with permissionFailure: a pause,
  // but the change feed that reports a removal was not read, so nothing is accepted (#342; permission from the
  // review of #343, N1). A household_mismatch or newer_shape pause comes after a fetch that succeeded, and
  // iCloud verifying the device is what the re-accept is for (below).
  it.each([
    ['notAuthenticated', 'account_changed'],
    ['accountChanged', 'account_changed'],
    ['permissionFailure', 'permission'],
  ] as const)(
    'removed and re-invited, and the run before the re-accept pauses because the database fetch fails with %s (%s): ask_again, nothing accepted',
    async (code, reason) => {
      const { ck, zone, phone, rt, inv } = await removedAndTapped()
      const accepts = acceptCalls(ck, 'parent2')
      ck.inject({ method: 'fetchDatabaseChanges', code, user: 'parent2' })
      expect(await rt.joinInvitation(inv, { onlyRejoin: true })).toEqual({ kind: 'ask_again' })
      expect(acceptCalls(ck, 'parent2')).toBe(accepts)
      expect(ck.zone(zone)!.participants.has('parent2')).toBe(false)
      expect(JSON.parse((await phone.kv('sync.status'))!)).toMatchObject({ paused: reason, lastError: code })
      expect(await phone.kv('sync.enabled')).toBe('1')
      // Signed in again: the next run finds the removal and turns sync off; then the question.
      expect(await rt.joinInvitation(inv, { onlyRejoin: true })).toEqual({ kind: 'ask_again' })
      expect(acceptCalls(ck, 'parent2')).toBe(accepts)
      expect(await phone.kv('sync.enabled')).toBeNull()
      expect((await rt.previewInvitation(inv)).kind).toBe('ask')
    }
  )

  // The run the re-accept waits for never happens: an app lock taken after the re-accept's own isBlocked check
  // and before the run, or a scheduler already stopped. Both are a run that did not reach iCloud (#338, #342).
  it.each(['an app lock taken between the check and the run', 'the scheduler stopped'] as const)(
    'removed and re-invited, %s: ask_again, nothing accepted and no call; the next run finds the removal',
    async (why) => {
      const { ck, zone, phone, rt, inv, lock } = await removedAndTapped()
      const accepts = acceptCalls(ck, 'parent2')
      const calls = ck.calls.length
      if (why === 'the scheduler stopped') rt.stop()
      else {
        // The re-accept's own check passes; the lock is held by the time the scheduler's run looks.
        let checks = 0
        lock.held = () => checks++ > 0
      }
      expect(await rt.joinInvitation(inv, { onlyRejoin: true })).toEqual({ kind: 'ask_again' })
      expect(acceptCalls(ck, 'parent2')).toBe(accepts)
      expect(ck.zone(zone)!.participants.has('parent2')).toBe(false)
      expect(ck.calls.length).toBe(calls)
      expect(await phone.kv('sync.enabled')).toBe('1')
      if (why === 'the scheduler stopped') return
      lock.held = () => false
      expect(await rt.joinInvitation(inv, { onlyRejoin: true })).toEqual({ kind: 'ask_again' })
      expect(acceptCalls(ck, 'parent2')).toBe(accepts)
      expect(await phone.kv('sync.enabled')).toBeNull()
    }
  )

  it('a device iCloud must verify: the run before the re-accept pauses (needs_verification), and the invitation is still accepted again', async () => {
    const ck = new FakeCloudKit()
    const { owner, zone } = await ownerOnline(ck)
    await inviteBySheet(ck, owner.rt, 'parent2')
    const { phone, rt } = await invitedPhone(ck)
    ck.tapLink('parent2', ck.shareOf(zone)!.url)
    expect(await rt.joinInvitation((await rt.checkInvitations())!)).toMatchObject({ kind: 'joined' })
    expect((await rt.syncNow())?.kind).toBe('ok')
    ck.inject({ method: 'fetchDatabaseChanges', code: 'participantMayNeedVerification', user: 'parent2', times: 2 })
    expect(await rt.syncNow()).toEqual({ kind: 'paused', reason: 'needs_verification' })
    ck.tapLink('parent2', ck.shareOf(zone)!.url)
    const inv = (await rt.checkInvitations())!
    const accepts = acceptCalls(ck, 'parent2')
    // The run the re-accept waits for pauses again: that is not a failure, and the invitation is accepted again.
    expect(await rt.joinInvitation(inv, { onlyRejoin: true })).toEqual({ kind: 'already_joined' })
    expect(acceptCalls(ck, 'parent2')).toBe(accepts + 1)
    expect(await phone.kv('sync.enabled')).toBe('1')
    expect((await rt.syncNow())?.kind).toBe('ok')
  })

  it('still in the household while the wait holds: ask_again and nothing accepted; once the wait is over, the automatic re-accept goes through', async () => {
    const { ck, zone, phone, rt } = await joinedThenToldToWait()
    const epoch = await phone.kv('sync.epoch')
    ck.tapLink('parent2', ck.shareOf(zone)!.url)
    const inv = (await rt.checkInvitations())!
    const accepts = acceptCalls(ck, 'parent2')
    expect(await rt.joinInvitation(inv, { onlyRejoin: true })).toEqual({ kind: 'ask_again' })
    expect(acceptCalls(ck, 'parent2')).toBe(accepts)
    // The wait is over: the run goes first and finds her still in the household; the invitation is accepted again.
    phone.clock += 121_000
    expect(await rt.joinInvitation(inv, { onlyRejoin: true })).toEqual({ kind: 'already_joined' })
    expect(acceptCalls(ck, 'parent2')).toBe(accepts + 1)
    expect(await phone.kv('sync.epoch')).toBe(epoch)
    expect(await phone.kv('sync.enabled')).toBe('1')
  })
})
