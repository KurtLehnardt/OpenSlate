import { describe, expect, it } from 'vitest'
import {
  OPENSLATE_NAMESPACE,
  buildMealRule,
  effectiveEnd,
  emptiedRow,
  lineageHasOccurrenceAfter,
  lineageOf,
  makeRepeatPlan,
  mealRuleProblem,
  normaliseSkipDates,
  parseMealRule,
  repeatSeriesId,
  seriesDays,
  seriesOccurrences,
  skipWrites,
  splitRow,
  splitSeriesId,
  stopWrites,
  uuidv5,
  withStartWeekday,
  type SeriesWrite,
} from './meal-series'
import { addDays, ruleDays, scheduleDays } from './task-schedule'
import { MAX_SKIP_DATES, mealRepeatProblem } from './db/row-validator'
import type { MealSeriesRecord } from './db/rows'

const DNS = '6ba7b810-9dad-11d1-80b4-00c04fd430c8'

/** A series row with defaults; 2027-01-05 is a Tuesday. */
function series(over: Partial<MealSeriesRecord> & Pick<MealSeriesRecord, 'id'>): MealSeriesRecord {
  return {
    household_id: 'h1',
    meal_type: 'dinner',
    title: 'Tacos',
    recipe_id: null,
    first_dish_id: null,
    extra_dishes: [],
    member_ids: [],
    recurrence: 'RRULE:FREQ=DAILY',
    start_date: '2027-01-05',
    end_date: null,
    skip_dates: [],
    split_from: null,
    created_at: '2026-12-01T00:00:00.000Z',
    updated_at: '2026-12-01T00:00:00.000Z',
    ...over,
  }
}

/** Every day in [from, to] mapped to the ids of the series showing on it. */
function dayMap(rows: readonly MealSeriesRecord[], from: string, to: string): Record<string, string[]> {
  const out: Record<string, string[]> = {}
  for (const o of seriesOccurrences(rows, from, to)) (out[o.date] ??= []).push(o.series.id)
  return out
}

/** Upsert writes applied to a set of rows, as the repository does (by id). */
function apply(rows: readonly MealSeriesRecord[], writes: readonly SeriesWrite[]): MealSeriesRecord[] {
  const byId = new Map(rows.map((r) => [r.id, r]))
  for (const w of writes) {
    if (w.kind === 'delete') byId.delete(w.id)
    else byId.set(w.row.id, w.row)
  }
  return [...byId.values()]
}

const upserts = (writes: readonly SeriesWrite[]) => writes.filter((w) => w.kind === 'upsert').map((w) => (w as { row: MealSeriesRecord }).row)

