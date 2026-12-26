/**
 * What each person entered, changed and deleted, kept apart from the app (issue #416): it is taken from the rows on
 * the person's device just before and just after each action, never from `change_log` or any other sync state, which is
 * what is being tested. At the end `faults` compares it with the household every device shows.
 *
 * A row may be missing, or show an older version, only for a reason that docs/specs/household-sync.md gives. Each such
 * reason is one named branch below, with its section, and holds only for the rows it concerns.
 */
import type { BackupRow } from '../../../db/row-validator'
import { householdDateKey } from '../../../dates'
import { parseRecordName } from '../../codec'
import type { FamilyDevice } from './household'

type Rows = ReadonlyMap<string, BackupRow>

interface Version {
  row: BackupRow
  text: string
  by: string
  at: number
  /** The version the person changed, when the record knows it. */
  over: Version | null
  /** The person's device took the household in iCloud before this was sent (11.2, 12.4). */
  dropped: boolean
  /** Another device replaced the household in iCloud after this was entered (11.2). */
  overwritten: boolean
  /** The replacing device had this version: it counts again, also over versions entered before the Replace. */
  revivedAt: number | null
}

interface Deletion {
  by: string
  at: number
  what: string
  /** Undone: never sent before a join, or a Replace brought the row back. */
  undone: string | null
}

interface Entry {
  name: string
  table: string
  versions: Version[]
  deletions: Deletion[]
  /** Why the whole row may be missing, though nobody deleted it. */
  mayGo: string | null
}

/** The parents whose deletion takes the row with it (ON DELETE CASCADE), households apart. */
const PARENTS: Readonly<Record<string, readonly (readonly [column: string, table: string])[]>> = {
  list_items: [['list_id', 'lists']],
  event_members: [['event_id', 'events'], ['member_id', 'members']],
  task_members: [['task_id', 'tasks'], ['member_id', 'members']],
  events: [['recurrence_parent_id', 'events'], ['meal_id', 'meals']],
  task_completions: [['member_id', 'members']],
  reward_redemptions: [['member_id', 'members']],
}

