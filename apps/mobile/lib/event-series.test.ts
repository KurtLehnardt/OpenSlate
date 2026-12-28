import { afterEach, beforeEach, describe, expect, it } from 'vitest'

const { runMigrations } = await import('./db/migrations')
const { openNodeDriver } = await import('./db/testing/node-driver')
const { createRepos } = await import('./db/repos')
const { expandEventRows } = await import('./recurrence')
const { createEvent, deleteEvent, eventFieldsFromForm, loadEventDetail, updateEvent } = await import('./event-series')
type EventDetail = import('./event-series').EventDetail

let db: ReturnType<typeof openNodeDriver>
let repos: ReturnType<typeof createRepos>

beforeEach(async () => {
  db = openNodeDriver()
  await runMigrations(db)
  await db.run("INSERT INTO households (id, name, timezone) VALUES ('h1', 'Home', 'America/New_York')")
  await db.run("INSERT INTO members (id, household_id, name, color) VALUES ('m1', 'h1', 'Ada', '#ff0000')")
  repos = createRepos(db)
})
afterEach(() => db.close())

/** What the calendar shows for [start, end): [id, start_time, title]. */
async function calendar(start: string, end: string) {
  const rows = await repos.events.listRange('h1', start, end)
  return expandEventRows(rows, start, end).map((o) => [o.id, o.start_time, o.title])
}

async function dailySeries(rule = 'RRULE:FREQ=DAILY') {
  return createEvent(repos, 'h1', {
    title: 'Standup',
    start_time: '2026-01-01T09:00:00',
    end_time: '2026-01-01T09:15:00',
    recurrence_rule: rule,
    member_id: 'm1',
  })
}

/**
 * What EventForm.handleSave sends for an entry opened in app/event/[id]
 * (initialValues from loadEventDetail), after the given user edits. Mirrors
 * the form: date/time fields from the initial times, trimmed optional text
 * turned into undefined, Repeat `recurrenceRule || undefined`.
 */
function formPayload(
  d: EventDetail,
  edits: { title?: string; startDate?: string; startTime?: string; endDate?: string; endTime?: string; repeat?: string | null } = {}
): Record<string, unknown> {
  const startDate = edits.startDate ?? d.start_time.slice(0, 10)
  const startTime = edits.startTime ?? d.start_time.slice(11, 16)
  const endDate = edits.endDate ?? (d.end_time ?? d.start_time).slice(0, 10)
  const endTime = edits.endTime ?? (d.end_time ?? d.start_time).slice(11, 16)
  const recurrenceRule = edits.repeat !== undefined ? edits.repeat : (d.recurrence_rule || null)
  return {
    title: (edits.title ?? d.title).trim(),
    start_time: d.all_day ? `${startDate}T00:00:00` : `${startDate}T${startTime}:00`,
    end_time: d.all_day ? `${endDate || startDate}T23:59:59` : `${endDate || startDate}T${endTime}:00`,
    all_day: d.all_day,
    location: (d.location ?? '').trim() || undefined,
    description: (d.description ?? '').trim() || undefined,
    member_id: d.member_id ?? undefined,
    recurrence_rule: recurrenceRule || undefined,
    reminder_minutes: d.reminder_minutes || undefined,
  }
}

/** Open `id` like app/event/[id], edit it in the form and save with `editMode`. */
async function saveFromForm(id: string, editMode: 'this' | 'thisAndFollowing' | 'all' | undefined, edits: Parameters<typeof formPayload>[1]) {
  const detail = await loadEventDetail(repos, id)
  expect(detail).not.toBeNull()
  return updateEvent(repos, { id: detail!.id, editMode, fields: eventFieldsFromForm(formPayload(detail!, edits)) })
}

describe('createEvent', () => {
  it('stores a single event the calendar shows with its member', async () => {
    const id = await createEvent(repos, 'h1', { title: 'Dentist', start_time: '2026-01-05T14:00:00', member_id: 'm1' })
    const [row] = await repos.events.listRange('h1', '2026-01-05T00:00:00', '2026-01-06T00:00:00')
    expect(row).toMatchObject({ id, title: 'Dentist', member: { name: 'Ada' } })
  })
})

