/**
 * What each person entered, changed and deleted, kept apart from the app (issue #416): it is taken from the rows on
 * the person's device just before and just after each action, never from `change_log` or any other sync state, which is
 * what is being tested. At the end `faults` compares it with the household every device shows.
 *
 * A row may be missing, or show an older version, only for a reason that docs/specs/household-sync.md gives. Each such
 * reason is one named branch below, with its section, and holds only for the rows it concerns.
 */
import type { BackupRow } from '../../../db/row-validator'
import type { EventRecord } from '../../../db/rows'
import { householdDateKey } from '../../../dates'
import { expandEventRows, seriesLineage } from '../../../recurrence'
import { parseRecordName } from '../../codec'
import type { FamilyDevice } from './household'

type Rows = ReadonlyMap<string, BackupRow>

interface Version {
  row: BackupRow
  text: string
  by: string
  at: number
  /** The device's own clock then, which its stamp is made from (8.3). */
  clock: number
  /** The version the person changed, when the record knows it. */
  over: Version | null
  /** There was no row of this id on the person's device before (`over` is also null when the version is not known). */
  fresh: boolean
  /** False when another version reads the same (a dinner moved away and back), so that it can be that one instead. */
  sure: boolean
  /** It was in iCloud at some time. */
  sent: boolean
  /** The rows on the person's device just before. */
  saw: Rows
  /** The person's device took the household in iCloud before this was sent (11.2, 12.4). */
  dropped: boolean
  /** Another device replaced the household in iCloud after this was entered (11.2). */
  overwritten: boolean
  /** The replacing device had this version: it counts again, also over versions entered before the Replace. */
  revivedAt: number | null
  /** The latest time that a stamp of that Replace can have. */
  revivedClock: number
}

interface Deletion {
  by: string
  at: number
  what: string
  /** Undone: never sent before a join, or a Replace brought the row back. */
  undone: string | null
  /** When it was undone: rows entered after that are not concerned by it. */
  until: number
  /** When iCloud got it: until then the other devices could still receive the row. */
  sentAt: number
}

interface Entry {
  name: string
  table: string
  versions: Version[]
  deletions: Deletion[]
  /** Why the whole row may be missing, though nobody deleted it. */
  mayGo: string | null
  /** The Replace that was the first to send this row: whoever has it from another device knows that Replace. */
  firstSentAt: number | null
  /** The Replaces that deleted this row, and the later Replace or merge that brought it back: its device's rows, and when it was done. */
  away: { back: Rows | null; until: number }[]
  /** The Replaces that a device lost touch with in the middle and that were the first to send this row: from when until when. */
  cutOff: { from: number; until: number }[]
}

/** A day that a person took out of a repeating event. */
interface DayGone {
  by: string
  at: number
  /** They deleted the row of the series, and which rows they had then. */
  whole: Rows | null
  /** Undone: not sent before a join, or a Replace or merge brought the day back, or was uploading it then. */
  undone: boolean
}

interface Moment {
  at: number
  sent: ReadonlySet<string>
}

/** Why a deletion is undone that no other device ever heard of. */
const NEVER_SENT = 'not sent before its device joined (11.2)'
const REPLACED = 'the device that replaced the household had the row (11.2)'
const STOPPED = 'a device that began to replace the household had the row (11.2)'
const BOTH_SPLIT = ' (two people split the series on the same day, and one deleted the new series)'
const DURING = 'deleted elsewhere while a Replace was uploading it (11.2)'
const MERGED = 'the device that merged had the row (7.2 step 4)'

/** The parents whose deletion takes the row with it (ON DELETE CASCADE), households apart. */
export const PARENTS: Readonly<Record<string, readonly (readonly [column: string, table: string])[]>> = {
  list_items: [['list_id', 'lists']],
  event_members: [['event_id', 'events'], ['member_id', 'members']],
  task_members: [['task_id', 'tasks'], ['member_id', 'members']],
  events: [['recurrence_parent_id', 'events'], ['meal_id', 'meals']],
  task_completions: [['member_id', 'members']],
  reward_redemptions: [['member_id', 'members']],
}

/** References that are cleared when the row they name is deleted (ON DELETE SET NULL). */
export const CLEARED: Readonly<Record<string, readonly (readonly [column: string, table: string])[]>> = {
  events: [['member_id', 'members']],
  tasks: [['assigned_member_id', 'members']],
  task_completions: [['task_id', 'tasks'], ['completed_by', 'members']],
  meals: [['recipe_id', 'recipes']],
  meal_series: [['recipe_id', 'recipes']],
  reward_redemptions: [['reward_id', 'rewards'], ['approved_by', 'members']],
  albums: [['cover_media_id', 'media']],
  media: [['album_id', 'albums']],
}

