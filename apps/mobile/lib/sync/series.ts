/**
 * Repeating events that two people change at the same time (docs/specs/household-sync.md 8.11, #453, #454, #455): the
 * merge of the deleted days and the end of a series, and what follows from it for the series that splits made and for the
 * edited days. The merge is a pure function. `settleSeries` runs after a batch is written and reads only the rows, so
 * every device comes to the same result.
 */
import type { Driver } from '../db/driver'
import { sameRule } from '../event-repeat'
import {
  isDeletedFromMark,
  isDeletedSlot,
  isSeriesOccurrence,
  seriesEndBound,
  seriesLineage,
  shiftWallClock,
  splitRule,
  wallClockDiffMs,
} from '../recurrence'
import { keyWinner } from './merge'

/** What is merged of a series: its repeat rule with the end in it, its deleted days, and the start they are counted from. */
export interface SeriesVersion {
  rule: string
  start: string
  exdates: string[]
}

/** The series in an events row (one read from the database, or one a record holds), or null when it is not one. */
export function seriesVersion(row: Readonly<Record<string, unknown>> | null | undefined): SeriesVersion | null {
  if (!row || typeof row.recurrence_rule !== 'string' || typeof row.start_time !== 'string') return null
  return { rule: row.recurrence_rule, start: row.start_time, exdates: exdatesOf(row.exdates) }
}

function exdatesOf(text: unknown): string[] {
  try {
    const list: unknown = JSON.parse(String(text))
    return Array.isArray(list) ? list.filter((x): x is string => typeof x === 'string') : []
  } catch {
    return []
  }
}

// --- days and ends ------------------------------------------------------------------------

const dayOf = (wallClock: string) => wallClock.slice(0, 10)
const LAST_SECOND = 'T23:59:59'
const moveDay = (day: string, days: number) => dayOf(shiftWallClock(`${day}T00:00:00`, days * 86_400_000))
const daysBetween = (from: string, to: string) => wallClockDiffMs(`${to}T00:00:00`, `${from}T00:00:00`) / 86_400_000
const uniqueSorted = (xs: readonly string[]) => [...new Set(xs)].sort()

const isEnd = (part: string) => /^\s*(COUNT|UNTIL)=/i.test(part)
const endOf = (rule: string) => rule.replace(/^RRULE:/i, '').split(';').filter(isEnd).join(';').trim().toUpperCase()
function withoutEnd(rule: string): string {
  const prefix = /^RRULE:/i.exec(rule)?.[0] ?? ''
  return prefix + rule.slice(prefix.length).split(';').filter((p) => !isEnd(p)).join(';')
}

/** The last day a series can have; null when it does not end. */
function lastDay({ rule, start }: { rule: string; start: string }): string | null {
  const bound = seriesEndBound(rule, start)
  if (bound === null) return null
  // An UNTIL at the start of a day leaves out that day.
  return `${dayOf(bound)}${start.slice(10)}` > bound ? moveDay(dayOf(bound), -1) : dayOf(bound)
}

/** Whether a series that ends on day `a` ends sooner than one that ends on day `b` (null: never). */
const sooner = (a: string | null, b: string | null) => a !== null && (b === null || a < b)

/** The rule of a series that has no day after the time `last` any more. One with no day before that keeps the rule and never shows. */
function endedAfter(rule: string, start: string, last: string): string {
  const day = dayOf(last)
  const next = `${day}${start.slice(10)}` > last ? day : moveDay(day, 1)
  return splitRule(rule, start, `${next}T00:00:00`).before ?? `${withoutEnd(rule)};UNTIL=${moveDay(next, -1).replace(/-/g, '')}T235959Z`
}

// --- rule 1: two versions of a series -------------------------------------------------------

/** What the two sides did to days that the merged series no longer has: the series that a split made of them takes it over (rule 4). */
export interface SeriesRest {
  /** The last day of the merged series. Its deleted days can be later. */
  after: string
  /** The mark after which either version deleted every day, up to `was`, the last day that both knew. */
  deletedFrom: { won: string | null; lost: string | null; was: string | null } | null
  /** The end that one side gave the series while the other split it: the day the series had ended on, and the new one. */
  end: { was: string | null; now: string | null } | null
}

export interface SeriesMerge {
  rule: string
  exdates: string[]
  /** Null when neither side made the series end sooner. */
  rest: SeriesRest | null
}

/**
 * The repeat rule and the deleted days of a series that changed on two devices at the same time (8.11 rule 1). `won` is
 * the version that wins on its stamp (8.3), which every other column comes from, and `base` the last version that both
 * were made from, when this device knows it.
 */