/** References that are cleared when the row they name is deleted (ON DELETE SET NULL). */
const CLEARED: Readonly<Record<string, readonly (readonly [column: string, table: string])[]>> = {
  events: [['member_id', 'members']],
  tasks: [['assigned_member_id', 'members']],
  task_completions: [['task_id', 'tasks'], ['completed_by', 'members']],
  meals: [['recipe_id', 'recipes']],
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

const title = (row: BackupRow | undefined) => String(row?.title ?? row?.name ?? row?.text ?? row?.caption ?? '')

export class FamilyRecord {
  readonly entries = new Map<string, Entry>()
  /** Names that were in iCloud at some time (the test notes every save that landed). */
  readonly everInCloud = new Set<string>()
  /** Every amount a person put into the pantry, by name key: an upper bound for what may be there. */
  readonly pantryAdded = new Map<string, number>()
  private seq = 0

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
      e.versions.push({
        row,
        text: now,
        by: device.name,
        at,
        over: old === null ? null : (e.versions.findLast((v) => v.text === old) ?? null),
        dropped: false,
        overwritten: false,
        revivedAt: null,
      })
      ;(old === null ? done.entered : done.changed).push(name)
    }
    for (const name of before.keys()) {
      if (after.has(name)) continue
      this.entry(name).deletions.push({ by: device.name, at, what, undone: null })
      done.deleted.push(name)
    }
    return done
  }

  /** The device took the household in iCloud: what it had not sent is gone, and what it had deleted without sending it is back (11.2, 12.4). */
  joined(device: FamilyDevice, before: Rows, after: Rows, others: readonly Rows[]): void {
    const elsewhere = (name: string, t: string) => others.some((rows) => rows.has(name) && text(rows.get(name)!) === t)
    for (const [name, row] of before) {
      const now = after.get(name)
      if (now && text(now) === text(row)) continue
      const e = this.entry(name)
      if (!now && !this.everInCloud.has(name)) e.mayGo = 'never sent before its device joined (11.2)'
      let v = e.versions.findLast((x) => x.text === text(row)) ?? null
      while (v && v.by === device.name && !elsewhere(name, v.text) && !(now && text(now) === v.text)) {
        v.dropped = true
        v = v.over
      }
    }
    for (const name of after.keys()) {
      if (before.has(name)) continue
      for (const d of this.entries.get(name)?.deletions ?? []) if (d.by === device.name) d.undone ??= 'not sent before its device joined (11.2)'
    }
  }

  /** The device replaced the household in iCloud with its own (11.2): what it has counts again, and the rest may go. */
  replaced(rows: Rows): void {
    const at = ++this.seq
    for (const e of this.entries.values()) {
      const row = rows.get(e.name)
      if (!row) {
        e.mayGo = 'not on the device that replaced the household (11.2)'
        continue
      }
      for (const d of e.deletions) d.undone ??= 'the device that replaced the household had the row (11.2)'
      for (const v of e.versions) {
        if (v.text === text(row)) v.revivedAt = at
        else v.overwritten = true
      }
    }
  }

  /** The device merged its household with the one in iCloud (7.2 step 4): a row that it has and others deleted can be back. */
  merged(rows: Rows): void {
    for (const e of this.entries.values()) if (rows.has(e.name)) for (const d of e.deletions) d.undone ??= 'the device that merged had the row (7.2 step 4)'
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
      const standing = e.deletions.filter((d) => d.undone === null)
      // The same id entered again later (an undo, or a repeating meal's fixed ids) is not the deleted row coming back.
      const again = (d: Deletion) => e.versions.some((v) => v.at > d.at && v.over === null)
      const back = standing.find((d) => !again(d))
      if (back) out.push(`${e.name} "${title(row)}" is back: ${back.by} deleted it (${back.what})`)
      if (last && !this.valueExplained(e, row, final, byKey)) {
        out.push(`${e.name} shows a version that somebody had changed: ${text(row)}; entered: ${e.versions.map((v) => `[${v.by}${v.dropped ? ', dropped' : ''}${v.overwritten ? ', overwritten' : ''}] ${v.text}`).join(' ')}`)
      }
      // A removed member stays removed, whatever else was changed on them (8.4).
      if (e.table === 'members' && row.deleted_at === null && e.versions.some((v) => v.row.deleted_at !== null && !v.dropped && !v.overwritten && v.revivedAt === null)) {
        out.push(`${e.name} "${title(row)}" is a member again, though somebody removed them`)
      }
    }
    return out
  }

  private entry(name: string): Entry {
    let e = this.entries.get(name)
    if (!e) this.entries.set(name, (e = { name, table: parseRecordName(name)!.table, versions: [], deletions: [], mayGo: null }))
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

  private absenceExplained(e: Entry, final: Rows, byKey: ReadonlyMap<string, Entry[]>): boolean {
    if (e.deletions.length > 0 || e.mayGo) return true
    // 8.4: a row added under a parent that somebody else deleted, or that lost its place, goes with it.
    for (const v of e.versions) {
      for (const [column, table] of PARENTS[e.table] ?? []) {
        const id = v.row[column]
        if (typeof id !== 'string') continue
        const parent = this.entries.get(`${table}:${id}`)
        // Also when a Replace brought the parent back afterwards (11.2, #312): the row had gone with the deletion.
        if (!final.has(`${table}:${id}`) || (parent && parent.deletions.length > 0)) return true
      }
    }
    // 8.5: one row per natural key. Another row has, or had until a person deleted it, the key of this one.
    const entered = e.versions[0].at
    for (const key of this.keys(e)) {
      for (const other of byKey.get(key) ?? []) {
        if (other === e) continue
        if (final.has(other.name) || other.mayGo || other.deletions.some((d) => d.at > entered)) return true
      }
    }
    return false
  }

  private valueExplained(e: Entry, row: BackupRow, final: Rows, byKey: ReadonlyMap<string, Entry[]>): boolean {
    // 8.5: pantry items of one name are added up, so the row is nobody's own version; the amount is checked apart.
    if (e.table === 'pantry_items' && [...this.keys(e)].some((k) => (byKey.get(k)?.length ?? 0) > 1)) return true
    const plain = (r: BackupRow) => {
      const o: BackupRow = { ...r }
      for (const [column, table] of CLEARED[e.table] ?? []) if (o[column] !== null && !final.has(`${table}:${String(o[column])}`)) o[column] = null
      // 8.3: which series an edited occurrence is under is decided on its own; checked apart. 8.4: a removal is sticky; checked above.
      if (e.table === 'events') for (const c of ['recurrence_parent_id', 'original_start']) delete o[c]
      if (e.table === 'members') delete o.deleted_at
      return text(o)
    }
    const shown = plain(row)
    const superseded = (v: Version) =>
      e.versions.some((w) => w.over === v && w.text !== v.text && !w.dropped && !w.overwritten && (v.revivedAt === null || w.at > v.revivedAt))
    return e.versions.some((v) => plain(v.row) === shown && !superseded(v))
  }
}