/** The natural key of a row (8.5), or null when its table has none. */
export function naturalKey(table: string, row: BackupRow, timezone: string): string | null {
  switch (table) {
    case 'event_members':
      return `${row.event_id}|${row.member_id}`
    case 'task_members':
      return `${row.task_id}|${row.member_id}`
    case 'pantry_items':
      return String(row.name_key)
    case 'meals':
      return `${row.date}|${row.meal_type}`
    case 'events':
      // An edited day of a repeating event (8.11 rule 7): also under a series that a split made of the first one.
      if (row.recurrence_parent_id && row.original_start) return `day|${seriesLineage(String(row.recurrence_parent_id)).root}|${row.original_start}`
      return row.meal_id ? `meal|${row.meal_id}` : null
    case 'task_completions':
      return row.task_id ? `${row.task_id}|${row.member_id}|${householdDateKey(new Date(String(row.completed_at)), timezone)}` : null
    default:
      return null
  }
}

const text = (row: BackupRow) => {
  const { updated_at: _, ...rest } = row
  return JSON.stringify(rest)
}

const isSeries = (name: string, row: BackupRow | undefined) => name.startsWith('events:') && !!row?.recurrence_rule

/** The days a repeating event has in the year after the story, by its rule and without its deleted days. */
function seriesDays(row: BackupRow | undefined): string[] {
  if (!row?.recurrence_rule) return []
  const series = { ...row, exdates: JSON.parse(String(row.exdates)) as string[] } as unknown as EventRecord
  return expandEventRows([series], '2026-11-25T00:00:00', '2027-12-01T00:00:00').map((e) => e.start_time.slice(0, 10))
}

const title = (row: BackupRow | undefined) => String(row?.title ?? row?.name ?? row?.text ?? row?.caption ?? '')

export class FamilyRecord {
  readonly entries = new Map<string, Entry>()
  /** Names that were in iCloud at some time (the test notes every save that landed). */
  private readonly everInCloud = new Set<string>()
  /** Every amount a person put into the pantry, by name key: an upper bound for what may be there. */
  readonly pantryAdded = new Map<string, number>()
  /** A series that a split made, and the series it was split from ("this and following" makes both changes at once). */
  private readonly splitFrom = new Map<string, string>()
  /** By the first series of those that splits made of one: every day that people gave it, and who took which out. */
  private readonly days = new Map<string, Map<string, DayGone[]>>()
  /** Every Replace and merge, by the device, and until when it uploaded. */
  private readonly uploads: { by: string; until: number }[] = []
  private seq = 0
  /** The Replace or merge that is under way: the device, and the rows it is uploading. */
  private replacing: { device: FamilyDevice; rows: Rows; at: number; fresh: Entry[]; breaks: number; merge: boolean } | null = null

  constructor(private readonly timezone: string) {}

  /** What a person's action did to the rows on their device. Returns the names it entered, changed and deleted. */
  acted(device: FamilyDevice, what: string, before: Rows, after: Rows): { entered: string[]; changed: string[]; deleted: string[] } {
    const done = { entered: [] as string[], changed: [] as string[], deleted: [] as string[] }
    const at = ++this.seq
    for (const [name, row] of after) {
      const was = before.get(name)
      const now = text(row)
      const old = was ? text(was) : null
      if (old === now) continue
      const e = this.entry(name)
      const same = e.versions.filter((v) => v.text === old)
      const own = e.versions.findLast((v) => v.by === device.name)
      e.versions.push({
        row,
        text: now,
        by: device.name,
        at,
        clock: device.now(),
        over: own?.text === old ? own! : (same.at(-1) ?? null),
        fresh: old === null,
        sure: same.length <= 1 || own === same.at(-1),
        sent: false,
        saw: before,
        dropped: false,
        overwritten: false,
        revivedAt: null,
        revivedClock: 0,
      })
      ;(old === null ? done.entered : done.changed).push(name)
    }
    for (const name of before.keys()) {
      if (after.has(name)) continue
      // 11.2, accepted: what another device deletes before the Replace has saved it comes back.
      const saved = this.replacing && this.replacing.device !== device && this.replacing.rows.has(name)
      this.entry(name).deletions.push({ by: device.name, at, what, undone: saved ? DURING : null, until: Infinity, sentAt: Infinity })
      done.deleted.push(name)
    }
    const made = done.entered.find((name) => isSeries(name, after.get(name)))
    const ended = [...done.changed, ...done.deleted].find((name) => isSeries(name, before.get(name)))
    if (made && ended) this.splitFrom.set(made, ended)
    this.noteDays(device, before, after, [...done.entered, ...done.changed, ...done.deleted])
    return done
  }

  /** The first of the series that splits made of one. */
  private rootOf(name: string): string {
    return seriesLineage(this.lineage(name).at(-1)!.slice('events:'.length)).root
  }

  /** The days of each repeating event, by its first series, that `rows` have in any of the series that splits made of it. */
  private familyDays(rows: Rows, only?: ReadonlySet<string>): Map<string, Set<string>> {
    const out = new Map<string, Set<string>>()
    for (const [name, row] of rows) {
      if (!name.startsWith('events:') || !row.recurrence_rule) continue
      const root = this.rootOf(name)
      if (!only || only.has(root)) out.set(root, new Set([...(out.get(root) ?? []), ...seriesDays(row)]))
    }
    return out
  }