describe("updateEvent 'this'", () => {
  it('replaces one occurrence with an exception row', async () => {
    const id = await dailySeries()
    const res = await updateEvent(repos, {
      id: `${id}~20260103T090000`,
      editMode: 'this',
      fields: { title: 'Late standup', start_time: '2026-01-03T11:00:00', end_time: '2026-01-03T11:15:00', recurrence_rule: 'RRULE:FREQ=DAILY' },
    })
    expect(res.id).not.toContain('~')
    expect(await calendar('2026-01-02T00:00:00', '2026-01-05T00:00:00')).toEqual([
      [`${id}~20260102T090000`, '2026-01-02T09:00:00', 'Standup'],
      [res.id, '2026-01-03T11:00:00', 'Late standup'],
      [`${id}~20260104T090000`, '2026-01-04T09:00:00', 'Standup'],
    ])
    const override = await repos.events.get(res.id)
    expect(override).toMatchObject({
      recurrence_rule: null,
      recurrence_parent_id: id,
      original_start: '2026-01-03T09:00:00',
      member_id: 'm1',
    })
  })

  it('editing the same occurrence again updates the existing exception', async () => {
    const id = await dailySeries()
    const first = await updateEvent(repos, { id: `${id}~20260103T090000`, editMode: 'this', fields: { title: 'A' } })
    const second = await updateEvent(repos, { id: first.id, editMode: 'this', fields: { title: 'B' } })
    expect(second.id).toBe(first.id)
    expect(await repos.events.listSeriesOverrides(id)).toHaveLength(1)
    expect((await repos.events.get(first.id))?.title).toBe('B')
  })
})

describe("updateEvent 'thisAndFollowing'", () => {
  it('splits the series: old ends the day before, new series carries the edit and later overrides', async () => {
    const id = await dailySeries()
    await repos.events.addExdate(id, '2026-01-02T09:00:00')
    await repos.events.addExdate(id, '2026-01-07T09:00:00')
    const early = await updateEvent(repos, { id: `${id}~20260103T090000`, editMode: 'this', fields: { title: 'Early override' } })
    const late = await updateEvent(repos, { id: `${id}~20260106T090000`, editMode: 'this', fields: { title: 'Late override' } })

    const res = await updateEvent(repos, {
      id: `${id}~20260105T090000`,
      editMode: 'thisAndFollowing',
      fields: { title: 'New standup', start_time: '2026-01-05T10:00:00', end_time: '2026-01-05T10:30:00', recurrence_rule: 'RRULE:FREQ=DAILY' },
    })
    const newId = res.id.split('~')[0]
    expect(res.id).toBe(`${newId}~20260105T100000`)

    const old = await repos.events.get(id)
    expect(old?.recurrence_rule).toBe('RRULE:FREQ=DAILY;UNTIL=20260104T235959Z')
    expect(old?.exdates).toEqual(['2026-01-02T09:00:00'])
    const next = await repos.events.get(newId)
    expect(next).toMatchObject({ start_time: '2026-01-05T10:00:00', end_time: '2026-01-05T10:30:00', recurrence_rule: 'RRULE:FREQ=DAILY', member_id: 'm1' })
    // The exdate after the split moved with the new times.
    expect(next?.exdates).toEqual(['2026-01-07T10:00:00'])
    expect((await repos.events.listSeriesOverrides(id)).map((o) => o.id)).toEqual([early.id])
    expect(await repos.events.listSeriesOverrides(newId)).toMatchObject([{ id: late.id, original_start: '2026-01-06T10:00:00' }])

    expect(await calendar('2026-01-01T00:00:00', '2026-01-09T00:00:00')).toEqual([
      [`${id}~20260101T090000`, '2026-01-01T09:00:00', 'Standup'],
      [early.id, '2026-01-03T09:00:00', 'Early override'],
      [`${id}~20260104T090000`, '2026-01-04T09:00:00', 'Standup'],
      [`${newId}~20260105T100000`, '2026-01-05T10:00:00', 'New standup'],
      [late.id, '2026-01-06T09:00:00', 'Late override'],
      [`${newId}~20260108T100000`, '2026-01-08T10:00:00', 'New standup'],
    ])
  })

  it('gives the new series an id that says which series and which day it came from, also when it is split again (spec 8.11)', async () => {
    const id = await dailySeries()
    const split = async (series: string, slot: string, fields: Parameters<typeof updateEvent>[1]['fields']) =>
      (await updateEvent(repos, { id: `${series}~${slot}`, editMode: 'thisAndFollowing', fields })).id.split('~')[0]
    const second = await split(id, '20260105T090000', { title: 'Two days later', start_time: '2026-01-07T09:00:00' })
    expect(second).toBe(`${id}.20260105`)
    // Counted as the first series does: its 8th is the new one's 10th.
    expect(await split(second, '20260110T090000', { title: 'Third' })).toBe(`${id}.20260108`)
    // The place is taken: another id.
    await updateEvent(repos, { id, editMode: 'all', fields: { recurrence_rule: 'RRULE:FREQ=DAILY' } })
    const other = await split(id, '20260105T090000', { title: 'Again' })
    expect(other).not.toContain(id)
    expect((await repos.events.get(second))?.title).toBe('Two days later')
  })

  it('from the first occurrence edits the whole series', async () => {
    const id = await dailySeries()
    const res = await updateEvent(repos, { id: `${id}~20260101T090000`, editMode: 'thisAndFollowing', fields: { title: 'Renamed' } })
    expect(res.id).toBe(`${id}~20260101T090000`)
    expect(await repos.events.list('h1')).toHaveLength(1)
    expect((await repos.events.get(id))?.title).toBe('Renamed')
  })
})

