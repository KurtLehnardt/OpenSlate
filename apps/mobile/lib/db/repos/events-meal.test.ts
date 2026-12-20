import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { DEFAULT_MEAL_TIMES, MEAL_EVENT_MINUTES, mealEventTimes, mealEventTitle, mealSlotTime } from '../../meal-event-time'
import { parseWallClock, toWallClock } from '../../wallclock'
import { runMigrations } from '../migrations'
import { openNodeDriver } from '../testing/node-driver'
import type { Repos } from './types'

// lib/utils imports the React Native polyfill (Flow source); Node has crypto already.
vi.mock('react-native-get-random-values', () => ({}))
const { createRepos } = await import('./index')

let db: ReturnType<typeof openNodeDriver>
let repos: Repos

const log = (table: string) =>
  db.all<{ op: string; row_id: string }>('SELECT op, row_id FROM change_log WHERE table_name = ? ORDER BY seq', [table])
const setSettings = (settings: unknown) =>
  db.run('UPDATE households SET settings = ? WHERE id = ?', [JSON.stringify(settings), 'h1'])
const setZone = (tz: string) => db.run('UPDATE households SET timezone = ? WHERE id = ?', [tz, 'h1'])
const meal = (date: string, meal_type: 'breakfast' | 'lunch' | 'dinner' | 'snack' = 'dinner', title = 'Pasta') =>
  repos.meals.upsertSlot({ household_id: 'h1', date, meal_type, title })

beforeEach(async () => {
  db = openNodeDriver()
  await runMigrations(db)
  await db.exec(`INSERT INTO households (id, name, timezone) VALUES ('h1', 'Home', 'America/New_York')`)
  repos = createRepos(db)
})
afterEach(() => db.close())