  private noteDays(device: FamilyDevice, before: Rows, after: Rows, touched: readonly string[]): void {
    const names = touched.filter((name) => name.startsWith('events:') && (before.get(name)?.recurrence_rule || after.get(name)?.recurrence_rule))
    const roots = new Set(names.map((name) => this.rootOf(name)))
    const [had, has] = [this.familyDays(before, roots), this.familyDays(after, roots)]
    // 11.2, accepted: what another device deletes before the Replace has saved it comes back.
    const saved = this.replacing && this.replacing.device !== device ? this.familyDays(this.replacing.rows, roots) : null
    for (const root of roots) {
      const days = this.days.get(root) ?? new Map<string, DayGone[]>()
      this.days.set(root, days)
      for (const day of has.get(root) ?? []) if (!days.has(day)) days.set(day, [])
      for (const day of had.get(root) ?? []) if (!has.get(root)?.has(day)) days.get(day)!.push({ by: device.name, at: this.seq, whole: names.some((n) => !after.has(n)) ? before : null, undone: !!saved?.get(root)?.has(day) })
    }
  }

  /** What `rows` have of the days that somebody took out is back for a reason. */
  private daysUndone(rows: Rows, by?: string): void {
    const has = this.familyDays(rows)
    for (const [root, days] of this.days) {
      for (const [day, gone] of days) if (has.get(root)?.has(day)) for (const g of gone) if (by === undefined || g.by === by) g.undone = true
    }
  }

  /**
   * The days of every repeating event (8.11): one that nobody took out is there, whatever others did to the series
   * meanwhile, and one that somebody took out is not.
   */
  private dayFaults(final: Rows): string[] {
    const out: string[] = []
    const has = this.familyDays(final)
    for (const [root, days] of this.days) {
      const name = title(this.entries.get(`events:${root}`)?.versions.at(-1)?.row)
      for (const [day, gone] of days) {
        if (!has.get(root)?.has(day)) {
          if (gone.length > 0) continue
          // 11.2, accepted for the whole of a series, but not for the later days of one that is still there.
          const went = this.wentAll(root, day)
          if (!went || has.has(root)) out.push(`a day of a series is missing: "${name}" ${day} of ${root}, and nobody deleted it${went ? ' (a Replace deleted the new series that had it)' : ''}`)
          continue
        }
        // 8.11, accepted: the new series of a split stays when somebody deletes the whole old one without knowing of it.
        const other = (g: DayGone) => {
          const had = g.whole ?? this.thenDeleted(g)
          return !!had && [...final].some(([n, row]) => n.startsWith('events:') && this.rootOf(n) === root && !had.has(n) && seriesDays(row).includes(day))
        }
        const back = gone.filter((g) => !g.undone && !other(g)).sort((a, b) => Number(this.wholeRow(root, a.at)) - Number(this.wholeRow(root, b.at)))[0]
        if (back) out.push(`a day deleted from a series is back: "${name}" ${day} of ${root}, deleted on ${back.by}${this.wholeRow(root, back.at) ? ' (a merge or a Replace chose the version that had it)' : [...this.entries.values()].some((e) => this.rootOf(e.name) === root && this.bothSplit(e, back.by, back.at)) ? BOTH_SPLIT : ''}`)
      }
    }
    return out
  }

  /** Known fault: `by` deleted at `at` the new series of their split before it was sent, and another person had split the series on the same day. */
  private bothSplit(e: Entry, by: string, at: number): boolean {
    if (!e.name.startsWith('events:') || seriesLineage(e.name.slice('events:'.length)).day === null || !e.deletions.some((d) => d.by === by && d.at === at)) return false
    const made = (mine: boolean) => e.versions.some((v) => v.fresh && (v.by === by) === mine)
    return made(true) && made(false) && !e.versions.some((v) => v.by === by && v.sent)
  }

  /** The rows of a person who took a day out of a series and deleted the whole series before iCloud had heard of the first. */
  private thenDeleted(g: DayGone): Rows | null {
    for (const e of this.entries.values()) {
      const v = e.versions.find((x) => x.at === g.at && !x.sent && isSeries(e.name, x.row))
      if (v && e.deletions.some((d) => d.by === g.by && d.at > g.at)) return v.saw
    }
    return null
  }

  /** 11.2: whether a series that had the day is gone because it was never sent, or was not on a device that replaced the household. */
  private wentAll(root: string, day: string): boolean {
    return [...this.entries.values()].some((e) => e.mayGo && e.name.startsWith('events:') && this.rootOf(e.name) === root && e.versions.some((v) => seriesDays(v.row).includes(day)))
  }

  /**
   * 8.11, known fault: whether a merge (7.2 step 4) or a Replace (11.2 step 2) chose between the version of a series that
   * a person made at `at` and one that somebody else made without knowing of it. They decide on whole rows, so a deleted
   * day or an end can be lost.
   */
  private wholeRow(root: string, at: number): boolean {
    return [...this.entries.values()].some((e) => {
      if (!e.name.startsWith('events:') || this.rootOf(e.name) !== root) return false
      const v = e.versions.find((x) => x.at === at)
      if (!v) return false
      const apart = e.versions.filter((w) => w.by !== v.by && !this.chainOf(v).has(w) && !this.chainOf(w).has(v))
      return apart.some((w) => this.uploads.some((m) => (m.by === v.by || m.by === w.by) && v.at <= m.until && w.at <= m.until))
    })
  }