describe('meal-linked events (events.meal_id, CHECK events_meal_single)', () => {
  async function linkedDinner(): Promise<string> {
    await db.run(`INSERT INTO meals (id, household_id, date, meal_type, title) VALUES ('ml1', 'h1', '2026-01-05', 'dinner', 'Tacos')`)
    await db.run(`INSERT INTO events (id, household_id, title, start_time, meal_id) VALUES ('em1', 'h1', 'Tacos', '2026-01-05T18:00:00', 'ml1')`)
    return 'em1'
  }

  it("series edits ('this', 'thisAndFollowing', 'all') never put a meal_id on a series row", async () => {
    await linkedDinner()
    const id = await dailySeries()
    await updateEvent(repos, { id: `${id}~20260103T090000`, editMode: 'this', fields: { title: 'Override' } })
    const res = await updateEvent(repos, {
      id: `${id}~20260105T090000`,
      editMode: 'thisAndFollowing',
      fields: { title: 'New standup', start_time: '2026-01-05T10:00:00', end_time: '2026-01-05T10:30:00' },
    })
    const newId = res.id.split('~')[0]
    await updateEvent(repos, { id: `${newId}~20260106T100000`, editMode: 'all', fields: { title: 'Renamed' } })
    const rows = await db.all<{ id: string; meal_id: string | null }>(
      `SELECT id, meal_id FROM events WHERE recurrence_rule IS NOT NULL OR recurrence_parent_id IS NOT NULL`
    )
    expect(rows.length).toBeGreaterThanOrEqual(3)
    for (const r of rows) expect(r.meal_id, r.id).toBeNull()
    expect(await repos.events.get('em1')).toMatchObject({ meal_id: 'ml1', title: 'Tacos' })
  })

  it('editing a linked single event keeps the link; making it repeat is refused', async () => {
    const id = await linkedDinner()
    await updateEvent(repos, { id, fields: { title: 'Taco night', start_time: '2026-01-05T18:30:00' } })
    expect(await repos.events.get(id)).toMatchObject({ title: 'Taco night', meal_id: 'ml1' })
    await expect(updateEvent(repos, { id, fields: { recurrence_rule: 'RRULE:FREQ=WEEKLY' } })).rejects.toThrow(/events_meal_single/)
    expect(await repos.events.get(id)).toMatchObject({ recurrence_rule: null, meal_id: 'ml1' })
  })
})