export function mergeSeries(base: SeriesVersion | null, won: SeriesVersion, lost: SeriesVersion): SeriesMerge {
  /** The days a version deleted since `base`, as that version counts them. */
  const added = (v: SeriesVersion) => {
    const had = new Set(base ? base.exdates.map((x) => shiftWallClock(x, wallClockDiffMs(v.start, base.start))) : [])
    return v.exdates.filter((x) => !had.has(x))
  }
  const moved = wallClockDiffMs(won.start, lost.start)
  const [byWon, byLost] = [added(won), added(lost).map((x) => shiftWallClock(x, moved))]

  const was = base ? lastDay(base) : null
  const [wonLast, lostLast] = [lastDay(won), lastDay(lost)]
  /** Whether a version made the series end sooner than `base` did. The end of one that only moved to other days did not change. */
  const shortened = (v: SeriesVersion, last: string | null) => !base || (endOf(v.rule) !== endOf(base.rule) && sooner(last, was))
  const [wonShort, lostShort] = [shortened(won, wonLast), shortened(lost, lostLast)]
  let rule = won.rule
  if (lostShort && sooner(lostLast, wonLast)) rule = endedAfter(won.rule, won.start, `${lostLast}${LAST_SECOND}`)
  else if (base && !lostShort && endOf(lost.rule) !== endOf(base.rule) && sameRule(won.rule, base.rule) && sameRule(withoutEnd(lost.rule), withoutEnd(base.rule))) rule = lost.rule

  let rest: SeriesRest | null = null
  const after = lastDay({ rule, start: won.start })
  if (after !== null && (wonShort || lostShort)) {
    const sides = [
      { days: byWon, last: wonLast, rule: won.rule },
      { days: byLost, last: lostLast, rule: lost.rule },
    ]
    rest = { after, deletedFrom: null, end: null }
    if (base) {
      const [byWonFrom, byLostFrom] = sides.map((s) => s.days.filter(isDeletedFromMark).sort()[0] ?? null)
      if (byWonFrom ?? byLostFrom) rest.deletedFrom = { won: byWonFrom, lost: byLostFrom, was }
      for (const s of sides) if (s.last !== after && endOf(s.rule) !== endOf(base.rule)) rest.end = { was, now: s.last }
    }
  }
  // A mark of "this and following" says nothing any more once the series goes on after it.
  const exdates = uniqueSorted([...won.exdates, ...byLost]).filter((x) => !isDeletedFromMark(x) || !sooner(dayOf(x), after))
  return { rule, exdates, rest }
}

/** Whether version `now` of a series ends sooner than version `before` did, and not only because it moved. */
export const endsSooner = (before: SeriesVersion, now: SeriesVersion): boolean =>
  endOf(before.rule) !== endOf(now.rule) && sooner(lastDay(now), lastDay(before))

// --- rules 3 to 7: after the batch is written -------------------------------------------------

/** What a batch did to the repeating events, by events id. */
export interface SeriesChanges {
  /** Series whose two versions were merged, with what a split made of their later days takes over, and whether this device's won. */
  merged: Map<string, { rest: SeriesRest; wonHere: boolean }>
  /** Series that one side deleted, with the version of the other side (this device or not) and the one that both were made from. */
  deleted: Map<string, { base: SeriesVersion; version: SeriesVersion; here: boolean }>
  /** Series that were written and not here before. */
  arrived: Set<string>
  /** Series that were written or merged. */
  changed: Set<string>
  /** Of those, the ones that end sooner than they did here. */
  ended: Set<string>
  /** Edited days that were not here before, or under another series or day. */
  placed: Set<string>
}

export const noSeriesChanges = (): SeriesChanges => ({ merged: new Map(), deleted: new Map(), arrived: new Set(), changed: new Set(), ended: new Set(), placed: new Set() })

export interface SettleHooks {
  /** Whether a newer version of the row waits in quarantine: the row is left alone. */
  waiting: (id: string) => boolean
  /** The rows that can win a place (8.5, #422). */
  contenders: <T extends { id: string }>(rows: readonly T[]) => Promise<readonly T[]>
  /** Whether iCloud had the series before, as far as this device knew: then no split of just now made it. */
  known: (id: string) => boolean
  /** Whether the row can have been in iCloud for longer: it waited in quarantine, or this is the first look after a Replace. */
  late: (id: string) => boolean
  /** The row was deleted here, for the other one when it lost its place to it. */
  removed: (id: string, winner?: string) => void
}