describe('events.upsertForMeal', () => {
  it('relies on the unique partial index events_meal for ON CONFLICT (meal_id)', async () => {
    const idx = await db.get<{ sql: string }>(`SELECT sql FROM sqlite_master WHERE name = 'events_meal'`)
    expect(idx!.sql).toMatch(/CREATE UNIQUE INDEX events_meal ON events \(meal_id\) WHERE meal_id IS NOT NULL/)
  })

  it('creates the linked event: default dinner time, 45 minutes, no reminder, meal title', async () => {
    const m = await meal('2026-12-09')
    const e = await repos.events.upsertForMeal(m.id)
    expect(e).toMatchObject({
      household_id: 'h1',
      title: 'Pasta',
      start_time: '2026-12-09T18:00:00',
      end_time: '2026-12-09T18:45:00',
      reminder_minutes: null,
      meal_id: m.id,
      all_day: false,
      recurrence_rule: null,
      recurrence_parent_id: null,
    })
    expect(MEAL_EVENT_MINUTES).toBe(45)
    expect((await log('events')).map((l) => l.op)).toEqual(['I'])
  })

  it('uses the slot time from settings.meal_plan.meal_times', async () => {
    await setSettings({ meal_plan: { meal_times: { breakfast: '07:30', lunch: '13:15', dinner: '19:00', snack: '16:45' } } })
    const got: Record<string, string> = {}
    for (const slot of ['breakfast', 'lunch', 'dinner', 'snack'] as const) {
      got[slot] = (await repos.events.upsertForMeal((await meal('2026-12-09', slot)).id))!.start_time
    }
    expect(got).toEqual({
      breakfast: '2026-12-09T07:30:00',
      lunch: '2026-12-09T13:15:00',
      dinner: '2026-12-09T19:00:00',
      snack: '2026-12-09T16:45:00',
    })
  })

  it.each([
    ['no settings at all', {}],
    ['meal_plan without meal_times', { meal_plan: { slots: ['dinner'] } }],
    ['meal_times that is not an object', { meal_plan: { meal_times: 'noon' } }],
    ['meal_plan that is an array', { meal_plan: [] }],
    ['a malformed time', { meal_plan: { meal_times: { dinner: '6pm' } } }],
    ['an out-of-range time', { meal_plan: { meal_times: { dinner: '25:00' } } }],
    ['a time that is not text', { meal_plan: { meal_times: { dinner: 18 } } }],
  ])('falls back to the default slot times: %s', async (_n, settings) => {
    await setSettings(settings)
    const e = await repos.events.upsertForMeal((await meal('2026-12-09')).id)
    expect(e!.start_time).toBe('2026-12-09T18:00:00')
    const b = await repos.events.upsertForMeal((await meal('2026-12-09', 'breakfast')).id)
    expect(b!.start_time).toBe('2026-12-09T08:00:00')
  })

  it('a bad entry only affects its own slot', async () => {
    await setSettings({ meal_plan: { meal_times: { dinner: 'bad', lunch: '11:30' } } })
    expect((await repos.events.upsertForMeal((await meal('2026-12-09', 'lunch')).id))!.start_time).toBe('2026-12-09T11:30:00')
    expect((await repos.events.upsertForMeal((await meal('2026-12-09', 'dinner')).id))!.start_time).toBe('2026-12-09T18:00:00')
  })

  it('tolerates a settings column that is not valid JSON', async () => {
    await db.exec(`PRAGMA ignore_check_constraints = ON`)
    await db.run(`UPDATE households SET settings = 'not json' WHERE id = 'h1'`)
    await db.exec(`PRAGMA ignore_check_constraints = OFF`)
    const e = await repos.events.upsertForMeal((await meal('2026-12-09')).id)
    expect(e!.start_time).toBe('2026-12-09T18:00:00')
  })

  it('calling it again is an update: one event, same id, no second row', async () => {
    const m = await meal('2026-12-09')
    const a = await repos.events.upsertForMeal(m.id)
    const b = await repos.events.upsertForMeal(m.id)
    expect(b!.id).toBe(a!.id)
    expect(await db.all('SELECT id FROM events WHERE meal_id = ?', [m.id])).toHaveLength(1)
    // nothing changed, so the no-op guard logs nothing more
    expect((await log('events')).map((l) => l.op)).toEqual(['I'])
  })

  it('replanning updates only the title and keeps every time and field the user edited', async () => {
    const m = await meal('2026-12-09', 'dinner', 'Pasta')
    const created = await repos.events.upsertForMeal(m.id)
    await repos.events.update(created!.id, {
      start_time: '2026-12-09T20:15:00',
      end_time: '2026-12-09T21:30:00',
      reminder_minutes: 30,
      description: 'bring wine',
      location: 'Grandma',
      all_day: false,
    })
    // The planner replans the slot with another title; the meal id is kept.
    const replanned = await meal('2026-12-09', 'dinner', 'Tacos')
    expect(replanned.id).toBe(m.id)
    // ...and even a changed slot time in settings must not move the edited event.
    await setSettings({ meal_plan: { meal_times: { dinner: '17:00' } } })
    const e = await repos.events.upsertForMeal(m.id)
    expect(e).toMatchObject({
      id: created!.id,
      title: 'Tacos',
      start_time: '2026-12-09T20:15:00',
      end_time: '2026-12-09T21:30:00',
      reminder_minutes: 30,
      description: 'bring wine',
      location: 'Grandma',
    })
    expect((await log('events')).map((l) => l.op)).toEqual(['I', 'U', 'U'])
  })

  it('a calendar move the user made survives the next replan (upsertForMeal only updates the title)', async () => {
    const m = await meal('2026-12-09')
    const created = await repos.events.upsertForMeal(m.id)
    // the user drags the event to another day and time on the calendar
    await repos.events.update(created!.id, { start_time: '2026-12-14T09:30:00', end_time: '2026-12-14T10:15:00' })
    await meal('2026-12-09', 'dinner', 'Tacos') // the planner replans the slot
    const e = await repos.events.upsertForMeal(m.id)
    expect(e).toMatchObject({
      id: created!.id,
      title: 'Tacos',
      start_time: '2026-12-14T09:30:00',
      end_time: '2026-12-14T10:15:00',
    })
    // and again, with nothing changed
    expect(await repos.events.upsertForMeal(m.id)).toEqual(e)
  })

  it('when the meal date changes, meals.update moves the event by whole days and keeps its time of day', async () => {
    const m = await meal('2026-12-09')
    const created = await repos.events.upsertForMeal(m.id)
    await repos.events.update(created!.id, { start_time: '2026-12-09T20:15:00', end_time: '2026-12-09T21:30:00' })
    await repos.meals.update(m.id, { date: '2026-12-12' })
    expect(await repos.events.get(created!.id)).toMatchObject({
      start_time: '2026-12-12T20:15:00',
      end_time: '2026-12-12T21:30:00',
    })
    // the following replan does not undo it
    expect(await repos.events.upsertForMeal(m.id)).toMatchObject({ start_time: '2026-12-12T20:15:00' })
    // backwards, across a DST change and a month end (by calendar day, not 24 hours)
    await repos.meals.update(m.id, { date: '2026-03-08' })
    expect(await repos.events.get(created!.id)).toMatchObject({ start_time: '2026-03-08T20:15:00', end_time: '2026-03-08T21:30:00' })
    await repos.meals.update(m.id, { date: '2026-04-01' })
    expect((await repos.events.get(created!.id))!.start_time).toBe('2026-04-01T20:15:00')
  })

  it('the event keeps the offset to the meal when the user had moved it, and a null end stays null', async () => {
    const m = await meal('2026-12-09')
    const created = await repos.events.upsertForMeal(m.id)
    await repos.events.update(created!.id, { start_time: '2026-12-11T09:00:00', end_time: null })
    await repos.meals.update(m.id, { date: '2026-12-10', title: 'Moved' })
    expect(await repos.events.get(created!.id)).toMatchObject({ start_time: '2026-12-12T09:00:00', end_time: null })
    // the title is the replan's job, not update's
    expect((await repos.events.get(created!.id))!.title).toBe('Pasta')
    expect((await repos.events.upsertForMeal(m.id))!.title).toBe('Moved')
  })

  it('meals.update leaves the event alone when the date does not change, or there is no event', async () => {
    const m = await meal('2026-12-09')
    const created = await repos.events.upsertForMeal(m.id)
    await repos.meals.update(m.id, { title: 'Other', date: '2026-12-09' })
    await repos.meals.update(m.id, { meal_type: 'lunch' })
    expect(await repos.events.get(created!.id)).toEqual(created)
    const bare = await meal('2026-12-20', 'snack')
    expect(await repos.meals.update(bare.id, { date: '2026-12-21' })).toMatchObject({ date: '2026-12-21' })
    expect(await db.all('SELECT id FROM events')).toHaveLength(1)
    expect(await repos.meals.update('nope', { date: '2026-12-21' })).toBeNull()
  })

  it('moving the meal and its event is one transaction: a slot clash changes neither', async () => {
    const a = await meal('2026-12-09')
    const created = await repos.events.upsertForMeal(a.id)
    await meal('2026-12-10') // the slot a would move into
    await expect(repos.meals.update(a.id, { date: '2026-12-10' })).rejects.toThrow(/UNIQUE/)
    expect((await repos.meals.get(a.id))!.date).toBe('2026-12-09')
    expect(await repos.events.get(created!.id)).toEqual(created)
  })

  it('meals.update emits events only when the event moved', async () => {
    const m = await meal('2026-12-09')
    await repos.events.upsertForMeal(m.id)
    const { subscribe } = await import('../bus')
    await new Promise((r) => setTimeout(r, 5))
    const seen: string[] = []
    const off = subscribe((t) => seen.push(t))
    await repos.meals.update(m.id, { title: 'Tacos' })
    await new Promise((r) => setTimeout(r, 5))
    expect(seen).toEqual(['meals'])
    seen.length = 0
    await repos.meals.update(m.id, { date: '2026-12-11' })
    await new Promise((r) => setTimeout(r, 5))
    off()
    expect(seen.sort()).toEqual(['events', 'meals'])
  })

  it('a replan that changes nothing does not emit events', async () => {
    const m = await meal('2026-12-09')
    await repos.events.upsertForMeal(m.id)
    const { subscribe } = await import('../bus')
    await new Promise((r) => setTimeout(r, 5))
    const seen: string[] = []
    const off = subscribe((t) => seen.push(t))
    await repos.events.upsertForMeal(m.id)
    await new Promise((r) => setTimeout(r, 5))
    expect(seen).toEqual([])
    await repos.meals.update(m.id, { title: 'Tacos' })
    await new Promise((r) => setTimeout(r, 5))
    seen.length = 0
    await repos.events.upsertForMeal(m.id)
    await new Promise((r) => setTimeout(r, 5))
    off()
    expect(seen).toEqual(['events'])
  })

  it('returns null for an unknown meal and creates nothing', async () => {
    expect(await repos.events.upsertForMeal('nope')).toBeNull()
    expect(await db.all('SELECT id FROM events')).toEqual([])
  })

  it('emits events only when it wrote', async () => {
    const { subscribe } = await import('../bus')
    await new Promise((r) => setTimeout(r, 5)) // let the previous test's coalesced emit flush
    const seen: string[] = []
    const off = subscribe((t) => seen.push(t))
    await repos.events.upsertForMeal('nope')
    await new Promise((r) => setTimeout(r, 5))
    expect(seen).toEqual([])
    await repos.events.upsertForMeal((await meal('2026-12-09')).id)
    await new Promise((r) => setTimeout(r, 5))
    off()
    expect(seen).toEqual(['meals', 'events'])
  })

  it('works inside repos.tx and rolls back with it', async () => {
    const m = await meal('2026-12-09')
    await expect(
      repos.tx(async (r) => {
        await r.events.upsertForMeal(m.id)
        throw new Error('boom')
      })
    ).rejects.toThrow('boom')
    expect(await db.all('SELECT id FROM events')).toEqual([])
    await repos.tx((r) => r.events.upsertForMeal(m.id))
    expect(await db.all('SELECT id FROM events')).toHaveLength(1)
  })

  it('crosses midnight with a late slot time', async () => {
    await setSettings({ meal_plan: { meal_times: { snack: '23:30' } } })
    const e = await repos.events.upsertForMeal((await meal('2026-12-31', 'snack')).id)
    expect(e).toMatchObject({ start_time: '2026-12-31T23:30:00', end_time: '2027-01-01T00:15:00' })
  })

  it('FK behaviour: deleting the meal deletes its event and logs a D', async () => {
    const m = await meal('2026-12-09')
    const e = await repos.events.upsertForMeal(m.id)
    expect(await repos.meals.remove(m.id)).toBe(true)
    expect(await repos.events.get(e!.id)).toBeNull()
    expect((await log('events')).map((l) => `${l.op}:${l.row_id}`)).toEqual([`I:${e!.id}`, `D:${e!.id}`])
    // A later replan of the same slot is a new meal and gets a new event.
    const again = await repos.events.upsertForMeal((await meal('2026-12-09')).id)
    expect(again!.id).not.toBe(e!.id)
  })

  it('removing the event alone leaves the meal, and the next upsert recreates it', async () => {
    const m = await meal('2026-12-09')
    const e = await repos.events.upsertForMeal(m.id)
    await repos.events.remove(e!.id)
    expect(await repos.meals.get(m.id)).not.toBeNull()
    expect((await repos.events.upsertForMeal(m.id))!.id).not.toBe(e!.id)
  })
})