describe("updateEvent 'all'", () => {
  it('moving the time from a later occurrence shifts the series, not its start date', async () => {
    const id = await dailySeries()
    await repos.events.addExdate(id, '2026-01-04T09:00:00')
    const ov = await updateEvent(repos, { id: `${id}~20260106T090000`, editMode: 'this', fields: { title: 'X' } })
    await updateEvent(repos, {
      id: `${id}~20260110T090000`,
      editMode: 'all',
      fields: { start_time: '2026-01-10T08:00:00', end_time: '2026-01-10T08:30:00', recurrence_rule: 'RRULE:FREQ=DAILY' },
    })
    const m = await repos.events.get(id)
    expect(m).toMatchObject({ start_time: '2026-01-01T08:00:00', end_time: '2026-01-01T08:30:00', exdates: ['2026-01-04T08:00:00'] })
    expect((await repos.events.get(ov.id))?.original_start).toBe('2026-01-06T08:00:00')
  })

  it('removing the rule makes it a single event and drops exceptions', async () => {
    const id = await dailySeries()
    await updateEvent(repos, { id: `${id}~20260103T090000`, editMode: 'this', fields: { title: 'X' } })
    const res = await updateEvent(repos, { id: `${id}~20260101T090000`, editMode: 'all', fields: { recurrence_rule: null } })
    expect(res.id).toBe(id)
    expect(await repos.events.list('h1')).toHaveLength(1)
    expect(await calendar('2026-01-01T00:00:00', '2026-01-10T00:00:00')).toEqual([[id, '2026-01-01T09:00:00', 'Standup']])
  })
})

describe('deleteEvent', () => {
  it("'this' on an occurrence adds an exdate (no longer throws)", async () => {
    const id = await dailySeries()
    await deleteEvent(repos, { id: `${id}~20260102T090000`, editMode: 'this' })
    expect((await repos.events.get(id))?.exdates).toEqual(['2026-01-02T09:00:00'])
    expect((await calendar('2026-01-01T00:00:00', '2026-01-04T00:00:00')).map((r) => r[1])).toEqual([
      '2026-01-01T09:00:00',
      '2026-01-03T09:00:00',
    ])
  })

  it("'this' on an exception row removes that occurrence instead of resurrecting it", async () => {
    const id = await dailySeries()
    const ov = await updateEvent(repos, { id: `${id}~20260102T090000`, editMode: 'this', fields: { title: 'X' } })
    await deleteEvent(repos, { id: ov.id, editMode: 'this' })
    expect(await repos.events.get(ov.id)).toBeNull()
    expect((await calendar('2026-01-02T00:00:00', '2026-01-03T00:00:00'))).toEqual([])
  })

  it("'thisAndFollowing' ends the series before the occurrence", async () => {
    const id = await dailySeries()
    await updateEvent(repos, { id: `${id}~20260105T090000`, editMode: 'this', fields: { title: 'X' } })
    await deleteEvent(repos, { id: `${id}~20260104T090000`, editMode: 'thisAndFollowing' })
    expect((await calendar('2026-01-01T00:00:00', '2026-02-01T00:00:00')).map((r) => r[1])).toEqual([
      '2026-01-01T09:00:00',
      '2026-01-02T09:00:00',
      '2026-01-03T09:00:00',
    ])
    expect(await repos.events.listSeriesOverrides(id)).toEqual([])
    // Other devices tell it from the end of a split by this mark (spec 8.11).
    expect((await repos.events.get(id))?.exdates).toEqual(['2026-01-03T23:59:59'])
  })

  it("'all' deletes the series and its exceptions", async () => {
    const id = await dailySeries()
    await updateEvent(repos, { id: `${id}~20260105T090000`, editMode: 'this', fields: { title: 'X' } })
    await deleteEvent(repos, { id: `${id}~20260104T090000`, editMode: 'all' })
    expect(await repos.events.list('h1')).toEqual([])
  })

  it('deletes a single event', async () => {
    const id = await createEvent(repos, 'h1', { title: 'One', start_time: '2026-01-05T14:00:00' })
    await deleteEvent(repos, { id })
    expect(await repos.events.get(id)).toBeNull()
  })
})

