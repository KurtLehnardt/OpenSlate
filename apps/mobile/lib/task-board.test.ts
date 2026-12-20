import { describe, expect, it } from 'vitest'
import { boardProgress, buildBoard, canActToday, emptyNowCopy, scopeA11yLabel, scopeLabel, upcomingDueTimes, type BoardInput, type BoardableTask } from './task-board'
import { memberProgress } from './task-progress'
import { buildWallColumns } from './task-wall'
import { filterTasks } from './tasks-segment'
import { parseWallClock } from './wallclock'

const TZ = 'America/New_York'
const at = (wall: string) => parseWallClock(wall, TZ)
// Saturday 2026-12-19, 10:00 in New York (morning).
const TODAY = '2026-12-19'
const NOW = at('2026-12-19T10:00:00')

const t = (id: string, over: Partial<BoardableTask> & { category?: string | null } = {}): BoardableTask & { category: string | null } => ({
  id,
  assigned_member_id: null,
  memberIds: null,
  category: null,
  recurrence: null,
  created_at: '2026-12-01T12:00:00.000Z',
  time_block: null,
  due_date: null,
  due_time: null,
  end_date: null,
  repeat_mode: 'schedule',
  repeat_every_days: null,
  completions: [],
  lastDoneAt: null,
  ...over,
})

const input = (over: Partial<BoardInput> = {}): BoardInput => ({
  scope: 'now',
  block: 'morning',
  today: TODAY,
  tz: TZ,
  now: NOW,
  viewerId: 'ann',
  activeMemberIds: ['ann', 'bo'],
  ...over,
})

const ids = (entries: Array<{ id: string }>) => entries.map((e) => e.id)

describe('Now and All', () => {
  const tasks = [
    t('legacy'),
    t('morning', { time_block: 'morning', recurrence: 'daily' }),
    t('evening', { time_block: 'evening', recurrence: 'daily' }),
    t('weekdays', { time_block: 'morning', due_date: '2026-12-14', recurrence: 'RRULE:FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR' }),
    t('future', { due_date: '2026-12-24' }),
    t('ended', { recurrence: 'daily', due_date: '2026-12-01', end_date: '2026-12-18' }),
    t('afterDone', { repeat_mode: 'completion', repeat_every_days: 3, due_date: '2026-12-01', lastDoneAt: at('2026-12-18T09:00:00').toISOString() }),
  ]

  it('Now shows chores due today and the current block routines only', () => {
    expect(ids(buildBoard(tasks, input()))).toEqual(['legacy', 'morning'])
    expect(ids(buildBoard(tasks, input({ block: 'evening' })))).toEqual(['legacy', 'evening'])
    expect(ids(buildBoard(tasks, input({ block: 'afternoon' })))).toEqual(['legacy'])
  })

  it('All shows every task, in input order, each with its day info', () => {
    const all = buildBoard(tasks, input({ scope: 'all' }))
    expect(ids(all)).toEqual(ids(tasks))
    const byId = Object.fromEntries(all.map((e) => [e.id, e.board]))
    expect(byId.future.day).toMatchObject({ dueToday: false, nextDay: '2026-12-24' })
    expect(byId.weekdays.day).toMatchObject({ dueToday: false, nextDay: '2026-12-21' })
    expect(byId.ended.day.ended).toBe(true)
    expect(byId.afterDone.day.nextDay).toBe('2026-12-21')
    expect(byId.evening).toMatchObject({ inBlock: false, now: false })
  })

  it('member and category filters apply on top of Now', () => {
    const mine = [
      t('a', { assigned_member_id: 'ann', memberIds: ['ann'], category: 'Kitchen' }),
      t('b', { assigned_member_id: 'bo', memberIds: ['bo'], category: 'Kitchen' }),
      t('c', { assigned_member_id: 'bo', memberIds: ['bo'], time_block: 'evening', recurrence: 'daily' }),
    ]
    const now = buildBoard(mine, input())
    expect(ids(filterTasks(now, { filter: 'all', memberId: 'bo' }, 'ann', ['ann', 'bo']))).toEqual(['b'])
    expect(ids(filterTasks(now, { filter: 'mine', memberId: null }, 'ann', ['ann', 'bo']))).toEqual(['a'])
    expect(ids(filterTasks(now, { filter: 'Kitchen', memberId: null }, 'ann', ['ann', 'bo']))).toEqual(['a', 'b'])
  })

  it('the progress bars and the wall count only what Now shows', () => {
    const mine = [
      t('m', { assigned_member_id: 'ann', memberIds: ['ann'], time_block: 'morning', recurrence: 'daily' }),
      t('e', { assigned_member_id: 'ann', memberIds: ['ann'], time_block: 'evening', recurrence: 'daily' }),
      t('w', { assigned_member_id: 'ann', memberIds: ['ann'], due_date: '2026-12-21', recurrence: 'weekly' }),
    ]
    const ann = { id: 'ann', name: 'Ann', color: '#f00' }
    const now = buildBoard(mine, input())
    expect(memberProgress(now, [ann], TZ, NOW)[0]).toMatchObject({ done: 0, total: 1 })
    expect(buildWallColumns(now, [ann], TZ, NOW)[0].items.map((i) => i.task.id)).toEqual(['m'])
    const all = buildBoard(mine, input({ scope: 'all' }))
    expect(memberProgress(all, [ann], TZ, NOW)[0].total).toBe(3)
  })
})