  /** The series that a series came from by splits, itself first. */
  private lineage(name: string): string[] {
    const out = [name]
    for (let from = this.splitFrom.get(name); from; from = this.splitFrom.get(from)) out.push(from)
    return out
  }

  /**
   * How two series of the household came from one by splits, or null when they did not. Splits made one after the other
   * share out the days, so a day that both have shows twice.
   */
  splitApart(a: string, b: string, final: Rows): string | null {
    const [as, bs] = [this.lineage(a), this.lineage(b)]
    const root = as.find((name) => bs.includes(name))
    if (!root) return null
    const last = (name: string) => this.entries.get(name)!
    /** Whether the version of the split series that `row` is lost the end which the split that made `made` gave it. */
    const lostEnd = (made: string, row: BackupRow | undefined): boolean => {
      const end = last(root).versions.find((v) => v.at === last(made).versions[0].at)
      if (!end || !row || this.chain(last(root), row).has(end)) return false
      // Only to a version made without it, or to a Replace that had not seen it (11.2), not to nothing.
      return last(root).versions.some((v) => !this.chainOf(v).has(end) && (v.revivedAt !== null || !this.chainOf(end).has(v)))
    }
    const LOST = '(another change of the old series won over its end)'
    if (root !== a && root !== b) {
      const [x, y] = [as[as.indexOf(root) - 1], bs[bs.indexOf(root) - 1]].sort((m, n) => last(m).versions[0].at - last(n).versions[0].at)
      if (this.enteredApart(x, y)) return '(split on two devices, neither had the other split)'
      return lostEnd(x, last(y).versions[0].saw.get(root)) ? LOST : '(split one after the other)'
    }
    const first = root === a ? bs[bs.indexOf(a) - 1] : as[as.indexOf(b) - 1]
    if (!lostEnd(first, final.get(root))) return '(the old series has its end, or nothing else changed it)'
    // Known fault: a Replace put the old series back without its end (11.2), and somebody changed that version.
    const row = final.get(root)!
    return last(root).versions.some((v) => v.revivedAt !== null && v.row.recurrence_rule === row.recurrence_rule && v.text !== text(row)) ? '(a Replace had put the old series back without its end, and somebody changed it then)' : LOST
  }

  /** The version of a row that the household shows, and those it was made from. */
  private chain(e: Entry, row: BackupRow): Set<Version> {
    return this.chainOf(e.versions.findLast((x) => x.text === text(row)) ?? null)
  }

  private chainOf(version: Version | null): Set<Version> {
    const from = new Set<Version>()
    for (let v = version; v && !from.has(v); v = v.over) from.add(v)
    return from
  }

  /** The device took the household in iCloud: what it had not sent is gone, and what it had deleted without sending it is back (11.2, 12.4). */
  joined(device: FamilyDevice, before: Rows, after: Rows, others: readonly Rows[]): void {
    const elsewhere = (name: string, t: string) => others.some((rows) => rows.has(name) && text(rows.get(name)!) === t)
    for (const e of this.entries.values()) {
      const now = after.get(e.name)
      if (before.has(e.name) && !now && !this.everInCloud.has(e.name)) e.mayGo = 'never sent before its device joined (11.2)'
      // Entered and deleted here without a word to iCloud: a request that was under way at the turn-off can still land (8.10).
      if (!this.everInCloud.has(e.name)) for (const d of e.deletions) if (d.by === device.name) d.undone ??= NEVER_SENT
      // From this device's last version back to one that iCloud or another device has: those were not sent.
      let v = e.versions.findLast((x) => x.by === device.name) ?? null
      while (v && v.by === device.name && !elsewhere(e.name, v.text) && !(now && text(now) === v.text)) {
        v.dropped = true
        v = v.over
      }
    }
    this.daysUndone(after, device.name)
    for (const name of after.keys()) {
      if (before.has(name)) continue
      for (const d of this.entries.get(name)?.deletions ?? []) if (d.by === device.name) d.undone ??= NEVER_SENT
    }
  }

  /** iCloud has this version of a row now. */
  reached(name: string, row: BackupRow): void {
    this.everInCloud.add(name)
    for (const v of this.entries.get(name)?.versions ?? []) {
      if (Object.keys(v.row).every((c) => c === 'updated_at' || v.row[c] === (row[c] ?? null))) v.sent = true
    }
  }

  /** iCloud has deleted this row now. */
  gone(name: string): void {
    for (const d of this.entries.get(name)?.deletions ?? []) d.sentAt = Math.min(d.sentAt, this.seq)
  }

  /** Whether a version of this row was ever in iCloud. */
  wasSent(name: string): boolean {
    return this.everInCloud.has(name)
  }

  /** Now: the latest thing that anybody did, and what has been in iCloud. */
  moment(): Moment {
    return { at: this.seq, sent: new Set(this.everInCloud) }
  }