describe('loadEventDetail', () => {
  it('resolves an occurrence id to the master with that occurrence’s times', async () => {
    const id = await dailySeries()
    const d = await loadEventDetail(repos, `${id}~20260110T090000`)
    expect(d).toMatchObject({
      id: `${id}~20260110T090000`,
      start_time: '2026-01-10T09:00:00',
      end_time: '2026-01-10T09:15:00',
      series_id: id,
      recurrence_rule: 'RRULE:FREQ=DAILY',
    })
  })

  it('returns null for a deleted occurrence and the exception row for an edited one', async () => {
    const id = await dailySeries()
    await deleteEvent(repos, { id: `${id}~20260102T090000`, editMode: 'this' })
    expect(await loadEventDetail(repos, `${id}~20260102T090000`)).toBeNull()
    const ov = await updateEvent(repos, { id: `${id}~20260103T090000`, editMode: 'this', fields: { title: 'X' } })
    expect(await loadEventDetail(repos, `${id}~20260103T090000`)).toMatchObject({ id: ov.id, series_id: id })
    expect(await loadEventDetail(repos, 'unknown')).toBeNull()
  })
})

describe('editing through the real form payload', () => {
  /** Daily 09:00-09:15 series whose Jan 3 occurrence was edited ('this') to 11:00. */
  async function seriesWithEditedJan3() {
    const id = await dailySeries()
    const edited = await saveFromForm(`${id}~20260103T090000`, 'this', { startTime: '11:00', endTime: '11:15' })
    return { id, edited: edited.id }
  }

  it('an edited occurrence opens with the series Repeat value', async () => {
    const { edited } = await seriesWithEditedJan3()
    expect((await loadEventDetail(repos, edited))?.recurrence_rule).toBe('RRULE:FREQ=DAILY')
  })

  it("renaming an edited occurrence with 'All events' renames the series and keeps every occurrence and time", async () => {
    const { id, edited } = await seriesWithEditedJan3()
    const res = await saveFromForm(edited, 'all', { title: 'Sync' })
    expect(res.id).toBe(edited)
    expect(await calendar('2026-01-01T00:00:00', '2026-01-06T00:00:00')).toEqual([
      [`${id}~20260101T090000`, '2026-01-01T09:00:00', 'Sync'],
      [`${id}~20260102T090000`, '2026-01-02T09:00:00', 'Sync'],
      [edited, '2026-01-03T11:00:00', 'Sync'],
      [`${id}~20260104T090000`, '2026-01-04T09:00:00', 'Sync'],
      [`${id}~20260105T090000`, '2026-01-05T09:00:00', 'Sync'],
    ])
  })

  it("the same rename with Repeat shown as 'None' (old payload) still keeps the series", async () => {
    const { id, edited } = await seriesWithEditedJan3()
    await saveFromForm(edited, 'all', { title: 'Sync', repeat: null })
    expect((await repos.events.get(id))?.recurrence_rule).toBe('RRULE:FREQ=DAILY')
    expect(await calendar('2026-01-01T00:00:00', '2026-01-06T00:00:00')).toHaveLength(5)
  })

  it("moving an edited occurrence by an hour with 'All events' moves the series by an hour, measured from the edited time", async () => {
    const { id, edited } = await seriesWithEditedJan3()
    await saveFromForm(edited, 'all', { startTime: '12:00', endTime: '12:15' })
    expect(await repos.events.get(id)).toMatchObject({ start_time: '2026-01-01T10:00:00', end_time: '2026-01-01T10:15:00' })
    expect((await calendar('2026-01-02T00:00:00', '2026-01-05T00:00:00')).map((r) => r[1])).toEqual([
      '2026-01-02T10:00:00',
      '2026-01-03T12:00:00',
      '2026-01-04T10:00:00',
    ])
  })

  it("'This and following' from an edited occurrence keeps the following days", async () => {
    const { id, edited } = await seriesWithEditedJan3()
    const res = await saveFromForm(edited, 'thisAndFollowing', { title: 'Sync' })
    expect(res.id).toBe(edited)
    expect(await calendar('2026-01-01T00:00:00', '2026-01-06T00:00:00')).toEqual([
      [`${id}~20260101T090000`, '2026-01-01T09:00:00', 'Standup'],
      [`${id}~20260102T090000`, '2026-01-02T09:00:00', 'Standup'],
      [edited, '2026-01-03T11:00:00', 'Sync'],
      [expect.stringMatching(/~20260104T090000$/), '2026-01-04T09:00:00', 'Sync'],
      [expect.stringMatching(/~20260105T090000$/), '2026-01-05T09:00:00', 'Sync'],
    ])
  })

  it("'This and following' moving the occurrence to an earlier day does not duplicate the days between", async () => {
    const id = await dailySeries()
    const res = await saveFromForm(`${id}~20260105T090000`, 'thisAndFollowing', { startDate: '2026-01-03', endDate: '2026-01-03', startTime: '10:00', endTime: '10:15' })
    const newId = res.id.split('~')[0]
    expect(await calendar('2026-01-01T00:00:00', '2026-01-07T00:00:00')).toEqual([
      [`${id}~20260101T090000`, '2026-01-01T09:00:00', 'Standup'],
      [`${id}~20260102T090000`, '2026-01-02T09:00:00', 'Standup'],
      [`${newId}~20260103T100000`, '2026-01-03T10:00:00', 'Standup'],
      [`${newId}~20260104T100000`, '2026-01-04T10:00:00', 'Standup'],
      [`${newId}~20260105T100000`, '2026-01-05T10:00:00', 'Standup'],
      [`${newId}~20260106T100000`, '2026-01-06T10:00:00', 'Standup'],
    ])
  })

  it("choosing Repeat 'None' on a series occurrence with 'All events' does stop the series", async () => {
    const id = await dailySeries()
    await saveFromForm(`${id}~20260101T090000`, 'all', { repeat: null })
    expect(await calendar('2026-01-01T00:00:00', '2026-01-06T00:00:00')).toEqual([[id, '2026-01-01T09:00:00', 'Standup']])
  })

  it('clearing an optional field in the form clears the column', async () => {
    const id = await createEvent(repos, 'h1', { title: 'Lunch', start_time: '2026-01-05T12:00:00', location: 'Cafe' })
    await saveFromForm(id, undefined, {})
    const d = await loadEventDetail(repos, id)
    expect(d?.location).toBe('Cafe')
    await updateEvent(repos, { id, fields: eventFieldsFromForm({ ...formPayload(d!), location: undefined }) })
    expect((await repos.events.get(id))?.location).toBeNull()
  })
})

