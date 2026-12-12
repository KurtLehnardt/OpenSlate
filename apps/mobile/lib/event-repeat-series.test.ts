/**
 * Custom repeat rules through the real series edits (database, expansion), the
 * way EventForm.handleSave sends them. Regressions from the PR 236 review.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

const { runMigrations } = await import('./db/migrations')
const { openNodeDriver } = await import('./db/testing/node-driver')
const { createRepos } = await import('./db/repos')
const { expandEventRows } = await import('./recurrence')
const { createEvent, deleteEvent, eventFieldsFromForm, loadEventDetail, updateEvent } = await import('./event-series')
const { buildCustomRule, parseRepeat, resolveRepeatRule } = await import('./event-repeat')

let db: ReturnType<typeof openNodeDriver>
let repos: ReturnType<typeof createRepos>

beforeEach(async () => {
  db = openNodeDriver()
  await runMigrations(db)
  await db.run("INSERT INTO households (id, name, timezone) VALUES ('h1', 'Home', 'America/New_York')")
  repos = createRepos(db)
})
afterEach(() => db.close())

/** Calendar starts as 'MM-DDTHH:mm' for [start, end). */
async function cal(start: string, end: string) {
  const rows = await repos.events.listRange('h1', start, end)
  return expandEventRows(rows, start, end).map((o) => o.start_time.slice(5, 16))
}

/** What the form sends after the user edited the custom repeat of an opened entry. */
async function formSave(
  entryId: string,
  editMode: 'this' | 'thisAndFollowing' | 'all',
  edit: (c: ReturnType<typeof parseRepeatCustom>) => ReturnType<typeof parseRepeatCustom>
) {
  const d = await loadEventDetail(repos, entryId)
  if (!d) throw new Error('no detail')
  const custom = edit(parseRepeatCustom(d.recurrence_rule))
  const res = resolveRepeatRule({ rule: null, custom, startDate: d.start_time.slice(0, 10), stored: d.recurrence_rule })
  if (res.problem) throw new Error(res.problem)
  return updateEvent(repos, {
    id: d.id,
    editMode,
    fields: eventFieldsFromForm({
      title: d.title,
      start_time: d.start_time,
      end_time: d.end_time,
      recurrence_rule: res.rule ?? undefined,
    }),
  })
}

function parseRepeatCustom(rule: string | null | undefined) {
  const p = parseRepeat(rule)
  if (p.kind !== 'custom') throw new Error(`expected a custom rule, got ${p.kind}`)
  return p.custom
}