  /**
   * The device replaced the household in iCloud with its own (11.2): what it has counts again, and the rest may go.
   * `since`: the moment when the person turned sharing on.
   */
  replaced(device: FamilyDevice, rows: Rows, since: Moment): void {
    this.uploaded()
    const at = ++this.seq
    const fresh = [...this.entries.values()].filter((e) => rows.has(e.name) && !since.sent.has(e.name))
    for (const e of fresh) e.firstSentAt = at
    this.replacing = { device, rows, at, fresh, breaks: device.breaks, merge: false }
    this.daysUndone(rows)
    for (const e of this.entries.values()) {
      const row = rows.get(e.name)
      if (!row) {
        // A row that never was in iCloud is not deleted there: its device still sends it.
        if (this.everInCloud.has(e.name)) {
          e.mayGo = 'not on the device that replaced the household (11.2)'
          e.away.push({ back: null, until: Infinity })
        }
        continue
      }
      for (const a of e.away) a.back ??= rows
      for (const d of e.deletions) d.undone ??= d.at > since.at ? DURING : REPLACED
      for (const v of e.versions) {
        if (v.text === text(row)) [v.revivedAt, v.revivedClock] = [at, Infinity]
        else v.overwritten = true
      }
    }
  }

  /** The Replace has finished, or was given up: from now on the others receive it. */
  uploaded(finished = true): void {
    if (!this.replacing) return
    const { device, at, fresh, breaks, merge } = this.replacing
    this.replacing = null
    this.uploads.push({ by: device.name, until: this.seq })
    if (device.breaks > breaks) for (const e of fresh) e.cutOff.push({ from: at, until: this.seq })
    for (const e of this.entries.values()) {
      // The stamp of a Replace is later than the version in iCloud too, also when that one is from a clock ahead (11.2 step 3).
      const latest = Math.max(device.now(), ...e.versions.filter((v) => v.at < at).map((v) => v.clock + 1))
      if (!merge) for (const v of e.versions) if (v.revivedAt === at) v.revivedClock = latest
      for (const a of e.away) {
        if (!a.back || a.until !== Infinity) continue
        if (finished) a.until = this.seq
        else a.back = null
      }
      for (const d of e.deletions) {
        if (d.undone === null || d.until !== Infinity) continue
        // Nobody has the row back yet when it was given up.
        if (finished) d.until = this.seq
        else if (d.undone === REPLACED) d.undone = STOPPED
      }
    }
  }

  /** The device whose Replace is under way. */
  get uploader(): FamilyDevice | null {
    return this.replacing?.device ?? null
  }

  /** The device merged its household with the one in iCloud (7.2 step 4): a row that it has and others deleted can be back. */
  merged(device: FamilyDevice, rows: Rows): void {
    this.uploaded()
    this.daysUndone(rows)
    const at = ++this.seq
    this.replacing = { device, rows, at, fresh: [], breaks: device.breaks, merge: true }
    for (const e of this.entries.values()) {
      const row = rows.get(e.name)
      if (row) for (const a of e.away) a.back ??= rows
      if (!row || e.deletions.length === 0) continue
      for (const d of e.deletions) if (d.undone === null || d.undone === STOPPED) d.undone = MERGED
      // It is back as that device has it: a version in iCloud to compare with is gone (#443).
      for (const v of e.versions) if (v.text === text(row)) [v.revivedAt, v.revivedClock] = [at, device.now()]
    }
  }

  /** Whether two rows were each entered on a device that did not have the other one yet. */
  enteredApart(a: string, b: string): boolean {
    const [x, y] = [a, b].map((name) => this.entries.get(name)?.versions[0])
    return !!x && !!y && !x.saw.has(b) && !y.saw.has(a)
  }

  /**
   * Whether an edited day is back that somebody had deleted with its series or a part of it, or as a day of it, while
   * the change of the series stayed. 7.2 step 4, known limit: the merging device still had the day, and the later version
   * of the series won. 11.2, accepted: the same for what somebody deletes while a Replace is under way.
   */
  broughtBack(override: string): boolean {
    const e = this.entries.get(override)
    const series = new Set(e?.versions.map((v) => `events:${String(v.row.recurrence_parent_id)}`))
    return !!e?.deletions.some((d) => (d.undone === MERGED || d.undone === DURING) && [...series].some((name) => this.entries.get(name)?.versions.some((v) => v.at === d.at)))
  }

  /**
   * Whether an edited day came to a change of its series (`is`: the day deleted, or the series ended before it) from a
   * device that did not have the change, made on a device that did not have the edited day. The series can be one that
   * the day was under before a later split moved both.
   */
  cameApart(override: string, is: (series: BackupRow) => boolean): boolean {
    const entered = this.entries.get(override)?.versions[0]
    if (!entered) return false
    const series = new Set(this.entries.get(override)!.versions.map((v) => `events:${String(v.row.recurrence_parent_id)}`))
    return [...series].some((name) => {
      const seen = entered.saw.get(name)
      return this.entries.get(name)?.versions.some((v) => is(v.row) && v.over !== null && !is(v.over.row) && !v.saw.has(override) && !!seen && !is(seen))
    })
  }

