/**
 * The columns of schema v13 through the repositories: tasks.icon (#247), and
 * events.countdown (#248) and lists.color (#249), which have no screen yet but
 * must not be lost by anything the app does to a row.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { updateEvent } from '../../event-series'
import { runMigrations } from '../migrations'
import { openNodeDriver } from '../testing/node-driver'
import { createRepos } from './index'
import type { Repos } from './types'

let db: ReturnType<typeof openNodeDriver>
let repos: Repos
beforeEach(async () => {
  db = openNodeDriver()
  await runMigrations(db)
  await db.exec(`
    INSERT INTO households (id, name, timezone) VALUES ('h1', 'Home', 'UTC');
    INSERT INTO members (id, household_id, name, color) VALUES ('ann', 'h1', 'Ann', '#f00');
  `)
  repos = createRepos(db)
})
afterEach(() => db.close())

describe('tasks.icon', () => {
  it('is saved, read by every query, kept by other edits and cleared by null; a task without one has null', async () => {
    const t = await repos.tasks.create({ household_id: 'h1', title: 'Teeth', icon: '🦷', recurrence: 'daily', time_block: 'morning', memberIds: ['ann'] })
    const plain = await repos.tasks.create({ household_id: 'h1', title: 'Bins' })
    expect(t.icon).toBe('🦷')
    expect(plain.icon).toBeNull()
    expect(Object.fromEntries((await repos.tasks.list('h1')).map((x) => [x.title, x.icon]))).toEqual({ Teeth: '🦷', Bins: null })
    expect(Object.fromEntries((await repos.tasks.listWithCompletions('h1')).map((x) => [x.title, x.icon]))).toEqual({ Teeth: '🦷', Bins: null })
    // Another repeat, another block, other members, a completion: the picture stays.
    await repos.tasks.update(t.id, { title: 'Brush teeth', recurrence: 'weekly', time_block: 'evening', memberIds: [] })
    await repos.tasks.complete(t.id, 'ann')
    expect((await repos.tasks.get(t.id))!.icon).toBe('🦷')
    expect((await repos.tasks.update(t.id, { icon: null }))!.icon).toBeNull()
  })

  it('a new picture does not start a new schedule: what was done today still counts', async () => {
    const t = await repos.tasks.create({ household_id: 'h1', title: 'Sheets', due_date: '2026-12-20', repeat_mode: 'completion', repeat_every_days: 3 })
    expect((await repos.tasks.update(t.id, { icon: '🛏️' }))!.schedule_from).toBeNull()
  })
})

describe('lists.color', () => {
  it('is saved on create, changed and cleared by update, kept by a rename and a reorder; null by default', async () => {
    const a = await repos.lists.create({ household_id: 'h1', name: 'Groceries', color: '#336699' })
    const b = await repos.lists.create({ household_id: 'h1', name: 'Hardware' })
    expect([a.color, b.color]).toEqual(['#336699', null])
    await repos.lists.update(a.id, { name: 'Food' })
    await repos.lists.reorder([b.id, a.id])
    expect((await repos.lists.listWithCounts('h1')).map((l) => l.color)).toEqual([null, '#336699'])
    expect((await repos.lists.update(a.id, { color: null }))!.color).toBeNull()
  })
})

describe('events.countdown', () => {
  const EVENT = { household_id: 'h1', title: 'Trip', start_time: '2026-12-01T10:00:00' }

  it('is a boolean, false by default, and kept by other edits', async () => {
    const trip = await repos.events.create({ ...EVENT, countdown: true })
    expect(trip.countdown).toBe(true)
    expect((await repos.events.create(EVENT)).countdown).toBe(false)
    await updateEvent(repos, { id: trip.id, fields: { title: 'Big trip' } })
    expect(await repos.events.get(trip.id)).toMatchObject({ title: 'Big trip', countdown: true })
    expect((await repos.events.update(trip.id, { countdown: false }))!.countdown).toBe(false)
  })

  it('a day of a series edited on its own, and a series split in two, keep it', async () => {
    const series = await repos.events.create({ ...EVENT, recurrence_rule: 'RRULE:FREQ=WEEKLY;BYDAY=TU', countdown: true })
    const day = await updateEvent(repos, { id: series.id, occurrenceStart: '2026-12-08T10:00:00', editMode: 'this', fields: { title: 'One day' } })
    expect(await repos.events.get(day.id)).toMatchObject({ title: 'One day', countdown: true })
    await updateEvent(repos, { id: series.id, occurrenceStart: '2026-12-15T10:00:00', editMode: 'thisAndFollowing', fields: { title: 'From here' } })
    const rows = await db.all<{ title: string; countdown: number }>('SELECT title, countdown FROM events ORDER BY title')
    expect(rows).toEqual(['From here', 'One day', 'Trip'].map((title) => ({ title, countdown: 1 })))
  })
})