describe('events.upsertForMeal: the title rule (trimmed; blank becomes the slot name)', () => {
  it.each([
    ['  Pasta  ', 'dinner', 'Pasta'],
    ['\tTacos\n', 'lunch', 'Tacos'],
    ['', 'dinner', 'Dinner'],
    ['   ', 'breakfast', 'Breakfast'],
    ['', 'snack', 'Snack'],
    ['', 'lunch', 'Lunch'],
  ] as const)('a new event for title %j in the %s slot is titled %j', async (title, slot, expected) => {
    const e = await repos.events.upsertForMeal((await meal('2026-12-09', slot, title)).id)
    expect(e!.title).toBe(expected)
  })

  it('a replan that makes the title blank or padded updates the event title by the same rule, and nothing else', async () => {
    const m = await meal('2026-12-09', 'dinner', 'Pasta')
    const created = await repos.events.upsertForMeal(m.id)
    await repos.meals.update(m.id, { title: '   ' })
    const blank = await repos.events.upsertForMeal(m.id)
    expect(blank).toMatchObject({ id: created!.id, title: 'Dinner', start_time: created!.start_time, end_time: created!.end_time })
    await repos.meals.update(m.id, { title: '  Tacos ' })
    const padded = await repos.events.upsertForMeal(m.id)
    expect(padded).toMatchObject({ id: created!.id, title: 'Tacos', start_time: created!.start_time })
  })

  it('the stored title is the same one lib/meal-event-time.mealEventTitle gives', async () => {
    for (const [title, slot] of [[' A ', 'dinner'], ['', 'lunch'], ['  ', 'snack']] as const) {
      const e = await repos.events.upsertForMeal((await meal('2026-12-10', slot, title)).id)
      expect(e!.title).toBe(mealEventTitle({ title, meal_type: slot }))
    }
  })
})