  /** Whether a Replace put an edited day back under a series that another device, on which the day was under a later one, ended before it. */
  putBack(override: string, series: string, is: (series: BackupRow) => boolean): boolean {
    const id = series.slice('events:'.length)
    const back = this.entries.get(override)?.versions.find((v) => v.revivedAt !== null && v.row.recurrence_parent_id === id)
    const ended = this.entries.get(series)?.versions.some((v) => {
      const there = v.saw.get(override)
      return is(v.row) && v.at > (back?.revivedAt ?? Infinity) && there !== undefined && there.recurrence_parent_id !== id
    })
    return !!ended
  }

  /**
   * The least that the household can have of a pantry item (8.5). Rows of one name are added up, so there is never less
   * than the smallest amount that the name ever had on a device; and as long as nobody changed or deleted one of the
   * rows, nor a Replace or a join dropped one, there is all that people put in. (After such a change nobody can tell
   * from outside which amounts a row had taken in already.)
   */
  pantryLeast(key: string): number {
    const rows = [...this.entries.values()].filter((e) => e.table === 'pantry_items' && e.versions.some((v) => v.row.name_key === key))
    const amounts = rows.flatMap((e) => e.versions.filter((v) => v.row.name_key === key).map((v) => Number(v.row.quantity ?? 0)))
    const untouched = rows.every((e) => e.versions.length === 1 && e.deletions.length === 0 && !e.mayGo && !e.versions[0].dropped)
    return untouched ? amounts.reduce((a, b) => a + b, 0) : Math.min(...amounts)
  }

  /**
   * Whether the person who added this photo deleted it before its file was sent, and joined before the deletion was sent:
   * the row is back (11.2), and nobody has the file ("Not shared yet", section 9).
   */
  photoNeverSent(name: string): boolean {
    const e = this.entries.get(name)
    return !!e && e.deletions.some((d) => d.undone === NEVER_SENT && d.by === e.versions[0]?.by)
  }

  /**
   * How much of the pantry item `key` can count twice because an item was renamed to it, which took over the amount of
   * the one that had the name, while another device changed the renamed item without knowing (KNOWN_FAULTS); 0 when
   * nothing like it happened.
   */
  renamedMeanwhile(key: string): number {
    const items = [...this.entries.values()].filter((e) => e.table === 'pantry_items')
    let twice = 0
    for (const e of items) {
      for (const v of e.versions) {
        if (v.row.name_key !== key || !v.over || v.over.row.name_key === key) continue
        const taken = items.find((o) => o !== e && v.saw.get(o.name)?.name_key === key && o.deletions.some((d) => d.at === v.at))
        const apart = e.versions.some((w) => w.by !== v.by && !this.chainOf(v).has(w) && !this.chainOf(w).has(v))
        if (taken && apart) twice += Number(v.saw.get(taken.name)!.quantity ?? 0)
      }
    }
    return twice
  }

  /** What the household at the end has wrong against this record; empty when all is as entered. */
  faults(final: Rows): string[] {
    const out: string[] = []
    const byKey = new Map<string, Entry[]>()
    for (const e of this.entries.values()) {
      for (const key of this.keys(e)) byKey.set(key, [...(byKey.get(key) ?? []), e])
    }
    for (const name of final.keys()) if (!this.entries.has(name)) out.push(`${name} "${title(final.get(name))}" is there, though nobody entered it`)
    for (const e of this.entries.values()) {
      const row = final.get(e.name)
      const last = e.versions.at(-1)
      if (!row) {
        if (last && !this.absenceExplained(e, final, byKey)) out.push(`${e.name} "${title(last.row)}" is missing: ${last.by} entered it and nobody deleted it`)
        continue
      }
      const standing = e.deletions.filter((d) => d.undone === null && !this.followed(e, d))
      // The same id entered again later (an undo, or a repeating meal's fixed ids) is not the deleted row coming back.
      const again = (d: Deletion) => e.versions.some((v) => v.at > d.at && v.fresh)
      const back = standing.find((d) => !again(d))
      if (back) out.push(`${e.name} "${title(row)}" is back: ${back.by} deleted it (${back.what})${this.bothSplit(e, back.by, back.at) ? BOTH_SPLIT : ''}`)
      if (last && !this.valueExplained(e, row, final, byKey)) {
        out.push(`${e.name} shows a version that somebody had changed${this.lostToCutOff(e, row)}: ${text(row)}; entered: ${e.versions.map((v) => `[${v.by}${v.dropped ? ', dropped' : ''}${v.overwritten ? ', overwritten' : ''}] ${v.text}`).join(' ')}`)
      }
      if (e.table === 'members' && row.deleted_at !== null && !e.versions.some((v) => v.row.deleted_at !== null)) {
        out.push(`${e.name} "${title(row)}" is not a member any more, though nobody removed them`)
      }
      // A removed member stays removed, whatever else was changed on them (8.4).
      if (e.table === 'members' && row.deleted_at === null && e.versions.some((v) => v.row.deleted_at !== null && !v.dropped && !v.overwritten && v.revivedAt === null)) {
        out.push(`${e.name} "${title(row)}" is a member again, though somebody removed them`)
      }
    }
    return [...out, ...this.dayFaults(final)]
  }

