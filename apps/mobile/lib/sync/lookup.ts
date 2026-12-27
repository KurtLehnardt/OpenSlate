/**
 * "Use the household in my iCloud" (docs/specs/household-sync.md 7.5, #479): whether the
 * iCloud of this device's own Apple Account has a household this device can use.
 *
 * The look-up only reads. It gets a transport that has no call that writes, so it cannot
 * create, upload, replace or delete anything in iCloud, and it is given no database, so it
 * leaves nothing on this device either. Turn on (./engine.ts, turnOn) is not that: it starts
 * an upload when iCloud has nothing.
 */
import { readRowRecord, recordName, SYNC_PROTOCOL_VERSION } from './codec'
import { readMeta } from './engine'
import { SyncTransportError, ZONE_NAME, type SyncTransport, type ZoneRef } from './types'

/** The transport's calls that change nothing in iCloud. */
export type ReadOnlyTransport = Pick<SyncTransport, 'accountStatus' | 'findZones' | 'fetchDatabaseChanges' | 'fetchMeta' | 'fetchChanges'>

export type HouseholdLookup =
  /** `name`: the household's name when the first page of the zone has it and comes in time, or null (the question is then asked without it). */
  | { kind: 'found'; zone: ZoneRef; householdId: string; name: string | null }
  /** `shared`: none of its own, but another Apple Account shares one with this account. */
  | { kind: 'not_found'; shared?: true }
  /** Its upload has not finished: it is still going on, or it stopped. */
  | { kind: 'not_ready' }
  | { kind: 'update_required' }
  | { kind: 'no_account'; status: string }

/** How many records are read for the household's name: one page, never the whole zone. */
export const NAME_PAGE_SIZE = 200

/** How long the question waits for the name (ms). A later answer is ignored. */
export const NAME_WAIT_MS = 4_000

/** Codes of findZones that say nothing about one database alone, so asking for the private one on its own cannot help. */
const WHOLE_ACCOUNT: ReadonlySet<string> = new Set(['networkUnavailable', 'responseLost', 'notAuthenticated', 'accountChanged', 'requestRateLimited'])

/** The zone is not there (any more): the household was deleted from iCloud. */
export const isZoneGone = (err: unknown): boolean => err instanceof SyncTransportError && (err.code === 'zoneNotFound' || err.code === 'userDeletedZone')

/** The household's name from the first page of the zone, or null: the name is not worth an error. */
async function readName(transport: ReadOnlyTransport, zone: ZoneRef, householdId: string): Promise<string | null> {
  try {
    const page = await transport.fetchChanges(zone, null, NAME_PAGE_SIZE)
    const rec = page.records.find((r) => r.name === recordName('households', householdId))
    const row = rec ? readRowRecord(rec) : null
    const name = row && !('error' in row) ? (row.data as { name?: unknown } | null)?.name : null
    return typeof name === 'string' && name.trim() ? name.trim() : null
  } catch {
    return null
  }
}

/** The runtime's timers. */
export interface LookupTimers {
  setTimer: (fn: () => void, ms: number) => unknown
  clearTimer: (handle: unknown) => void
}

/** The name, or null when it takes longer than NAME_WAIT_MS. */
function inTime(name: Promise<string | null>, timers: LookupTimers): Promise<string | null> {
  let timer: unknown
  const late = new Promise<null>((resolve) => {
    timer = timers.setTimer(() => resolve(null), NAME_WAIT_MS)
  })
  return Promise.race([name, late]).finally(() => timers.clearTimer(timer))
}

/**
 * The household zones of this account. findZones asks both databases and fails when either does,
 * so when it failed, the private one is asked alone: its change feed from the start names its zones.
 */
async function householdZones(transport: ReadOnlyTransport): Promise<{ own: ZoneRef | undefined; shared: boolean }> {
  const household = (z: ZoneRef) => z.zoneName === ZONE_NAME
  try {
    const zones = await transport.findZones()
    return { own: zones.private.find(household), shared: zones.shared.some(household) }
  } catch (err) {
    if (!(err instanceof SyncTransportError) || WHOLE_ACCOUNT.has(err.code)) throw err
    // A zone that is gone since is found out by reading its Meta.
    return { own: (await transport.fetchDatabaseChanges(null)).changed.find(household), shared: false }
  }
}

/** Look in the private database. A call that fails throws SyncTransportError, except the one for the name. */
export async function lookForHousehold(transport: ReadOnlyTransport, timers: LookupTimers): Promise<HouseholdLookup> {
  const status = await transport.accountStatus()
  if (status !== 'available') return { kind: 'no_account', status }
  const { own: zone, shared } = await householdZones(transport)
  const notFound: HouseholdLookup = shared ? { kind: 'not_found', shared } : { kind: 'not_found' }
  if (!zone) return notFound
  let rec
  try {
    rec = await transport.fetchMeta(zone)
  } catch (err) {
    if (isZoneGone(err)) return notFound
    throw err
  }
  // A zone without Meta holds no household: a Turn on that stopped before it wrote anything (7.2 step 3).
  if (!rec) return notFound
  const meta = readMeta(rec)
  if (meta.proto > SYNC_PROTOCOL_VERSION) return { kind: 'update_required' }
  if (meta.ready !== 1) return { kind: 'not_ready' }
  return { kind: 'found', zone, householdId: meta.householdId, name: await inTime(readName(transport, zone, meta.householdId), timers) }
}
