/**
 * FakeCloudKit behind the native module's interface, for one device: what the integration
 * journeys put in `natives.nativeModules.OpenSlateHouseholdSync`, so the whole app runs as a
 * build with household sync, over the real transport and runtime (docs/specs/household-sync.md
 * 16.1). Photos are left out: a journey here has none.
 */
import { SharingError, SyncTransportError, type BatchOp, type Invitation, type MetaFields, type RowFields, type Scope, type ZoneRef } from '../types'
import type { FakeCloudKit } from './fake-cloudkit'

type Answer = { value: unknown } | { error: { code: string; message: string; retryAfterSeconds?: number } }

interface NativeSaveLike {
  name: string
  fields: Record<string, string | number | null>
  systemFields: string | null
}

const LINK = 'https://www.icloud.com/share/'

/** A share link as a person pastes it: the app takes only iCloud's addresses, and the fake's are its own. */
export const pastedLink = (url: string): string => `${LINK}${encodeURIComponent(url)}`
const fakeUrl = (link: string): string => (link.startsWith(LINK) ? decodeURIComponent(link.slice(LINK.length)) : link)

/** Every async call answers an envelope and never rejects, as the Swift module does. */
async function envelope(run: () => Promise<unknown>): Promise<Answer> {
  try {
    return { value: (await run()) ?? null }
  } catch (err) {
    if (!(err instanceof SyncTransportError) && !(err instanceof SharingError)) throw err
    return { error: { code: err.code, message: err.message, retryAfterSeconds: err.retryAfterSeconds } }
  }
}

/** The module as `user`'s device has it. */
export function fakeNativeModule(ck: FakeCloudKit, user: string): Record<string, unknown> {
  const db = { private: ck.transport(user, 'private'), shared: ck.transport(user, 'shared') }
  const sharing = ck.sharing(user)
  const invitation = (inv: Invitation | null) =>
    inv && { id: inv.id, title: inv.title, ownerName: inv.ownerName, url: inv.url, zoneName: inv.zone.zoneName, zoneOwner: inv.zone.ownerName, isOwner: inv.isOwner }
  return {
    isConfigured: () => true,
    accountStatus: () => envelope(() => db.private.accountStatus()),
    findZones: () => envelope(() => db.private.findZones()),
    createZone: (name: string) => envelope(() => db.private.createZone(name)),
    deleteZone: (scope: Scope, zone: ZoneRef) => envelope(() => db[scope].deleteZone(zone)),
    fetchDatabaseChanges: (scope: Scope, token: string | null) => envelope(() => db[scope].fetchDatabaseChanges(token)),
    fetchZoneChanges: (scope: Scope, zone: ZoneRef, token: string | null, pageSize: number) => envelope(() => db[scope].fetchChanges(zone, token, pageSize)),
    fetchMeta: (scope: Scope, zone: ZoneRef) => envelope(() => db[scope].fetchMeta(zone)),
    createMeta: (scope: Scope, zone: ZoneRef, fields: MetaFields) => envelope(() => db[scope].createMeta(zone, fields)),
    saveMeta: (scope: Scope, zone: ZoneRef, fields: MetaFields, systemFields: string) => envelope(() => db[scope].saveMeta(zone, fields, systemFields)),
    modifyAtomic: (scope: Scope, zone: ZoneRef, saves: NativeSaveLike[], deletes: string[]) =>
      envelope(async () => {
        const ops: BatchOp[] = [
          ...deletes.map((name) => ({ kind: 'delete' as const, name })),
          ...saves.map((s) => ({ kind: 'save' as const, name: s.name, fields: s.fields as unknown as RowFields, systemFields: s.systemFields })),
        ]
        const r = await db[scope].modifyAtomic(zone, ops)
        if (r.ok) return { saved: r.saved, deleted: r.deleted, failures: [] }
        const op = (name: string) => (deletes.includes(name) ? 'delete' : 'save')
        const failures = [
          ...r.conflicts.map((c) => ({ name: c.name, op: 'save', code: 'serverRecordChanged', server: c.server })),
          ...r.gone.map((name) => ({ name, op: 'save', code: 'unknownItem' })),
          ...r.failed.map((f) => ({ name: f.name, op: op(f.name), code: f.code, retryAfterSeconds: f.retryAfterSeconds })),
        ]
        return { saved: r.saved, deleted: r.deleted, failures }
      }),
    ensureShare: (zone: ZoneRef, title: string) => envelope(() => sharing.ensureShare(zone, title)),
    resetPublicPermission: (zone: ZoneRef) =>
      envelope(async () => {
        const r = await sharing.resetPublicPermission(zone)
        return r === 'no_share' ? 'noShare' : r
      }),
    participants: (zone: ZoneRef) =>
      envelope(async () =>
        (await sharing.participants(zone)).map((p) => ({
          id: p.id,
          name: p.name,
          role: p.owner ? 'owner' : 'privateUser',
          status: p.status === 'joined' ? 'accepted' : 'pending',
          isCurrentUser: p.me,
        }))
      ),
    takePendingInvitation: () => envelope(async () => invitation(await sharing.takePendingInvitation())),
    fetchInvitation: (url: string) => envelope(async () => invitation(await sharing.fetchInvitation(fakeUrl(url)))),
    acceptInvitation: (id: string) => envelope(() => sharing.acceptInvitation(id)),
    addListener: (_event: string, fn: () => void) => ({ remove: sharing.onInvitation(fn) }),
  }
}