  private entry(name: string): Entry {
    let e = this.entries.get(name)
    if (!e) this.entries.set(name, (e = { name, table: parseRecordName(name)!.table, versions: [], deletions: [], mayGo: null, firstSentAt: null, away: [], cutOff: [] }))
    return e
  }

  private keys(e: Entry): Set<string> {
    const out = new Set<string>()
    for (const v of e.versions) {
      const key = naturalKey(e.table, v.row, this.timezone)
      if (key !== null) out.add(`${e.table}|${key}`)
    }
    return out
  }

  /** `asked`: the rows whose place this one took, so that two rows that are both gone do not explain each other. */
  private absenceExplained(e: Entry, final: Rows, byKey: ReadonlyMap<string, Entry[]>, asked: readonly Entry[] = []): boolean {
    if (e.mayGo) return true
    // A deletion that never left its device does not explain that a row in iCloud is gone.
    if (e.deletions.some((d) => d.undone !== NEVER_SENT || !this.everInCloud.has(e.name))) return true
    // 8.4: a row added under a parent that somebody else deleted, or that lost its place, goes with it.
    for (const v of e.versions) {
      for (const [column, table] of PARENTS[e.table] ?? []) {
        const id = v.row[column]
        if (typeof id !== 'string') continue
        const parent = this.entries.get(`${table}:${id}`)
        // Also when a Replace brought the parent back afterwards (11.2, #312): the row had gone with the deletion.
        if (!final.has(`${table}:${id}`) || (parent && this.wentWith(parent, e.versions[0].at))) return true
        // The same when it was a Replace that deleted the parent, and the device that brought it back never had this row.
        if (parent?.away.some((a) => a.back && !a.back.has(e.name) && e.versions[0].at < a.until)) return true
      }
    }
    if (e.table === 'events' && !e.versions[0].row.meal_id) {
      const days = this.days.get(this.rootOf(e.name))
      // 8.11 rule 6: an edited day that somebody deleted goes.
      const { recurrence_parent_id: series, original_start: slot } = e.versions[0].row
      if (series && this.days.get(this.rootOf(`events:${String(series)}`))?.get(String(slot).slice(0, 10))?.length) return true
      // 8.11 rules 3 and 4: the new series of a split goes when others deleted all its days, or a split at the same time has them.
      const { root, day } = seriesLineage(e.name.slice('events:'.length))
      const later = [...final].filter(([n]) => n > e.name && n.startsWith(`events:${root}.`)).flatMap(([, row]) => seriesDays(row))
      if (day && seriesDays(e.versions.at(-1)!.row).every((x) => days?.get(x)?.length || later.includes(x))) return true
    }
    // 8.5: one row per natural key. Another row has, or had until a person deleted it, the key of this one.
    const entered = e.versions[0].at
    for (const key of this.keys(e)) {
      for (const other of byKey.get(key) ?? []) {
        if (other === e || asked.includes(other)) continue
        if (!this.metOn(key, e, other)) continue
        // 8.4: a deletion that iCloud did not have yet when this row was entered also takes what was merged into its row.
        if (final.has(other.name) || other.mayGo || other.deletions.some((d) => d.at > entered || d.sentAt >= entered)) return true
        // The other row moved on, and lost its next place to a third one.
        if (other.deletions.length === 0 && this.absenceExplained(other, final, byKey, [...asked, e])) return true
      }
    }
    return false
  }

  /** 8.4: a deletion that only followed from the one of a row it goes with is undone with that one, by a Replace or a merge. */
  private followed(e: Entry, d: Deletion): boolean {
    return e.versions.some((v) =>
      (PARENTS[e.table] ?? []).some(([column, table]) =>
        this.entries.get(`${table}:${String(v.row[column])}`)?.deletions.some((p) => p.at === d.at && p.undone !== null && p.undone !== NEVER_SENT)
      )
    )
  }

  /** The fault of KNOWN_FAULTS that explains why an edit of this row is lost, or nothing. */
  private lostToCutOff(e: Entry, row: BackupRow): string {
    const shown = e.versions.findLast((v) => v.text === text(row))
    const lost = (c: { from: number; until: number }) => e.versions.some((w) => w.over === shown && w.at > c.from && w.at <= c.until && w.by !== shown?.by)
    return shown && e.cutOff.some((c) => shown.at < c.from && lost(c)) ? ' (a Replace that was cut off sent its new row again)' : ''
  }

  /** Whether a deletion of `parent` took a row with it that was entered at `entered`: it came later, or still stood then. */
  private wentWith(parent: Entry, entered: number): boolean {
    return parent.deletions.some((d) => {
      if (d.undone === NEVER_SENT) return false
      const again = parent.versions.find((v) => v.fresh && v.at > d.at)
      return entered < (d.undone === null ? (again?.at ?? Infinity) : d.until)
    })
  }

