/**
 * The family of issue #416 on the simulated household of ./household.ts: the wall iPad, the phone of parent A (the
 * same Apple ID as the iPad) and the phone of parent B (another Apple ID, joined by invitation). This file holds what
 * they do in Settings, Household sharing (app/settings/sharing.tsx and components/sync/HouseholdJoinHost.tsx, which
 * call the runtime as here), and the checks at the end, when everybody is online and synced.
 */
import { expandEventRows, isSeriesOccurrence } from '../../../recurrence'
import { householdDateKey } from '../../../dates'
import { pantryNameKey } from '../../../pantry-key'
import { MEMBER_COLORS } from '../../../member-colors'
import type { BackupRow } from '../../../db/row-validator'
import type { EventRecord } from '../../../db/rows'
import { parseRecordName } from '../../codec'
import type { UploadMarker } from '../../state'
import { RECORD_TYPES, type ZoneRef } from '../../types'
import { AppClosed, Household, type FamilyDevice, type HouseholdOptions } from './household'
import { Person } from './people'
import { FamilyRecord } from './record'

/**
 * Faults of the app that this test found and that are not fixed yet. The random test counts them and goes on, so that
 * it can find others; family.test.ts tells the smallest story of each as a failing test. Each holds only for its own
 * cause, which the message names: two devices, each without the other's change. Take an entry out with its fix.
 */