interface Series {
  id: string
  /** Null for a new "series" that a split made and that does not repeat. */
  rule: string | null
  start: string
  exdates: string[]
  updatedAt: string
  /** The first series, and the day of the split that made this one, null for the first. */
  root: string
  cut: string | null
  dirty: boolean
}

interface EditedDay {
  id: string
  series: string
  slot: string
  createdAt: string
  updatedAt: string
}

/**
 * Settle the series and edited days that a batch touched (8.11 rules 3 to 7). Rows keep their updated_at, so a real edit
 * still wins. What changes here is logged by the triggers, and sent.
 */
export async function settleSeries(t: Driver, step: SeriesChanges, hooks: SettleHooks): Promise<void> {
  if (step.arrived.size + step.changed.size + step.placed.size + step.deleted.size === 0) return
  const rows = await t.all<Record<string, string | null>>(
    `SELECT id, start_time, recurrence_rule, recurrence_parent_id, original_start, exdates, created_at, updated_at FROM events
      WHERE recurrence_rule IS NOT NULL OR recurrence_parent_id IS NOT NULL OR id GLOB '*.[0-9][0-9][0-9][0-9][0-9][0-9][0-9][0-9]'
      ORDER BY id`
  )
  const series = new Map<string, Series>()
  const edited: EditedDay[] = []
  for (const r of rows) {
    const id = r.id!
    if (r.recurrence_parent_id !== null) {
      if (r.original_start !== null && r.recurrence_rule === null) {
        edited.push({ id, series: r.recurrence_parent_id, slot: r.original_start, createdAt: r.created_at ?? '', updatedAt: r.updated_at! })
      }
      continue
    }
    const { root, day } = seriesLineage(id)
    series.set(id, { id, rule: r.recurrence_rule, start: r.start_time!, exdates: exdatesOf(r.exdates), updatedAt: r.updated_at!, root, cut: day, dirty: false })
  }
  // A deleted series can have been split before: then what the other side did to its days counts for the new series, as if
  // the deletion had only ended it before its first day.
  const merged = new Map(step.merged)
  const deleted = new Set<Series>()
  for (const [id, { base, version, here }] of step.deleted) {
    if (series.has(id)) continue
    const none = { ...base, rule: endedAfter(base.rule, base.start, `${moveDay(dayOf(base.start), -1)}${LAST_SECOND}`) }
    const { rest, exdates } = mergeSeries(base, none, version)
    const { root, day } = seriesLineage(id)
    const s = { id, rule: none.rule, start: base.start, exdates: exdates.filter((x) => !base.exdates.includes(x)), updatedAt: '', root, cut: day, dirty: false }
    series.set(id, s)
    deleted.add(s)
    if (rest) merged.set(id, { rest, wonHere: !here })
  }
  const ended = new Set(step.ended)
  /** Series that lost all their days below: they go. */
  const emptied = new Set<Series>()

  const generates = (s: Series, slot: string) => s.rule !== null && isSeriesOccurrence({ start_time: s.start, recurrence_rule: s.rule }, slot)
  /** The series that splits made of the days after those of `s`, the soonest first. */
  const laterThan = (s: Series) =>
    [...series.values()].filter((x) => x.root === s.root && x.cut !== null && x.cut > (s.cut ?? '')).sort((a, b) => (a.cut! < b.cut! ? -1 : 1))
  /** How many days a series was moved since the split that made it. */
  const movedBy = (s: Series) => (s.cut === null ? 0 : daysBetween(s.cut, dayOf(s.start)))

  /** Where the slot of `s` is now that a split took it: null when no split did, 'gone' when the new series has no such day. */
  const follow = (s: Series, slot: string): { series: Series; slot: string } | 'gone' | null => {
    const day = moveDay(dayOf(slot), -movedBy(s))
    const later = laterThan(s)
    const next = later.filter((x) => x.cut! <= day).at(-1)
    if (!next) return later.some((x) => dayOf(x.start) <= day) ? 'gone' : null
    if (hooks.waiting(next.id)) return null
    const there = `${moveDay(day, movedBy(next))}${next.start.slice(10)}`
    return generates(next, there) ? { series: next, slot: there } : 'gone'
  }

  const endAfter = (s: Series, last: string) => {
    s.rule = endedAfter(s.rule!, s.start, last)
    s.dirty = true
    ended.add(s.id)
    if (sooner(lastDay({ rule: s.rule, start: s.start }), dayOf(s.start))) emptied.add(s)
    handOver(s)
  }
  /** The deleted days of `from` that it no longer has go to the series that has them now. One without such a series (not here yet) stays. */
  const handOver = (from: Series, withMarks = true) => {
    const end = lastDay({ rule: from.rule!, start: from.start })
    for (const x of from.exdates.filter((d) => sooner(end, dayOf(d)) && (withMarks || !isDeletedFromMark(d)))) {
      if (isDeletedFromMark(x)) {
        if (!deleteOn(from, x, () => true)) continue
      } else {
        const now = follow(from, x)
        if (!now) continue
        if (now !== 'gone') deleteDay(now.series, now.slot)
      }
      dropDay(from, x)
    }
  }
  const dropDay = (s: Series, x: string) => {
    s.exdates = s.exdates.filter((d) => d !== x)
    s.dirty = true
  }
  const deleteDay = (s: Series, x: string) => {
    if (s.exdates.includes(x)) return
    s.exdates = uniqueSorted([...s.exdates, x])
    s.dirty = true
  }
  /**
   * The days of `from` after the mark `x` were deleted: delete them in the series that splits on the other side made of
   * them at the same time. One that iCloud had before is another matter, with all that comes after it. Whether there is one.
   */
  const deleteOn = (from: Series, x: string, had: (s: Series) => boolean): boolean => {
    const since = (y: Series) => wallClockDiffMs(y.start, y.cut === null ? `${dayOf(y.start)}T00:00:00` : `${y.cut}T00:00:00`)
    let found = false
    for (const s of laterThan(from).filter(had)) {
      if (hooks.known(s.id) && !step.arrived.has(s.id)) break
      found = true
      const mark = shiftWallClock(x, since(s) - since(from))
      const end = s.rule === null ? dayOf(s.start) : lastDay({ rule: s.rule, start: s.start })
      if (hooks.waiting(s.id) || !sooner(dayOf(mark), end)) continue
      if (s.rule === null) emptied.add(s)
      else {
        deleteDay(s, mark)
        endAfter(s, mark)
      }
    }
    return found
  }

  /**
   * Whether `x` starts after a series that the person who left the mark in `from`, here or on the other side, had split off
   * before: a series that is still there after the mark was made before the deletion, which went only up to it.
   */
  const beyond = (from: Series, mark: string, x: Series, here: boolean) =>
    laterThan(from).some((y) => (here ? !step.arrived.has(y.id) : step.arrived.has(y.id) || hooks.known(y.id)) && y.cut! > moveDay(dayOf(mark), -movedBy(from)) && y.cut! < x.cut!)
  /** The marks that people left, without those that the rules below add. */
  const marks = new Map([...series.values()].map((s) => [s, s.exdates.filter(isDeletedFromMark)]))

  // Rule 4: what one side did to days that the other side's split took out of the series.
  for (const [id, { rest, wonHere }] of merged) {
    const s = series.get(id)
    if (!s || s.rule === null) continue
    if (rest.deletedFrom) {
      const { won, lost, was } = rest.deletedFrom
      const lies = (x: Series) => x.cut! > rest.after && !sooner(was, moveDay(x.cut!, movedBy(s)))
      // Only what the other side made of the days: who deletes them after a split of their own means the days between.
      const [here, there] = wonHere ? [won, lost] : [lost, won]
      if (here && deleteOn(s, here, (x) => lies(x) && step.arrived.has(x.id) && !beyond(s, here, x, true)) && dayOf(here) > rest.after) dropDay(s, here)
      if (there && deleteOn(s, there, (x) => lies(x) && !step.changed.has(x.id) && !beyond(s, there, x, false)) && dayOf(there) > rest.after) dropDay(s, there)
    }
    handOver(s, false)
    const next = laterThan(s).find((x) => x.cut! > rest.after)
    if (rest.end && next && next.rule !== null && !hooks.waiting(next.id) && lastDay({ rule: next.rule, start: next.start }) === rest.end.was) {
      const { was, now } = rest.end
      if (sooner(now, was)) {
        if (now! >= dayOf(next.start)) endAfter(next, `${now}${LAST_SECOND}`)
      } else {
        next.rule = now === null ? withoutEnd(next.rule) : endedAfter(withoutEnd(next.rule), next.start, `${now}${LAST_SECOND}`)
        next.dirty = true
      }
    }
  }

  // Rule 3: a series that is new here next to one that was here, from two splits.
  for (const id of [...step.arrived].sort()) {
    const x = series.get(id)
    if (!x || x.cut === null) continue
    // What a series that was here still has of its days, because this one waited in quarantine.
    for (const y of series.values()) if (y.root === x.root && (y.cut ?? '') < x.cut && y.rule !== null && !step.arrived.has(y.id) && !hooks.waiting(y.id)) handOver(y)
    // The first series has its end from the split. Without it, a Replace put back the version from before the split.
    const root = series.get(x.root)
    if (root && root.rule !== null && !deleted.has(root) && !step.changed.has(root.id) && !hooks.waiting(x.id) && !hooks.waiting(root.id) && x.cut > dayOf(root.start)) {
      if (!sooner(lastDay({ rule: root.rule, start: root.start }), x.cut)) endAfter(root, `${moveDay(x.cut, -1)}${LAST_SECOND}`)
    }
    // Rule 4 when the person who deleted "this and following" also split the series before that: the mark is in their new
    // series. A series that iCloud does not have yet was made at the same time as this one.
    for (const y of series.values()) {
      if (y.root !== x.root || y.cut === null || step.arrived.has(y.id) || hooks.known(y.id) || deleted.has(y)) continue
      const [a, b] = y.cut < x.cut ? [y, x] : [x, y]
      for (const mark of marks.get(a)!) deleteOn(a, mark, (s) => s === b && !beyond(a, mark, b, a === y))
    }
    for (const y of series.values()) {
      if (y === x || y.root !== x.root || y.cut === null || deleted.has(y) || step.arrived.has(y.id) || (hooks.known(y.id) && !hooks.late(x.id)) || hooks.waiting(x.id) || hooks.waiting(y.id)) continue
      const first = dayOf(x.start) !== dayOf(y.start) ? dayOf(x.start) < dayOf(y.start) : x.cut < y.cut
      let [a, b] = first ? [x, y] : [y, x]
      // The first one goes when they start on the same day, but not for one that only this device has.
      if (dayOf(a.start) === dayOf(b.start) && !(await hooks.contenders([a, b])).includes(b)) [a, b] = [b, a]
      if (a.rule === null || sooner(lastDay({ rule: a.rule, start: a.start }), dayOf(b.start))) continue
      endAfter(a, `${moveDay(dayOf(b.start), -1)}${LAST_SECOND}`)
    }
  }

  // Rules 5 and 6: the edited days of the series touched.
  const slots = new Set<string>()
  const key = (o: EditedDay) => `${o.series}|${o.slot}`
  const gone = new Set<string>()
  const remove = async (id: string, winner?: string) => {
    gone.add(id)
    await t.run('DELETE FROM events WHERE id = ?', [id])
    hooks.removed(id, winner)
  }
  for (const o of edited) {
    let s = series.get(o.series)
    if (!s || s.rule === null || !(step.placed.has(o.id) || step.changed.has(s.id) || ended.has(s.id) || s.dirty)) continue
    if (hooks.waiting(o.id) || hooks.waiting(s.id)) continue
    let slot = o.slot
    if (!generates(s, slot)) {
      const sameDay = `${dayOf(slot)}${s.start.slice(10)}`
      if (generates(s, sameDay)) slot = sameDay
      else if (!isDeletedSlot(s.exdates, slot) && (step.placed.has(o.id) || ended.has(s.id))) {
        const now = follow(s, slot)
        if (now === 'gone') {
          await remove(o.id)
          continue
        }
        if (now) [s, slot] = [now.series, now.slot]
      }
    }
    if (isDeletedSlot(s.exdates, slot)) {
      await remove(o.id)
      continue
    }
    if (s.id !== o.series || slot !== o.slot) {
      ;[o.series, o.slot] = [s.id, slot]
      await t.run(`UPDATE events SET recurrence_parent_id = ?, original_start = ?, updated_at = '#' WHERE id = ?`, [s.id, slot, o.id])
      await t.run('UPDATE events SET updated_at = ? WHERE id = ?', [o.updatedAt, o.id])
    }
    slots.add(key(o))
  }

  // Rule 7: one edited day per series and day.
  const byDay = new Map<string, EditedDay[]>()
  for (const o of edited) if (!gone.has(o.id) && slots.has(key(o)) && !hooks.waiting(o.id)) byDay.set(key(o), [...(byDay.get(key(o)) ?? []), o])
  for (const group of byDay.values()) {
    if (group.length < 2) continue
    const winner = keyWinner('created_last', await hooks.contenders(group))
    for (const o of group) if (o !== winner) await remove(o.id, winner.id)
  }

  for (const s of emptied) await remove(s.id)
  for (const s of series.values()) {
    if (!s.dirty || emptied.has(s)) continue
    await t.run(`UPDATE events SET recurrence_rule = ?, exdates = ?, updated_at = '#' WHERE id = ?`, [s.rule, JSON.stringify(s.exdates), s.id])
    await t.run('UPDATE events SET updated_at = ? WHERE id = ?', [s.updatedAt, s.id])
  }
}