describe('occurrence ids that name no slot', () => {
  it('loadEventDetail and updateEvent reject them', async () => {
    const id = await dailySeries()
    expect(await loadEventDetail(repos, `${id}~20260103T100000`)).toBeNull()
    expect(await loadEventDetail(repos, `${id}~20251231T090000`)).toBeNull()
    await expect(updateEvent(repos, { id: `${id}~20260103T100000`, editMode: 'this', fields: { title: 'X' } })).rejects.toThrow(
      'Event not found'
    )
  })
})

describe('several members (schema v4)', () => {
  beforeEach(async () => {
    await db.run("INSERT INTO members (id, household_id, name, color, sort_order) VALUES ('m2', 'h1', 'Bo', '#00ff00', 1)")
  })

  it('an edited occurrence, a split series and a whole-series edit keep the full member set', async () => {
    const id = await createEvent(repos, 'h1', {
      title: 'Standup',
      start_time: '2026-01-01T09:00:00',
      end_time: '2026-01-01T09:15:00',
      recurrence_rule: 'RRULE:FREQ=DAILY',
      memberIds: ['m1', 'm2'],
    })
    expect((await repos.events.get(id))!.memberIds).toEqual(['m1', 'm2'])

    // "This occurrence" with a title edit: the override inherits both members.
    const one = await updateEvent(repos, { id: `${id}~20260103T090000`, editMode: 'this', fields: { title: 'Moved' } })
    expect((await repos.events.get(one.id))!).toMatchObject({ title: 'Moved', member_id: 'm1', memberIds: ['m1', 'm2'] })

    // "This and following": the new series inherits both members.
    const following = await updateEvent(repos, { id: `${id}~20260110T090000`, editMode: 'thisAndFollowing', fields: { title: 'Later' } })
    const newSeries = await loadEventDetail(repos, following.id)
    expect(newSeries).toMatchObject({ title: 'Later' })
    expect((await repos.events.get(newSeries!.series_id ?? newSeries!.id))!.memberIds).toEqual(['m1', 'm2'])

    // A member change sent by the form applies to the whole series.
    await updateEvent(repos, { id, editMode: 'all', fields: eventFieldsFromForm({ memberIds: ['m2'] }) })
    expect((await repos.events.get(id))!).toMatchObject({ member_id: 'm2', memberIds: ['m2'] })
  })
})