  /** Whether two rows had this natural key at once: `other` had not left it yet, as far as the device knew that gave it to `e`. */
  private metOn(key: string, e: Entry, other: Entry): boolean {
    const has = (row: BackupRow) => `${e.table}|${naturalKey(e.table, row, this.timezone)}` === key
    return e.versions.some((v) => {
      if (!has(v.row) || (v.over && has(v.over.row))) return false
      const seen = v.saw.get(other.name)
      const left = seen && !has(seen) ? this.chain(other, seen) : null
      return other.versions.some((w) => has(w.row) && !left?.has(w))
    })
  }

  private valueExplained(e: Entry, row: BackupRow, final: Rows, byKey: ReadonlyMap<string, Entry[]>): boolean {
    // 8.5: pantry items of one name are added up, so the row is nobody's own version; the amount is checked apart.
    if (e.table === 'pantry_items' && [...this.keys(e)].some((k) => (byKey.get(k)?.length ?? 0) > 1)) return true
    const plain = (r: BackupRow, at = Infinity) => {
      const o: BackupRow = { ...r }
      for (const [column, table] of CLEARED[e.table] ?? []) {
        if (o[column] === null) continue
        const named = `${table}:${String(o[column])}`
        const known = this.entries.get(named)
        // Also when a Replace or a merge brought the named row back afterwards (11.2, 7.2 step 4): the reference was cleared by then.
        if (!final.has(named) || (row[column] === null && known && this.wentWith(known, at))) o[column] = null
      }
      // 8.3: which series an edited occurrence is under is decided on its own; checked apart. 8.4: a removal is sticky; checked above.
      if (e.table === 'events') for (const c of ['recurrence_parent_id', 'original_start']) delete o[c]
      // 8.11: the end and the deleted days of a series are merged; checked apart.
      if (e.table === 'events' && o.recurrence_rule !== null) for (const c of ['recurrence_rule', 'exdates']) delete o[c]
      if (e.table === 'members') delete o.deleted_at
      return text(o)
    }
    const shown = plain(row)
    // 8.3: an edit made on another device before it received the Replace is concurrent with it, and the later stamp wins,
    // by the clocks of the two devices. By its own clock such an edit is not later than the end of the upload.
    // Whoever has a row that this Replace was the first to send knows the Replace, unless it was cut off and sent the row
    // again: an edit made after its end by somebody who had only the first copy is concurrent with the second.
    const knew = (w: Version, v: Version) => e.firstSentAt === v.revivedAt && !e.cutOff.some((c) => c.from === v.revivedAt && w.at > c.until)
    const beats = (w: Version, v: Version) => v.revivedAt === null || (w.at > v.revivedAt && (w.clock > v.revivedClock || knew(w, v)))
    // 8.4: a device that gets a row naming a deleted one clears the reference, and that is a change of its own. It is
    // concurrent with an edit made while the named row was still there, and the later stamp wins (8.3).
    const cleared = (w: Version, v: Version) =>
      (CLEARED[e.table] ?? []).some(([column, table]) => row[column] === null && v.row[column] !== null && w.saw.has(`${table}:${String(v.row[column])}`))
    // 11.2, 7.2 step 4: a change that only cleared the reference to a row somebody deleted goes with that deletion, when a
    // Replace or a merge brings the row back.
    const undone = (w: Version, v: Version) => {
      const back = (CLEARED[e.table] ?? []).filter(([column, table]) => {
        const named = this.entries.get(`${table}:${String(v.row[column])}`)
        return w.row[column] === null && named?.deletions.some((d) => d.at === w.at && d.undone !== null)
      })
      return back.length > 0 && text({ ...w.row, ...Object.fromEntries(back.map(([column]) => [column, v.row[column]])) }) === v.text
    }
    // 8.4: an edit that waits is dropped when somebody deleted the row it goes with (its list); a Replace or a merge that
    // brings that one back brings this one as iCloud has it.
    const dropped = (w: Version) =>
      !w.sent &&
      (PARENTS[e.table] ?? []).some(([column, table]) =>
        this.entries.get(`${table}:${String(w.row[column])}`)?.deletions.some((d) => d.by !== w.by && d.undone !== null && d.undone !== NEVER_SENT && w.at < d.until)
      )
    // 8.4: a removal is sticky, and the device that made it stamps the version it merges it with anew. An edit of the
    // removed member made elsewhere without knowing the removal is concurrent with that, and the later stamp wins (8.3).
    const removedMeanwhile = (w: Version) =>
      e.table === 'members' &&
      row.deleted_at !== null &&
      w.row.deleted_at === null &&
      e.versions.some((x) => x.row.deleted_at === row.deleted_at && x.by !== w.by && x.at < w.at && !this.chainOf(w).has(x))
    const superseded = (v: Version) =>
      e.versions.some((w) => w.over === v && w.sure && w.text !== v.text && !w.dropped && !w.overwritten && beats(w, v) && !cleared(w, v) && !undone(w, v) && !dropped(w) && !removedMeanwhile(w))
    return e.versions.some((v) => plain(v.row, v.at) === shown && !superseded(v))
  }
}