describe('meal event times and DST', () => {
  it('mealEventTimes / mealSlotTime reject bad input', () => {
    expect(() => mealEventTimes('2026-12-9', '18:00')).toThrow()
    expect(() => mealEventTimes('2026-02-30', '18:00')).toThrow()
    expect(() => mealEventTimes('2026-12-09', '6pm')).toThrow()
    expect(mealSlotTime(null, 'dinner')).toBe(DEFAULT_MEAL_TIMES.dinner)
    expect(mealSlotTime(undefined, 'snack')).toBe('15:00')
  })

  // Transition days: America/New_York springs forward 2026-03-08 (02:00 -> 03:00) and falls back 2026-11-01
  // (02:00 -> 01:00); Pacific/Auckland springs forward 2026-09-27 (02:00 -> 03:00) and falls back 2027-04-04
  // (03:00 -> 02:00). Times are stored as household wall clock, so they must be exactly the slot time on every
  // such day, whatever zone the household or the device is in.
  const CASES: [zone: string, date: string][] = [
    ['America/New_York', '2026-03-07'],
    ['America/New_York', '2026-03-08'],
    ['America/New_York', '2026-03-09'],
    ['America/New_York', '2026-11-01'],
    ['Pacific/Auckland', '2026-09-26'],
    ['Pacific/Auckland', '2026-09-27'],
    ['Pacific/Auckland', '2027-04-04'],
    ['Pacific/Auckland', '2027-04-05'],
  ]

  it.each(CASES)('%s on %s: the stored time is the slot time and lasts 45 minutes', async (zone, date) => {
    await setZone(zone)
    for (const slot of ['breakfast', 'lunch', 'dinner', 'snack'] as const) {
      const e = await repos.events.upsertForMeal((await meal(date, slot)).id)
      const hhmm = DEFAULT_MEAL_TIMES[slot]
      expect(e!.start_time).toBe(`${date}T${hhmm}:00`)
      const [h, m] = hhmm.split(':').map(Number)
      const endMin = h * 60 + m + 45
      expect(e!.end_time).toBe(`${date}T${String(Math.floor(endMin / 60)).padStart(2, '0')}:${String(endMin % 60).padStart(2, '0')}:00`)
      // Read back in the household zone it is the same wall clock and a real 45 minute span.
      const start = parseWallClock(e!.start_time, zone)
      expect(toWallClock(start, zone)).toBe(e!.start_time)
      expect(parseWallClock(e!.end_time!, zone).getTime() - start.getTime()).toBe(45 * 60_000)
    }
  })

  it.each([
    // [zone, date, slot time, expected end] : the slot straddles the jump
    ['America/New_York', '2026-03-08', '01:50', '2026-03-08T02:35:00'], // 02:00-03:00 does not exist
    ['America/New_York', '2026-11-01', '01:30', '2026-11-01T02:15:00'], // 01:00-02:00 happens twice
    ['Pacific/Auckland', '2026-09-27', '01:45', '2026-09-27T02:30:00'], // 02:00-03:00 does not exist
    ['Pacific/Auckland', '2027-04-04', '02:30', '2027-04-04T03:15:00'], // 02:00-03:00 happens twice
  ])('%s %s: a slot at %s ends at %s (wall-clock arithmetic, as the rest of the app)', async (zone, date, time, end) => {
    await setZone(zone)
    await setSettings({ meal_plan: { meal_times: { snack: time } } })
    const e = await repos.events.upsertForMeal((await meal(date, 'snack')).id)
    expect(e).toMatchObject({ start_time: `${date}T${time}:00`, end_time: end })
  })

  it.each([
    ['America/New_York', '2026-03-08', '02:30', '2026-03-08T03:30:00', '2026-03-08T04:15:00'],
    ['America/New_York', '2026-03-08', '02:00', '2026-03-08T03:00:00', '2026-03-08T03:45:00'],
    ['Pacific/Auckland', '2026-09-27', '02:30', '2026-09-27T03:30:00', '2026-09-27T04:15:00'],
  ])('%s %s: a slot at %s inside the skipped hour is resolved forward and ends 45 minutes after that', async (zone, date, time, start, end) => {
    await setZone(zone)
    await setSettings({ meal_plan: { meal_times: { snack: time } } })
    const e = await repos.events.upsertForMeal((await meal(date, 'snack')).id)
    expect(e).toMatchObject({ start_time: start, end_time: end })
    // It never ends before it starts, and it is a real 45 minute span in the zone.
    expect(parseWallClock(end, zone).getTime() - parseWallClock(start, zone).getTime()).toBe(45 * 60_000)
  })

  it('an existing time in an ordinary hour of the same day is untouched by the gap rule', async () => {
    await setZone('America/New_York')
    await setSettings({ meal_plan: { meal_times: { snack: '03:00' } } })
    const e = await repos.events.upsertForMeal((await meal('2026-03-08', 'snack')).id)
    expect(e).toMatchObject({ start_time: '2026-03-08T03:00:00', end_time: '2026-03-08T03:45:00' })
  })

  it('an unknown household zone keeps the time as written instead of failing', async () => {
    await db.exec('PRAGMA ignore_check_constraints = ON')
    await db.run(`UPDATE households SET timezone = 'Not/AZone' WHERE id = 'h1'`)
    const e = await repos.events.upsertForMeal((await meal('2026-03-08')).id)
    expect(e).toMatchObject({ start_time: '2026-03-08T18:00:00', end_time: '2026-03-08T18:45:00' })
  })
})

describe('events.listForMeals', () => {
  it('returns the events of the given meals wherever they were moved, and nothing for others', async () => {
    const a = await meal('2026-12-09', 'dinner', 'A')
    const b = await meal('2026-12-10', 'dinner', 'B')
    const c = await meal('2026-12-11', 'dinner', 'C')
    const ea = (await repos.events.upsertForMeal(a.id))!
    const eb = (await repos.events.upsertForMeal(b.id))!
    await repos.events.upsertForMeal(c.id)
    await repos.events.update(eb.id, { start_time: '2027-01-01T09:00:00', end_time: '2027-01-01T09:45:00' })
    const got = await repos.events.listForMeals([a.id, b.id, 'nope', a.id])
    expect(got.map((e) => e.id).sort()).toEqual([ea.id, eb.id].sort())
    expect(await repos.events.listForMeals([])).toEqual([])
  })

  it('handles more ids than one chunk', async () => {
    const m = await meal('2026-12-09')
    const e = (await repos.events.upsertForMeal(m.id))!
    const ids = Array.from({ length: 1200 }, (_, i) => `x${i}`)
    ids.push(m.id)
    expect((await repos.events.listForMeals(ids)).map((x) => x.id)).toEqual([e.id])
  })
})