export const KNOWN_FAULTS: readonly { name: string; is: RegExp }[] = [
  { name: 'two people edit the same day of a series: it shows twice', is: /^an edited day of a series shows twice: .* \(neither device had the other's edit\)$/ },
  { name: 'one deletes a day of a series and another edits it: it still shows', is: /^a deleted day of a series still shows: .* \(neither device had the other's change\)$/ },
  { name: 'a day edited for the first time while another splits the series: it shows twice', is: /^an edited day has left its series: .* \(neither device had the other's change\)$/ },
  { name: 'a Replace undoes a split while another device splits the same series: an edited day shows twice', is: /^an edited day has left its series: .* \(a Replace had put it back under this series\)$/ },
  { name: 'two people split the same series: every later day shows twice', is: /^a series shows twice: .* \(split on two devices, neither had the other split\)$/ },
  { name: 'one splits a series and another changes it: every later day shows twice', is: /^a series shows twice: .* \(another change of the old series won over its end\)$/ },
  { name: 'two people change a series, one of them deletes a day: the day is back', is: /^a day deleted from a series is back: .* \(another change of the series won\)$/ },
  { name: 'a Replace is cut off after it sent a new row, and somebody edits that row before it goes on: the edit is lost', is: /^\S+ shows a version that somebody had changed \(a Replace that was cut off sent its new row again\)/ },
  { name: 'an item is renamed to another one while somebody changes it: the amount of the other counts twice', is: /^the pantry has .*, more than .* \(an item was renamed to it while another device changed that item\)$/ },
]

export const OWNER = 'parent-a'
export const GUEST = 'parent-b'
export const TIMEZONE = 'America/New_York'

/** What a person picks when Turn on asks which copy to keep. */
export type Choice = 'use' | 'replace' | 'merge'

const MINUTE = 60_000

/** The iPad's PIN, and a secret in its Keychain: neither may ever leave the iPad (section 10). */
export const PIN = '4826'
export const CANARY_SECRET = 'canary-kroger-secret'
const CANARY_TIME = '07:37'

export class Family {
  readonly house: Household
  readonly record = new FamilyRecord(TIMEZONE)
  readonly ipad: FamilyDevice
  readonly phoneA: FamilyDevice
  readonly phoneB: FamilyDevice
  /** Whoever stands at the wall iPad. */
  readonly wall: Person
  /** Parent A, on their phone. */
  readonly ann: Person
  /** Parent B, on their phone. */
  readonly ben: Person
  /** The member ids of the household, once it is set up. */
  members = { ann: '', ben: '', cleo: '' }
  readonly zone: ZoneRef
  /** How often a device began to replace the household in iCloud, or to merge with it. */
  readonly began = { replace: 0, merge: 0 }

  private constructor(opts: HouseholdOptions & { skews?: readonly [number, number, number] }) {
    this.house = new Household(opts)
    const [ipad, a, b] = opts.skews ?? [0, 0, 0]
    this.ipad = this.house.addDevice({ name: 'the wall tablet', user: OWNER, skew: ipad })
    this.phoneA = this.house.addDevice({ name: "Ann's phone", user: OWNER, skew: a })
    this.phoneB = this.house.addDevice({ name: "Ben's phone", user: GUEST, skew: b })
    this.wall = new Person('Cleo', this.ipad, this.record)
    this.ann = new Person('Ann', this.phoneA, this.record)
    this.ben = new Person('Ben', this.phoneB, this.record)
    this.zone = this.house.zone(OWNER)
    // The household's own note of what has been in iCloud: a row that never was can only be on the device it was entered on.
    this.house.ck.onAfter((call) => {
      if (call.method !== 'modifyAtomic') return
      for (const name of call.names ?? []) {
        const saved = this.house.ck.zone(this.zone)?.records.get(name)
        if (!saved) this.record.gone(name)
        if (saved?.type === RECORD_TYPES.row) this.record.reached(name, JSON.parse(String(saved.fields.data)) as BackupRow)
      }
    })
    // The app forgets the upload marker when the upload has finished, and when sharing is turned off.
    this.house.onTick = () => {
      const d = this.record.uploader
      if (d && d.kv('sync.upload') === null) this.record.uploaded(d.syncOn)
    }
    this.house.ck.onShareSheet = (ref) => this.house.ck.invite(ref, GUEST)
  }

  get devices(): readonly FamilyDevice[] {
    return this.house.devices
  }

  get people(): readonly Person[] {
    return [this.wall, this.ann, this.ben]
  }

  /** A family that has set up the wall iPad; nobody shares anything yet. */
  static async atHome(opts: HouseholdOptions & { skews?: readonly [number, number, number] }): Promise<Family> {
    const f = new Family(opts)
    return f.orDispose(async () => {
      await f.ipad.start()
      const saved = await f.wall.onboard(
        'Home',
        [
          { name: 'Ann', color: MEMBER_COLORS[0], role: 'admin' },
          { name: 'Ben', color: MEMBER_COLORS[1], role: 'admin' },
          { name: 'Cleo', color: MEMBER_COLORS[2], role: 'child' },
        ],
        { mode: 'shared', pin: PIN, timezone: TIMEZONE }
      )
      if (!saved) throw new Error(f.story())
      const id = (name: string) => saved.created.find((m) => m.name === name)!.id
      f.members = { ann: id('Ann'), ben: id('Ben'), cleo: id('Cleo') }
      f.ipad.keychain.set('openslate.kroger_client_secret', CANARY_SECRET)
      await f.wall.setPrivatePreference(CANARY_TIME)
    })
  }

  /** The family once `fn` has set it up; when that fails, nothing of it stays behind (the globals it replaced). */
  private async orDispose(fn: () => Promise<void>): Promise<Family> {
    try {
      await fn()
      return this
    } catch (err) {
      this.dispose()
      throw err
    }
  }

  /** The usual start: everybody shares one household and is up to date. `before` fills the iPad first. */
  static async sharing(opts: HouseholdOptions & { skews?: readonly [number, number, number]; before?: (f: Family) => Promise<void> }): Promise<Family> {
    const f = await Family.atHome(opts)
    return f.orDispose(async () => {
      await opts.before?.(f)
      await f.turnOn(f.wall, 'use')
      await f.house.wait(MINUTE)
      await f.setUpPhoneA()
      await f.setUpPhoneB()
      await f.sync()
    })
  }

  /** Parent A's phone: the app is set up on its own first, then takes the household in iCloud (7.5). */
  async setUpPhoneA(choice: Choice = 'use'): Promise<string> {
    await this.phoneA.start()
    await this.ann.onboard("Ann's phone", [{ name: 'Ann', color: MEMBER_COLORS[3], role: 'admin' }], { mode: 'personal' })
    const done = await this.turnOn(this.ann, choice)
    await this.house.settle()
    if (done === 'joined') await this.ann.chooseMe(this.members.ann)
    return done
  }

  /** Parent B's phone: invited from the iPad, joined with the link (7.3, 7.4). */
  async setUpPhoneB(): Promise<string> {
    await this.phoneB.start()
    const done = await this.joinByInvitation()
    if (done === 'joined') await this.ben.chooseMe(this.members.ben)
    return done
  }

  // --- Settings, Household sharing ------------------------------------------------------------

  /** Turn on, and the answer to the question that may follow. Returns what came of it, for the diary and the test. */
  async turnOn(p: Person, choice: Choice): Promise<string> {
    const d = p.device
    let asked = ''
    const said = await this.sharingAction(d, choice === 'merge', async () => {
      const r = await d.rt.turnOn()
      if (r.kind === 'choose' || r.kind === 'stalled') {
        const stopped = r.kind === 'stalled'
        asked = choice === 'use' ? ', and uses the household in iCloud' : ', and replaces the household in iCloud'
        if (choice === 'use') return (await d.rt.useHouseholdInICloud(r.zone, r.householdId, { stopped })).kind
        // Merge is only offered for this household, and only after an upload stopped (7.2 step 4).
        const same = d.read<{ id: string }>('SELECT id FROM households')[0]?.id === r.householdId
        if (choice === 'merge' && stopped && same) asked = ', and merges with the household in iCloud'
        if (choice === 'merge' && stopped && same) return (await d.rt.merge(r.zone)).kind
        return (await d.rt.replace(r.zone)).kind
      }
      return r.kind
    })
    this.house.note(`${p.name} turns sharing on on ${d.name}${asked}: ${said}`)
    await this.house.settle()
    return said
  }

  async turnOff(p: Person): Promise<void> {
    await p.device.call(() => p.device.rt.turnOff())
    this.house.note(`${p.name} turns sharing off on ${p.device.name}`)
  }

  /** Parent B leaves the household (11.1). */
  async leave(): Promise<string> {
    const said = await this.phoneB.call(() => this.phoneB.rt.leave()).catch((err: unknown) => (err instanceof Error ? err.message : String(err)))
    this.house.note(`Ben leaves the household: ${said}`)
    return said
  }

  /** The owner invites parent B from the iPad (or their phone), and parent B taps the link and confirms. */
  async joinByInvitation(from: FamilyDevice = this.ipad): Promise<string> {
    const { ck } = this.house
    const invited = await from.call(() => from.rt.invite(null)).catch((err: unknown) => ({ kind: err instanceof Error ? err.message : String(err) }))
    const link = ck.shareOf(this.zone)
    if (invited.kind !== 'done' || !link) {
      this.house.note(`Ben gets no invitation from ${from.name}: ${invited.kind}`)
      return `no invitation: ${invited.kind}`
    }
    const d = this.phoneB
    const said = await this.sharingAction(d, false, async () => {
      ck.tapLink(GUEST, link.url)
      const invitation = await d.rt.checkInvitations()
      if (!invitation) return 'no invitation'
      const preview = await d.rt.previewInvitation(invitation)
      return preview.kind === 'ask' ? (await d.rt.joinInvitation(invitation)).kind : preview.kind
    })
    this.house.note(`Ben answers the invitation: ${said}`)
    await this.house.settle()
    return said
  }

  /**
   * Runs a turn-on or a join, and tells the record what it did to what this device had. `merges`: the person chose to
   * merge. A join that finishes a stopped upload leaves the marker of a merge too (7.2 step 4), and when the app closes
   * in the middle nobody says "joined".
   */
  private async sharingAction(d: FamilyDevice, merges: boolean, fn: () => Promise<string>): Promise<string> {
    const before = d.rows()
    const wasOn = d.syncOn
    const since = this.record.moment()
    let said: string
    try {
      said = await d.call(fn)
    } catch (err) {
      said = err instanceof AppClosed ? 'the app closed' : err instanceof Error ? err.message : String(err)
    }
    if (wasOn || !d.syncOn) return said
    const marker = JSON.parse(d.kv('sync.upload') ?? 'null') as UploadMarker | null
    if (marker?.mode === 'replace' && marker.how === undefined) {
      this.began.replace++
      this.record.replaced(d, before, since)
    } else if (marker?.how === 'merge' && merges) {
      this.began.merge++
      this.record.merged(d, before)
    } else if (marker === null || marker.how === 'merge') {
      const others = this.devices.filter((o) => o !== d && o.syncOn).map((o) => o.rows())
      this.record.joined(d, before, d.rows(), others)
    }
    return said
  }

  // --- time, together ------------------------------------------------------------------------

  /** Everybody has the app open and a network, and syncs until nothing is left to send. */
  async sync(): Promise<void> {
    for (const d of this.devices) {
      d.online = true
      d.keepOpen()
      d.onRequest = null
      d.loseAnswerOf = null
      if (d.installed) await d.openApp()
    }
    for (let round = 0; round < 60; round++) {
      const saved = this.savesSoFar()
      await this.house.wait(MINUTE + 5_000)
      if (this.savesSoFar() === saved && this.devices.every((d) => !d.syncOn || waiting(d).length === 0)) return
      // A Replace that stopped is waited for by the others for a day at a time, at most for seven (8.1 step 2).
      if (round >= 30) await this.house.wait(6 * 60 * MINUTE)
    }
  }

  /** Everybody turns sharing on again where it is off, and syncs. */
  async everybodyBack(): Promise<void> {
    await this.sync()
    for (const p of [this.wall, this.ann]) {
      for (let i = 0; i < 4 && !p.device.syncOn; i++) {
        const said = await this.turnOn(p, 'use')
        if (said === 'busy' || said === 'not_ready') await this.house.wait(11 * MINUTE)
      }
    }
    await this.sync()
    if (!this.phoneB.syncOn) await this.joinByInvitation(this.ipad.syncOn ? this.ipad : this.phoneA)
    await this.sync()
  }

  /** How many requests so far changed something in iCloud. */
  private savesSoFar(): number {
    return this.house.ck.calls.filter((c) => (c.method === 'modifyAtomic' && (c.names?.length ?? 0) > 0) || c.method === 'saveMeta' || c.method === 'saveFile').length
  }

  // --- the checks ----------------------------------------------------------------------------

  /** Everything that is wrong in the household at the end, in words; empty when all is well. Everybody must be back and synced. */
  async faults(): Promise<string[]> {
    const { ck } = this.house
    const out: string[] = []
    const rows = this.devices.map((d) => d.rows())
    const final = rows[0]

    // Nothing waits, nothing failed, nothing is quarantined.
    for (const d of this.devices) {
      if (!d.syncOn) out.push(`${d.name}: sharing is off`)
      for (const w of waiting(d)) out.push(`${d.name}: ${w}`)
      for (const err of d.errors) out.push(`${d.name}: internal error: ${err instanceof Error ? (err.stack ?? err.message) : String(err)}`)
    }

    // One household everywhere, and in iCloud.
    const cloud = ck.rows(this.zone)
    out.push(...differences(this.ipad.name, final, 'iCloud', new Map(Object.entries(cloud) as [string, BackupRow][])))
    this.devices.slice(1).forEach((d, i) => out.push(...differences(this.ipad.name, final, d.name, rows[i + 1])))

    out.push(...this.checkRows(final))

    // Every photo of the household is on every device, with the same content.
    for (const [name, row] of final) {
      if (parseRecordName(name)!.table !== 'media') continue
      const contents = this.devices.map((d) => d.disk.read(d.filePath('photo', String(row.file_name)))?.content ?? null)
      const nowhere = contents.every((c) => c === null) && !ck.fileNames(this.zone).includes(`file:photo:${String(row.file_name)}`)
      if (nowhere && this.record.photoNeverSent(name)) continue
      if (contents[0] === null || contents.some((c) => c !== contents[0])) out.push(`photo ${String(row.file_name)} differs: ${JSON.stringify(contents)}`)
    }

    // What stays on a device stayed there (section 10).
    const inCloud = JSON.stringify([ck.rows(this.zone), ck.meta(this.zone), ck.fileNames(this.zone)])
    const secrets = [...this.ipad.keychain].filter(([key, value]) => key !== 'openslate.sync_device_marker' && value.length > 5).map(([, value]) => value)
    for (const secret of [...secrets, `canary-${CANARY_TIME}`, JSON.stringify(CANARY_TIME)]) {
      if (inCloud.includes(secret)) out.push(`a secret of the tablet is in iCloud: ${secret.slice(0, 12)}…`)
      for (const d of this.devices.slice(1)) {
        const local = JSON.stringify([d.read('SELECT * FROM kv'), d.read('SELECT * FROM notification_prefs'), [...d.keychain], [...d.rows().values()]])
        if (local.includes(secret)) out.push(`a secret of the tablet is on ${d.name}: ${secret.slice(0, 12)}…`)
      }
    }

    // Four digits can be a part of an id or a time; the PIN itself would stand alone.
    const pin = new RegExp(`(?<![0-9a-f.:-])${PIN}(?![0-9a-f])`)
    if (pin.test(inCloud)) out.push('the PIN of the tablet is in iCloud')

    // The databases are sound.
    for (const d of this.devices) {
      const integrity = d.read<{ integrity_check: string }>('PRAGMA integrity_check')
      if (integrity.length !== 1 || integrity[0].integrity_check !== 'ok') out.push(`${d.name}: integrity_check: ${JSON.stringify(integrity)}`)
      const orphans = d.read('PRAGMA foreign_key_check')
      if (orphans.length > 0) out.push(`${d.name}: foreign_key_check: ${JSON.stringify(orphans.slice(0, 3))}`)
    }

    // Syncing again changes nothing.
    const saves = this.savesSoFar()
    for (const d of this.devices) await d.sync()
    if (this.savesSoFar() !== saves) out.push('syncing again sent something')
    this.devices.forEach((d, i) => out.push(...differences(d.name, rows[i], `${d.name} after another sync`, d.rows())))
    return out
  }

  /** What is wrong in the rows of the household, against what people entered. */
  checkRows(final: ReadonlyMap<string, BackupRow>): string[] {
    return [...this.record.faults(final), ...this.starFaults(final), ...this.pantryFaults(final), ...this.calendarFaults(final)]
  }

  /** A chore counts once for a member and a day, done rather than skipped (8.5). A chore that was deleted has no row of its own to compare by. */
  private starFaults(final: ReadonlyMap<string, BackupRow>): string[] {
    const seen = new Map<string, number>()
    for (const [name, row] of final) {
      if (parseRecordName(name)!.table !== 'task_completions' || row.task_id === null) continue
      const key = `${row.task_id} for ${row.member_id} on ${householdDateKey(new Date(String(row.completed_at)), TIMEZONE)}`
      seen.set(key, (seen.get(key) ?? 0) + 1)
    }
    return [...seen].filter(([, n]) => n > 1).map(([key, n]) => `stars count ${n} times: chore ${key}`)
  }

  /** One item per name (8.5), with no more of it than people put in, and no less than is sure. */
  private pantryFaults(final: ReadonlyMap<string, BackupRow>): string[] {
    const out: string[] = []
    const names = new Set<string>()
    for (const [name, row] of final) {
      if (parseRecordName(name)!.table !== 'pantry_items') continue
      const key = pantryNameKey(String(row.name))
      if (names.has(key)) out.push(`the pantry has "${String(row.name)}" twice`)
      names.add(key)
      const most = this.record.pantryAdded.get(key) ?? 0
      if (Number(row.quantity ?? 0) > most + 1e-6) {
        const twice = this.record.renamedMeanwhile(key)
        const why = twice > 0 && Number(row.quantity) <= most + twice + 1e-6 ? ' (an item was renamed to it while another device changed that item)' : ''
        out.push(`the pantry has ${String(row.quantity)} "${String(row.name)}", more than the ${most} people put in${why}`)
      }
      const least = this.record.pantryLeast(key)
      if (Number(row.quantity ?? 0) < least - 1e-6) out.push(`the pantry has ${String(row.quantity)} "${String(row.name)}", less than the ${least} it must have`)
    }
    return out
  }

  /** What the calendar shows (lib/recurrence.ts): one meal per day and kind, an event for each, no day of a series twice. */
  private calendarFaults(final: ReadonlyMap<string, BackupRow>): string[] {
    const out: string[] = []
    const events = [...final].filter(([n]) => n.startsWith('events:')).map(([, r]) => ({ ...r, exdates: JSON.parse(String(r.exdates)) as string[] }) as unknown as EventRecord)
    const slots = new Map<string, EventRecord>()
    const apart = (yes: boolean, what = 'change') => (yes ? `(neither device had the other's ${what})` : '(one device had seen both)')
    const deleted = (r: BackupRow, day: string) => (JSON.parse(String(r.exdates)) as string[]).includes(day)
    const outside = (r: BackupRow, day: string) => !r.recurrence_rule || !isSeriesOccurrence({ ...r, exdates: [] } as unknown as EventRecord, day)
    for (const e of events) {
      if (e.recurrence_rule) {
        for (const d of this.record.daysBack(`events:${e.id}`, final.get(`events:${e.id}`)!)) {
          out.push(`a day deleted from a series is back: "${e.title}" ${d.day}, deleted on ${d.by} ${d.lost ? '(another change of the series won)' : '(nobody changed the series without it)'}`)
        }
      }
      if (!e.recurrence_parent_id || !e.original_start) continue
      const start = e.original_start
      const name = `events:${e.id}`
      const slot = `${e.recurrence_parent_id}|${start}`
      const other = slots.get(slot)
      if (other) out.push(`an edited day of a series shows twice: "${e.title}" ${start} ${apart(this.record.enteredApart(name, `events:${other.id}`), 'edit')}`)
      slots.set(slot, e)
      if (this.record.broughtBack(name)) continue
      const master = events.find((m) => m.id === e.recurrence_parent_id)
      if (!master?.recurrence_rule) continue
      if (master.exdates.includes(start)) {
        out.push(`a deleted day of a series still shows: "${e.title}" ${start} ${apart(this.record.cameApart(name, (r) => deleted(r, start)))}`)
      } else if (!isSeriesOccurrence(master, start)) {
        out.push(`an edited day has left its series: "${e.title}" ${start} of ${master.recurrence_rule} from ${master.start_time} ${this.record.putBack(name, `events:${master.id}`, (r) => outside(r, start)) ? '(a Replace had put it back under this series)' : apart(this.record.cameApart(name, (r) => outside(r, start)))}`)
      }
    }
    for (const e of events) if (e.original_start && !e.recurrence_parent_id) out.push(`an edited day has no series any more: "${e.title}" ${e.original_start}`)
    // Two series that came from one share out its days (lib/event-series.ts).
    const series = events.filter((e) => e.recurrence_rule)
    const days = series.map((m) => new Set(expandEventRows([m], '2026-11-25T00:00:00', '2027-01-31T00:00:00').map((e) => e.start_time.slice(0, 10))))
    series.forEach((a, i) =>
      series.slice(0, i).forEach((b, j) => {
        const how = this.record.splitApart(`events:${a.id}`, `events:${b.id}`, final)
        const both = how === null ? [] : [...days[i]].filter((day) => days[j].has(day))
        if (both.length > 0) out.push(`a series shows twice: "${a.title}" and "${b.title}" on ${both.length} days from ${both[0]} ${how}`)
      })
    )
    // The expansion the calendar runs must not fail on what the household has.
    expandEventRows(events, '2026-11-25T00:00:00', '2027-01-31T00:00:00')
    return out
  }

  // --- for a failure's message --------------------------------------------------------------

  story(): string {
    return this.house.diary.join('\n')
  }

  dispose(): void {
    this.house.dispose()
  }
}

/** What still waits on a device, or went wrong on it, in words. */
export function waiting(d: FamilyDevice): string[] {
  const out: string[] = []
  const status = JSON.parse(d.kv('sync.status') ?? '{}') as Record<string, unknown>
  for (const key of ['lastError', 'paused', 'notice', 'shareReset']) if (status[key]) out.push(`${key}: ${String(status[key])}`)
  for (const key of ['quarantined', 'heldBack', 'savesWaiting', 'deletionsWaiting', 'replaceWaiting']) if (Number(status[key] ?? 0) > 0) out.push(`${key}: ${String(status[key])}`)
  if (d.kv('sync.upload')) out.push('an upload is under way')
  const log = d.read<{ table_name: string; row_id: string; op: string }>('SELECT DISTINCT table_name, row_id, op FROM change_log')
  if (log.length > 0) out.push(`${log.length} changes wait to be sent: ${log.slice(0, 5).map((l) => `${l.op} ${l.table_name}:${l.row_id}`).join(', ')}`)
  const quarantine = d.read<{ record_name: string; reason: string }>('SELECT record_name, reason FROM sync_quarantine')
  if (quarantine.length > 0) out.push(`quarantine: ${quarantine.map((q) => `${q.record_name} (${q.reason})`).join(', ')}`)
  return out
}

/** How two copies of the household differ, in words. */
export function differences(nameA: string, a: ReadonlyMap<string, BackupRow>, nameB: string, b: ReadonlyMap<string, BackupRow>): string[] {
  const out: string[] = []
  for (const [name, row] of a) {
    const other = b.get(name)
    if (!other) {
      out.push(`${name} "${String(row.title ?? row.name ?? row.text ?? '')}" is on ${nameA} and not on ${nameB}`)
      continue
    }
    const columns = [...new Set([...Object.keys(row), ...Object.keys(other)])].filter((c) => (row[c] ?? null) !== (other[c] ?? null))
    if (columns.length > 0) out.push(`${name} differs: ${columns.map((c) => `${c} is ${JSON.stringify(row[c])} on ${nameA}, ${JSON.stringify(other[c])} on ${nameB}`).join('; ')}`)
  }
  for (const [name, row] of b) if (!a.has(name)) out.push(`${name} "${String(row.title ?? row.name ?? row.text ?? '')}" is on ${nameB} and not on ${nameA}`)
  return out
}