describe('overdue, skipped and streaks as the viewer sees them', () => {
  it('overdue after the due time unless the viewer handled it', () => {
    const due = t('d', { due_date: TODAY, due_time: '09:30' })
    expect(buildBoard([due], input())[0].board.overdue).toBe(true)
    expect(buildBoard([due], input({ now: at('2026-12-19T09:00:00') }))[0].board.overdue).toBe(false)
    const done = { ...due, completions: [{ member_id: 'ann', completed_at: at('2026-12-19T09:45:00').toISOString() }] }
    expect(buildBoard([done], input())[0].board.overdue).toBe(false)
    const skipped = { ...due, completions: [{ member_id: 'ann', completed_at: at('2026-12-19T09:45:00').toISOString(), status: 'skipped' as const }] }
    expect(buildBoard([skipped], input())[0].board).toMatchObject({ overdue: false, skipped: true })
  })

  it('a shared task shows the viewer their own streak; a viewer outside it gets none', () => {
    const rows = ['2026-12-17', '2026-12-18'].map((d) => ({ member_id: 'ann', completed_at: at(`${d}T08:00:00`).toISOString() }))
    const shared = t('s', { assigned_member_id: 'ann', memberIds: ['ann', 'bo'], due_date: '2026-12-01', recurrence: 'daily', completions: rows })
    expect(buildBoard([shared], input())[0].board.streak).toEqual({ count: 2, capped: false })
    expect(buildBoard([shared], input({ viewerId: 'bo' }))[0].board.streak).toEqual({ count: 0, capped: false })
    expect(buildBoard([shared], input({ viewerId: 'mom' }))[0].board.streak).toBeNull()
    const single = { ...shared, memberIds: ['ann'] }
    expect(buildBoard([single], input({ viewerId: 'mom' }))[0].board.streak).toEqual({ count: 2, capped: false })
  })

  it('upcomingDueTimes lists the due times still ahead, once each, in order', () => {
    const entries = buildBoard(
      [
        t('a', { due_date: TODAY, due_time: '15:00' }),
        t('b', { due_date: TODAY, due_time: '11:00' }),
        t('c', { due_date: TODAY, due_time: '15:00' }),
        t('d', { due_date: TODAY, due_time: '08:00' }),
        t('e'),
      ],
      input(),
    )
    expect(upcomingDueTimes(entries, NOW)).toEqual([at('2026-12-19T11:00:00').getTime(), at('2026-12-19T15:00:00').getTime()])
  })
})

describe('labels', () => {
  it('reads the scope and the empty state', () => {
    expect(scopeLabel('now', 'morning')).toBe('Now: Morning')
    expect(scopeLabel('all', 'evening')).toBe('Show all')
    expect(scopeA11yLabel('now', 'afternoon')).toBe('Showing what is due now, afternoon')
    expect(scopeA11yLabel('all', 'afternoon')).toBe('Showing all tasks')
    expect(emptyNowCopy('evening')).toEqual({ title: 'Nothing due this evening', subtitle: 'Tap Show all to see every task' })
  })
})

describe('a shared one-off chore is done per member (review B2)', () => {
  // Ann did it yesterday, Bo never did.
  const shared = t('shared', {
    assigned_member_id: 'ann',
    memberIds: ['ann', 'bo'],
    due_date: '2026-12-18',
    lastDoneBy: { ann: at('2026-12-18T09:00:00').toISOString() },
    lastDoneAt: at('2026-12-18T09:00:00').toISOString(),
    completions: [{ member_id: 'ann', completed_at: at('2026-12-18T09:00:00').toISOString(), status: 'done' }],
  })
  const members = [
    { id: 'ann', name: 'Ann' },
    { id: 'bo', name: 'Bo' },
  ]

  it('the list shows it to Bo and not to Ann, and a parent sees it until both are done', () => {
    expect(ids(buildBoard([shared], input({ viewerId: 'ann' })))).toEqual([])
    expect(ids(buildBoard([shared], input({ viewerId: 'bo' })))).toEqual(['shared'])
    expect(ids(buildBoard([shared], input({ viewerId: null })))).toEqual(['shared'])
    expect(buildBoard([shared], input({ viewerId: 'bo' }))[0].board.overdue).toBe(true)
  })

  it('the progress strip counts it for Bo only', () => {
    const p = boardProgress([shared], members, { scope: 'now', block: 'morning', today: TODAY, tz: TZ, now: NOW })
    expect(p.map((m) => [m.name, m.done, m.total])).toEqual([['Ann', 0, 0], ['Bo', 0, 1]])
  })

  it('each wall column is the board as its member sees it, with its own overdue', () => {
    const cols = buildWallColumns([shared], members, TZ, NOW, undefined, { scope: 'now', block: 'morning', today: TODAY })
    expect(cols.map((c) => [c.name, c.items.length, c.total])).toEqual([['Ann', 0, 0], ['Bo', 1, 1]])
    expect(cols[1].items[0].board?.overdue).toBe(true)
    const all = buildWallColumns([shared], members, TZ, NOW, undefined, { scope: 'all', block: 'morning', today: TODAY })
    expect(all[0].items[0].board).toMatchObject({ overdue: false })
    expect(all[0].items[0].board?.day.ended).toBe(true)
    expect(all[1].items[0].board?.overdue).toBe(true)
  })
})

describe('done early from Show all (review M6)', () => {
  it('only a task due today can be done, credited or skipped', () => {
    const board = buildBoard([t('legacy'), t('future', { due_date: '2026-12-24' }), t('weekly', { recurrence: 'weekly', due_date: '2026-12-14' })], input({ scope: 'all' }))
    const byId = Object.fromEntries(board.map((e) => [e.id, canActToday(e.board)]))
    // 2026-12-19 is a Saturday: the weekly chore anchored on Monday 12-14 is next due 12-21.
    expect(byId).toEqual({ legacy: true, future: false, weekly: false })
    expect(canActToday(undefined)).toBe(true)
  })
})