describe('PR 236 review regressions', () => {
  it('Mon+Wed series edited from a Wednesday occurrence with Monday removed stays on Wednesdays', async () => {
    const id = await createEvent(repos, 'h1', {
      title: 'Gym',
      start_time: '2026-01-05T09:00:00',
      end_time: '2026-01-05T10:00:00',
      recurrence_rule: 'RRULE:FREQ=WEEKLY;BYDAY=MO,WE',
    })
    await formSave(`${id}~20260114T090000`, 'all', (c) => ({ ...c, byDay: ['WE'] }))
    expect(await cal('2026-01-01T00:00:00', '2026-02-01T00:00:00')).toEqual([
      '01-07T09:00',
      '01-14T09:00',
      '01-21T09:00',
      '01-28T09:00',
    ])
  })

  it('every 2 weeks on Sunday and Monday from a Sunday runs Sun+Mon, skips a week, repeats', async () => {
    const rule = buildCustomRule({ freq: 'WEEKLY', interval: 2, byDay: ['SU', 'MO'], end: { kind: 'never' } })
    await createEvent(repos, 'h1', { title: 'X', start_time: '2026-01-04T09:00:00', recurrence_rule: rule })
    expect(await cal('2026-01-01T00:00:00', '2026-02-01T00:00:00')).toEqual([
      '01-04T09:00',
      '01-05T09:00',
      '01-18T09:00',
      '01-19T09:00',
    ])
  })

  it('"this and following": After N times counts N occurrences from the edited one, for a series that had a count', async () => {
    const rule = buildCustomRule({ freq: 'WEEKLY', interval: 2, byDay: [], end: { kind: 'count', count: 10 } })
    const id = await createEvent(repos, 'h1', {
      title: 'X',
      start_time: '2026-01-05T09:00:00',
      end_time: '2026-01-05T10:00:00',
      recurrence_rule: rule,
    })
    // 5th occurrence (Mar 2): every week, After 10 times.
    await formSave(`${id}~20260302T090000`, 'thisAndFollowing', (c) => ({ ...c, interval: 1 }))
    const all = await cal('2026-01-01T00:00:00', '2027-01-01T00:00:00')
    expect(all.slice(0, 4)).toEqual(['01-05T09:00', '01-19T09:00', '02-02T09:00', '02-16T09:00'])
    // Ten occurrences from Mar 2 on, whatever the old series had.
    expect(all.slice(4)).toHaveLength(10)
    expect(all[4]).toBe('03-02T09:00')
    expect(all[13]).toBe('05-04T09:00')
  })

  it('"this and following": a smaller count from a later occurrence is also counted from the edited one', async () => {
    const rule = buildCustomRule({ freq: 'WEEKLY', interval: 1, byDay: [], end: { kind: 'count', count: 10 } })
    const id = await createEvent(repos, 'h1', {
      title: 'X',
      start_time: '2026-01-05T09:00:00',
      end_time: '2026-01-05T10:00:00',
      recurrence_rule: rule,
    })
    // 8th occurrence (Feb 23): After 5 times.
    await formSave(`${id}~20260223T090000`, 'thisAndFollowing', (c) => ({ ...c, end: { kind: 'count', count: 5 } }))
    const all = await cal('2026-01-01T00:00:00', '2027-01-01T00:00:00')
    expect(all).toHaveLength(7 + 5)
    expect(all.slice(7)).toEqual(['02-23T09:00', '03-02T09:00', '03-09T09:00', '03-16T09:00', '03-23T09:00'])
  })

  it('"this and following": After N times counts from the edited one for a series that ended on a date', async () => {
    const rule = buildCustomRule({ freq: 'WEEKLY', interval: 1, byDay: [], end: { kind: 'until', date: '2026-12-31' } })
    const id = await createEvent(repos, 'h1', {
      title: 'X',
      start_time: '2026-01-05T09:00:00',
      end_time: '2026-01-05T10:00:00',
      recurrence_rule: rule,
    })
    // 5th occurrence (Feb 2): After 4 times.
    await formSave(`${id}~20260202T090000`, 'thisAndFollowing', (c) => ({ ...c, end: { kind: 'count', count: 4 } }))
    const all = await cal('2026-01-01T00:00:00', '2027-01-01T00:00:00')
    expect(all).toEqual([
      '01-05T09:00', '01-12T09:00', '01-19T09:00', '01-26T09:00',
      '02-02T09:00', '02-09T09:00', '02-16T09:00', '02-23T09:00',
    ])
  })

  it('"this and following": a series that is only changed from On date to After keeps earlier occurrences', async () => {
    const rule = buildCustomRule({ freq: 'DAILY', interval: 1, byDay: [], end: { kind: 'count', count: 5 } })
    const id = await createEvent(repos, 'h1', { title: 'X', start_time: '2026-01-05T09:00:00', recurrence_rule: rule })
    await formSave(`${id}~20260108T090000`, 'thisAndFollowing', (c) => ({ ...c, end: { kind: 'count', count: 2 } }))
    expect(await cal('2026-01-01T00:00:00', '2026-02-01T00:00:00')).toEqual([
      '01-05T09:00', '01-06T09:00', '01-07T09:00', '01-08T09:00', '01-09T09:00',
    ])
  })

  it('"all events" keeps the weeks Sunday-first when a weekday is dropped (WKST=SU)', async () => {
    const rule = buildCustomRule({ freq: 'WEEKLY', interval: 2, byDay: ['SU', 'MO'], end: { kind: 'never' } })
    const id = await createEvent(repos, 'h1', { title: 'X', start_time: '2026-01-04T09:00:00', recurrence_rule: rule })
    // From Monday Jan 19 drop Sunday: Mondays of the same fortnights.
    await formSave(`${id}~20260119T090000`, 'all', (c) => ({ ...c, byDay: ['MO'] }))
    expect(await cal('2026-01-01T00:00:00', '2026-02-20T00:00:00')).toEqual(['01-05T09:00', '01-19T09:00', '02-02T09:00', '02-16T09:00'])
  })

  it('rules written elsewhere are saved as stored when the form is not changed', () => {
    const stored = [
      'RRULE:FREQ=WEEKLY;INTERVAL=2;COUNT=10',
      'FREQ=WEEKLY;INTERVAL=2',
      'rrule:freq=weekly;byday=we,mo',
      'RRULE:FREQ=WEEKLY;COUNT=10;INTERVAL=2',
      'RRULE:FREQ=WEEKLY;BYDAY=MO,WE;WKST=SU',
      'RRULE:FREQ=WEEKLY;WKST=SU',
      'RRULE:FREQ=WEEKLY;INTERVAL=2;BYDAY=SU,MO;WKST=MO',
      'RRULE:FREQ=DAILY;UNTIL=20260309T120000Z',
      'RRULE:FREQ=WEEKLY;INTERVAL=2;BYDAY=SU,MO',
    ]
    for (const rule of stored) {
      const p = parseRepeat(rule)
      const res =
        p.kind === 'custom'
          ? resolveRepeatRule({ rule: null, custom: p.custom, startDate: '2026-01-05', stored: rule })
          : resolveRepeatRule({ rule, custom: null, startDate: '2026-01-05', stored: rule })
      expect(res).toEqual({ rule, problem: null })
    }
  })

  it('toggling the weekdays off and on again does not wipe the exceptions', async () => {
    const id = await createEvent(repos, 'h1', {
      title: 'X',
      start_time: '2026-01-05T09:00:00',
      end_time: '2026-01-05T10:00:00',
      recurrence_rule: 'RRULE:FREQ=WEEKLY;BYDAY=MO,WE;COUNT=10',
    })
    await updateEvent(repos, {
      id: `${id}~20260107T090000`,
      editMode: 'this',
      fields: eventFieldsFromForm({ title: 'Moved', start_time: '2026-01-07T11:00:00', end_time: '2026-01-07T12:00:00' }),
    })
    const before = await cal('2026-01-01T00:00:00', '2026-03-01T00:00:00')
    await formSave(`${id}~20260112T090000`, 'all', (c) => ({ ...c, byDay: ['WE', 'MO'] }))
    expect(await cal('2026-01-01T00:00:00', '2026-03-01T00:00:00')).toEqual(before)
  })

  it('a rule spelled differently but meaning the same does not wipe the exceptions', async () => {
    const id = await createEvent(repos, 'h1', {
      title: 'X',
      start_time: '2026-01-05T09:00:00',
      end_time: '2026-01-05T10:00:00',
      recurrence_rule: 'RRULE:FREQ=WEEKLY;INTERVAL=1',
    })
    await updateEvent(repos, {
      id: `${id}~20260112T090000`,
      editMode: 'this',
      fields: eventFieldsFromForm({ title: 'Moved', start_time: '2026-01-12T11:00:00', end_time: '2026-01-12T12:00:00' }),
    })
    await deleteEvent(repos, { id: `${id}~20260119T090000`, editMode: 'this' })
    const before = await cal('2026-01-01T00:00:00', '2026-02-01T00:00:00')
    // Form with Weekly still picked: the stored text is kept and 'all' changes only the title.
    const d = await loadEventDetail(repos, `${id}~20260126T090000`)
    const res = resolveRepeatRule({ rule: 'RRULE:FREQ=WEEKLY', custom: null, startDate: d!.start_time.slice(0, 10), stored: d!.recurrence_rule })
    expect(res.rule).toBe('RRULE:FREQ=WEEKLY;INTERVAL=1')
    await updateEvent(repos, {
      id: d!.id,
      editMode: 'all',
      fields: eventFieldsFromForm({ title: 'Renamed', start_time: d!.start_time, end_time: d!.end_time, recurrence_rule: 'RRULE:FREQ=WEEKLY' }),
    })
    expect(await cal('2026-01-01T00:00:00', '2026-02-01T00:00:00')).toEqual(before)
    expect(before).toEqual(['01-05T09:00', '01-12T11:00', '01-26T09:00'])
  })

  it('a date-only UNTIL is saved as stored when the form is not changed', async () => {
    const stored = 'RRULE:FREQ=DAILY;UNTIL=20260309'
    const parsed = parseRepeat(stored)
    if (parsed.kind !== 'custom') throw new Error('expected custom')
    expect(resolveRepeatRule({ rule: null, custom: parsed.custom, startDate: '2026-03-07', stored }).rule).toBe(stored)
  })
})