describe('uuidv5 (spec 5.3 known answers)', () => {
  it('matches RFC 4122 for the DNS namespace and www.example.com', () => {
    expect(uuidv5('www.example.com', DNS)).toBe('2ed6657d-e927-568b-95e1-2665a8aea6a2')
  })

  it('gives the split and repeat ids pinned in the spec', () => {
    expect(OPENSLATE_NAMESPACE).toBe('3b5b670f-c470-4398-8ff3-d9ff6549c6da')
    expect(uuidv5('split|00000000-0000-4000-8000-000000000001|2027-01-05', OPENSLATE_NAMESPACE)).toBe(
      '49f833b0-22d0-5b3b-8212-0112e8ce3f5a'
    )
    expect(splitSeriesId('00000000-0000-4000-8000-000000000001', '2027-01-05')).toBe('49f833b0-22d0-5b3b-8212-0112e8ce3f5a')
    expect(uuidv5('repeat|00000000-0000-4000-8000-000000000002', OPENSLATE_NAMESPACE)).toBe('c9c67124-0353-5359-9798-10bb2012b926')
    expect(repeatSeriesId('00000000-0000-4000-8000-000000000002')).toBe('c9c67124-0353-5359-9798-10bb2012b926')
  })

  it('is version 5, variant 10, lowercase, and hashes the name as UTF-8', () => {
    const id = uuidv5('split|é|2027-01-05')
    expect(id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-5[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/)
    expect(id).not.toBe(uuidv5('split|é|2027-01-05'))
    // The namespace is read case-insensitively.
    expect(uuidv5('www.example.com', DNS.toUpperCase())).toBe('2ed6657d-e927-568b-95e1-2665a8aea6a2')
    expect(() => uuidv5('x', 'not-a-uuid')).toThrow()
  })
})

describe('the rule subset', () => {
  it('builds daily and weekly rules through buildCustomRule, forcing the start weekday', () => {
    expect(buildMealRule({ freq: 'DAILY', interval: 1, byDay: [] }, '2027-01-05')).toBe('RRULE:FREQ=DAILY')
    expect(buildMealRule({ freq: 'WEEKLY', interval: 1, byDay: [] }, '2027-01-05')).toBe('RRULE:FREQ=WEEKLY;BYDAY=TU')
    expect(buildMealRule({ freq: 'WEEKLY', interval: 2, byDay: ['TH'] }, '2027-01-05')).toBe('RRULE:FREQ=WEEKLY;INTERVAL=2;BYDAY=TU,TH;WKST=SU')
    for (const rule of [
      buildMealRule({ freq: 'WEEKLY', interval: 4, byDay: ['SU', 'SA'] }, '2027-01-05'),
      buildMealRule({ freq: 'DAILY', interval: 1, byDay: [] }, '2027-01-05'),
    ]) {
      expect(mealRepeatProblem(rule, '2027-01-05')).toBeNull()
    }
  })

  it('refuses a rule outside the subset or without the start weekday', () => {
    expect(() => buildMealRule({ freq: 'WEEKLY', interval: 5, byDay: [] }, '2027-01-05')).toThrow(/every 1 to 4 weeks/)
    expect(() => buildMealRule({ freq: 'MONTHLY' as 'DAILY', interval: 1, byDay: [] }, '2027-01-05')).toThrow()
    expect(mealRuleProblem('RRULE:FREQ=WEEKLY;BYDAY=WE', '2027-01-05')).toMatch(/weekday of its first day/)
    expect(mealRuleProblem('RRULE:FREQ=MONTHLY', '2027-01-05')).not.toBeNull()
    expect(mealRuleProblem('RRULE:FREQ=DAILY;COUNT=3', '2027-01-05')).not.toBeNull()
    expect(mealRuleProblem('RRULE:FREQ=WEEKLY;INTERVAL=2;BYDAY=TU', '2027-01-05')).toMatch(/week start/)
    expect(mealRuleProblem('RRULE:FREQ=WEEKLY', '2027-01-05')).toMatch(/without weekdays/)
  })

  it('reads a rule back and moves it to another start weekday', () => {
    expect(parseMealRule('RRULE:FREQ=WEEKLY;INTERVAL=2;BYDAY=TU,TH;WKST=SU')).toEqual({ freq: 'WEEKLY', interval: 2, byDay: ['TU', 'TH'] })
    expect(parseMealRule('RRULE:FREQ=YEARLY')).toBeNull()
    expect(withStartWeekday('RRULE:FREQ=WEEKLY;BYDAY=TU', '2027-01-07')).toBe('RRULE:FREQ=WEEKLY;BYDAY=TU,TH')
    expect(withStartWeekday('RRULE:FREQ=DAILY', '2027-01-07')).toBe('RRULE:FREQ=DAILY')
  })

  it('keeps skipped days sorted, unique and inside the series', () => {
    expect(normaliseSkipDates(['2027-01-09', '2027-01-04', '2027-01-06', '2027-01-06', '2027-02-01'], '2027-01-05', '2027-01-31')).toEqual([
      '2027-01-06',
      '2027-01-09',
    ])
  })
})

describe('occurrences', () => {
  it('daily, with an inclusive end date and skipped days, clipped to the range', () => {
    const s = series({ id: 's', end_date: '2027-01-10', skip_dates: ['2027-01-07'] })
    expect(seriesDays(s, [s], '2027-01-01', '2027-01-31')).toEqual(['2027-01-05', '2027-01-06', '2027-01-08', '2027-01-09', '2027-01-10'])
    // Range edges are inclusive at both ends.
    expect(seriesDays(s, [s], '2027-01-06', '2027-01-08')).toEqual(['2027-01-06', '2027-01-08'])
    expect(seriesDays(s, [s], '2027-01-10', '2027-01-10')).toEqual(['2027-01-10'])
    expect(seriesDays(s, [s], '2027-01-11', '2027-01-20')).toEqual([])
    expect(seriesDays(s, [s], '2026-12-01', '2027-01-04')).toEqual([])
  })

  it('weekly on the start weekday', () => {
    const s = series({ id: 's', recurrence: 'RRULE:FREQ=WEEKLY;BYDAY=TU' })
    expect(seriesDays(s, [s], '2027-01-01', '2027-01-31')).toEqual(['2027-01-05', '2027-01-12', '2027-01-19', '2027-01-26'])
  })

  it('every 2 weeks on several weekdays with weeks starting on Sunday', () => {
    // Start Tuesday 2027-01-05; the week Sun 3 to Sat 9 is "on", then Sun 17 to Sat 23.
    const s = series({ id: 's', recurrence: 'RRULE:FREQ=WEEKLY;INTERVAL=2;BYDAY=SU,TU,SA;WKST=SU' })
    expect(seriesDays(s, [s], '2027-01-01', '2027-01-31')).toEqual([
      '2027-01-05',
      '2027-01-09',
      '2027-01-17',
      '2027-01-19',
      '2027-01-23',
      '2027-01-31',
    ])
  })

  it('a far range is the same as walking from the start (the fast-forward keeps the phase)', () => {
    const s = series({ id: 's', recurrence: 'RRULE:FREQ=WEEKLY;INTERVAL=3;BYDAY=TU,FR;WKST=SU' })
    const all = seriesDays(s, [s], '2027-01-01', '2030-12-31')
    expect(seriesDays(s, [s], '2030-06-01', '2030-06-30')).toEqual(all.filter((d) => d >= '2030-06-01' && d <= '2030-06-30'))
  })

  it('a task and a meal with the same rule fall on the same days', () => {
    for (const rule of ['RRULE:FREQ=DAILY', 'RRULE:FREQ=WEEKLY;INTERVAL=2;BYDAY=SU,TU;WKST=SU', 'RRULE:FREQ=WEEKLY;BYDAY=TU,FR']) {
      const s = series({ id: 's', recurrence: rule })
      const task = { recurrence: rule, due_date: '2027-01-05', created_at: '2026-01-01T00:00:00.000Z', repeat_mode: 'schedule' as const }
      expect(seriesDays(s, [s], '2027-01-01', '2027-03-31')).toEqual([...scheduleDays(task, '2027-01-01', '2027-03-31', 'UTC')].sort())
    }
    expect(ruleDays('RRULE:FREQ=DAILY', '2027-01-05', '2027-01-01', '2027-01-06')).toEqual(['2027-01-05', '2027-01-06'])
  })

  it('a rule outside the subset shows nothing', () => {
    const s = series({ id: 's', recurrence: 'RRULE:FREQ=MONTHLY' })
    expect(seriesDays(s, [s], '2027-01-01', '2027-12-31')).toEqual([])
  })

  it('lists a slot oldest series first, then by id, deterministically', () => {
    const a = series({ id: 'b', created_at: '2026-12-02T00:00:00.000Z' })
    const b = series({ id: 'a', created_at: '2026-12-02T00:00:00.000Z' })
    const c = series({ id: 'c', created_at: '2026-12-01T00:00:00.000Z' })
    expect(seriesOccurrences([a, b, c], '2027-01-05', '2027-01-05').map((o) => o.series.id)).toEqual(['c', 'a', 'b'])
    expect(seriesOccurrences([c, b, a], '2027-01-05', '2027-01-06')).toEqual(seriesOccurrences([a, b, c], '2027-01-05', '2027-01-06'))
  })
})

describe('lineage', () => {
  const root = series({ id: 'root' })

  it('a split writes one row, ending the old series the day before it', () => {
    const member = splitRow(root, '2027-01-10', { title: 'Burritos' })
    expect(member).toMatchObject({
      id: splitSeriesId('root', '2027-01-10'),
      split_from: 'root',
      start_date: '2027-01-10',
      end_date: null,
      title: 'Burritos',
      first_dish_id: 'root',
    })
    const rows = [root, member]
    expect(effectiveEnd(root, rows)).toBe('2027-01-09')
    const days = dayMap(rows, '2027-01-08', '2027-01-11')
    expect(days).toEqual({ '2027-01-08': ['root'], '2027-01-09': ['root'], '2027-01-10': [member.id], '2027-01-11': [member.id] })
  })

  it('a split on the first day rewrites the series in place', () => {
    expect(splitRow(root, '2027-01-05', { title: 'Burritos' })).toMatchObject({ id: 'root', split_from: null, title: 'Burritos' })
  })

  it('carries the skips from the split day on, the end date and the rule with the split weekday', () => {
    const x = series({ id: 'x', recurrence: 'RRULE:FREQ=WEEKLY;BYDAY=TU', end_date: '2027-03-30', skip_dates: ['2027-01-12', '2027-02-09'] })
    const m = splitRow(x, '2027-01-19', { recurrence: 'RRULE:FREQ=WEEKLY;BYDAY=WE' })
    expect(m).toMatchObject({ end_date: '2027-03-30', skip_dates: ['2027-02-09'], recurrence: 'RRULE:FREQ=WEEKLY;BYDAY=TU,WE' })
    expect(() => splitRow(x, '2027-01-19', { end_date: '2027-01-18' })).toThrow()
  })

  it('members split off on different days, from the root or from a later member, all name the root and order by start', () => {
    const m10 = splitRow(root, '2027-01-10', { title: 'B' })
    const m20 = splitRow(m10, '2027-01-20', { title: 'C' })
    const m15 = splitRow(root, '2027-01-15', { title: 'D' }) // made from the root after m20 existed elsewhere
    expect([m10, m20, m15].map((m) => m.split_from)).toEqual(['root', 'root', 'root'])
    const rows = [root, m10, m20, m15]
    expect(lineageOf(rows, 'root').map((r) => r.start_date)).toEqual(['2027-01-05', '2027-01-10', '2027-01-15', '2027-01-20'])
    const days = dayMap(rows, '2027-01-05', '2027-01-25')
    for (const ids of Object.values(days)) expect(ids).toHaveLength(1)
    expect(days['2027-01-09']).toEqual(['root'])
    expect(days['2027-01-14']).toEqual([m10.id])
    expect(days['2027-01-19']).toEqual([m15.id])
    expect(days['2027-01-20']).toEqual([m20.id])
  })

  it('two splits on the same day anywhere in one lineage are one row', () => {
    const m10 = splitRow(root, '2027-01-10')
    const a = splitRow(root, '2027-01-20', { title: 'A' })
    const b = splitRow(m10, '2027-01-20', { title: 'B' })
    expect(a.id).toBe(b.id)
    // Whichever version a device keeps, the rows converge to one member per day.
    for (const kept of [a, b]) {
      const days = dayMap(apply([root, m10], [{ kind: 'upsert', row: kept }]), '2027-01-05', '2027-01-30')
      for (const ids of Object.values(days)) expect(ids).toHaveLength(1)
    }
  })

  it('nested split on one device and a concurrent split on another converge, whatever the order', () => {
    // Device A, offline: S at D1, then the new member at D3. Device B: S at D2.
    for (const [d1, d2, d3] of [
      ['2027-01-10', '2027-01-15', '2027-01-20'],
      ['2027-01-10', '2027-01-25', '2027-01-20'],
      ['2027-01-15', '2027-01-10', '2027-01-20'],
    ]) {
      const m1 = splitRow(root, d1, { title: 'A1' })
      const m3 = splitRow(m1, d3, { title: 'A3' })
      const m2 = splitRow(root, d2, { title: 'B2' })
      const deviceA = [root, m1, m3]
      const deviceB = [root, m2]
      // After both sync, each device holds the union; the order rows arrive in must not matter.
      const one = apply(deviceA, deviceB.map((row) => ({ kind: 'upsert', row })))
      const two = apply(deviceB, deviceA.map((row) => ({ kind: 'upsert', row })))
      const a = dayMap(one, '2027-01-01', '2027-02-10')
      expect(a).toEqual(dayMap(two, '2027-01-01', '2027-02-10'))
      for (const ids of Object.values(a)) expect(ids).toHaveLength(1)
      // From max(D2, D3) on, exactly one menu: the member that starts last.
      const late = d2 > d3 ? m2.id : m3.id
      expect(a[addDays(d2 > d3 ? d2 : d3, 1)]).toEqual([late])
      expect(a['2027-02-10']).toEqual([late])
    }
  })

  it('the lineage rule holds when the root is gone', () => {
    const m10 = splitRow(root, '2027-01-10')
    const m20 = splitRow(m10, '2027-01-20')
    expect(effectiveEnd(m10, [m10, m20])).toBe('2027-01-19')
    expect(lineageHasOccurrenceAfter([m10, m20], 'root', '2027-02-01')).toBe(true)
  })
})

describe('stop', () => {
  const root = series({ id: 'root' })

  it('split at D, then stop the new member at D: nothing shows from D on (emptied, not deleted)', () => {
    const member = splitRow(root, '2027-01-10', { title: 'New' })
    const rows = [root, member]
    const writes = stopWrites(rows, member, '2027-01-10')
    expect(writes).toEqual([{ kind: 'upsert', row: emptiedRow(member) }])
    const after = apply(rows, writes)
    expect(after.map((r) => r.id).sort()).toEqual([member.id, 'root'].sort())
    expect(after.find((r) => r.id === member.id)).toMatchObject({ end_date: '2027-01-10', skip_dates: ['2027-01-10'] })
    const days = dayMap(after, '2027-01-05', '2027-02-28')
    expect(Object.keys(days).sort().at(-1)).toBe('2027-01-09')
    // Even if the root's own end is lost to a concurrent edit, the emptied member still ends it.
    expect(effectiveEnd({ ...root, end_date: null }, after)).toBe('2027-01-09')
  })

  it('a stop between two members ends the first and empties the later one', () => {
    const m20 = splitRow(root, '2027-01-20', { title: 'Later' })
    const rows = [root, m20]
    const after = apply(rows, stopWrites(rows, root, '2027-01-12'))
    expect(after.find((r) => r.id === 'root')).toMatchObject({ end_date: '2027-01-11' })
    expect(after.find((r) => r.id === m20.id)).toMatchObject({ end_date: '2027-01-20', skip_dates: ['2027-01-20'] })
    expect(Object.keys(dayMap(after, '2027-01-01', '2027-03-01')).sort().at(-1)).toBe('2027-01-11')
  })

  it('a series alone in its lineage is deleted when stopped on its first day', () => {
    expect(stopWrites([root], root, '2027-01-05')).toEqual([{ kind: 'delete', id: 'root' }])
  })

  it('a root with members is emptied, not deleted, when stopped on its first day', () => {
    const m = splitRow(root, '2027-01-10')
    const writes = stopWrites([root, m], root, '2027-01-05')
    expect(writes.every((w) => w.kind === 'upsert')).toBe(true)
    expect(dayMap(apply([root, m], writes), '2027-01-01', '2027-02-01')).toEqual({})
  })
})

describe('skip', () => {
  it('adds the day to the covering member', () => {
    const s = series({ id: 's' })
    expect(upserts(skipWrites([s], s, '2027-01-07'))[0].skip_dates).toEqual(['2027-01-07'])
    expect(skipWrites([{ ...s, skip_dates: ['2027-01-07'] }], { ...s, skip_dates: ['2027-01-07'] }, '2027-01-07')).toEqual([])
  })

  const full = (start: string) => Array.from({ length: MAX_SKIP_DATES }, (_, i) => addDays(start, i * 2))

  it('at the cap starts a new member on the day instead of refusing', () => {
    const skips = full('2027-01-06') // every other day from Jan 6, 400 of them
    const s = series({ id: 's', skip_dates: skips })
    const day = addDays(skips[200], 1) // a day between two skips
    const writes = skipWrites([s], s, day)
    expect(writes).toHaveLength(1)
    const [m] = upserts(writes)
    expect(m).toMatchObject({ id: splitSeriesId('s', day), split_from: 's', start_date: day })
    expect(m.skip_dates[0]).toBe(day)
    expect(m.skip_dates.length).toBeLessThanOrEqual(MAX_SKIP_DATES)
    expect(m.skip_dates.slice(1)).toEqual(skips.filter((d) => d > day))
    const rows = apply([s], writes)
    expect(seriesDays(rows[0], rows, day, day)).toEqual([])
    expect(seriesDays(m, rows, day, day)).toEqual([])
    // Every other day is unchanged.
    const before = dayMap([s], '2027-01-05', '2029-12-31')
    const after = dayMap(rows, '2027-01-05', '2029-12-31')
    delete before[day]
    expect(Object.keys(after).sort()).toEqual(Object.keys(before).sort())
  })

  it('at the cap first drops skips that can no longer matter', () => {
    const skips = full('2027-01-06')
    const s = series({ id: 's', recurrence: 'RRULE:FREQ=WEEKLY;BYDAY=TU', skip_dates: skips }) // most skips are not Tuesdays
    const [row] = upserts(skipWrites([s], s, '2027-01-19'))
    expect(row.id).toBe('s')
    expect(row.skip_dates).toContain('2027-01-19')
    expect(row.skip_dates.length).toBeLessThan(MAX_SKIP_DATES)
  })

  it('at the cap on the first day moves the skips to a member starting on the first of them', () => {
    const skips = full('2027-01-06')
    const s = series({ id: 's', skip_dates: skips })
    const writes = skipWrites([s], s, '2027-01-05')
    const rows = apply([s], writes)
    expect(rows.find((r) => r.id === 's')!.skip_dates).toEqual(['2027-01-05'])
    const m = rows.find((r) => r.id !== 's')!
    expect(m).toMatchObject({ start_date: '2027-01-06', split_from: 's', skip_dates: skips })
    for (const r of rows) expect(r.skip_dates.length).toBeLessThanOrEqual(MAX_SKIP_DATES)
    const before = dayMap([s], '2027-01-05', '2029-12-31')
    delete before['2027-01-05']
    expect(dayMap(rows, '2027-01-05', '2029-12-31')).toEqual(
      Object.fromEntries(Object.entries(before).map(([d, ids]) => [d, d >= '2027-01-06' ? [m.id] : ids]))
    )
  })
})

describe('make a meal repeat', () => {
  const meal = {
    id: 'meal-1',
    date: '2027-01-05',
    household_id: 'h1',
    meal_type: 'dinner' as const,
    title: 'Tacos',
    recipe_id: 'r1',
    first_dish_id: null,
    extra_dishes: [{ id: 'd2', title: 'Rice', recipe_id: null }],
    member_ids: ['m1'],
  }
  const R = repeatSeriesId('meal-1')

  it('writes R from the meal: first day skipped, weekday forced, first dish id kept', () => {
    const plan = makeRepeatPlan(meal, 'RRULE:FREQ=WEEKLY;BYDAY=FR', [], '2027-01-01T00:00:00.000Z')
    expect(plan).toEqual({
      kind: 'write',
      deleteIds: [],
      row: expect.objectContaining({
        id: R,
        split_from: null,
        start_date: '2027-01-05',
        end_date: null,
        skip_dates: ['2027-01-05'],
        recurrence: 'RRULE:FREQ=WEEKLY;BYDAY=TU,FR',
        first_dish_id: 'meal-1',
        title: 'Tacos',
        recipe_id: 'r1',
        extra_dishes: meal.extra_dishes,
        member_ids: ['m1'],
      }),
    })
    if (plan.kind === 'write') expect(seriesDays(plan.row, [plan.row], '2027-01-05', '2027-01-05')).toEqual([])
  })

  it('twice: the second time edits the one series and writes nothing', () => {
    const first = makeRepeatPlan(meal, 'RRULE:FREQ=WEEKLY;BYDAY=TU', [], '2027-01-01T00:00:00.000Z')
    if (first.kind !== 'write') throw new Error('expected a write')
    const second = makeRepeatPlan(meal, 'RRULE:FREQ=DAILY', [first.row], '2027-01-02T00:00:00.000Z')
    expect(second).toEqual({ kind: 'existing', rootId: R, member: first.row })
  })

  it('again after a stop rewrites R and deletes its old members', () => {
    const first = makeRepeatPlan(meal, 'RRULE:FREQ=WEEKLY;BYDAY=TU', [], '2027-01-01T00:00:00.000Z')
    if (first.kind !== 'write') throw new Error('expected a write')
    const m = splitRow(first.row, '2027-01-19', { title: 'Burritos' })
    const stopped = apply([first.row, m], stopWrites([first.row, m], first.row, '2027-01-12'))
    expect(lineageHasOccurrenceAfter(stopped, R, '2027-01-05')).toBe(false)
    const again = makeRepeatPlan(meal, 'RRULE:FREQ=WEEKLY;BYDAY=TU', stopped, '2027-02-01T00:00:00.000Z')
    expect(again.kind).toBe('write')
    if (again.kind !== 'write') return
    expect(again.deleteIds).toEqual([m.id])
    expect(again.row).toMatchObject({ id: R, end_date: null, skip_dates: ['2027-01-05'], created_at: first.row.created_at })
    const rows = apply(stopped, [{ kind: 'upsert', row: again.row }, ...again.deleteIds.map((id) => ({ kind: 'delete' as const, id }))])
    expect(Object.keys(dayMap(rows, '2027-01-01', '2027-02-28'))).toContain('2027-02-23')
  })
})
