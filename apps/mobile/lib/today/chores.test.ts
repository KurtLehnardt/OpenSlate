/**
 * The chore tile's rows (docs/specs/today-screen.md 3.3, 3.5): they are the chore wall's columns in the scope "all".
 * The clock is at Tuesday, 1 December 2026, 15:12 in America/New_York.
 */
import { describe, expect, it } from 'vitest'
import { buildWallColumns } from '../task-wall'
import { choreColumns, choreCount, choreRows, choreWallHref, inPairs } from './chores'
import { todayMetrics, type MetricsInput } from './layout'

const TZ = 'America/New_York'
const NOW = new Date('2026-12-01T20:12:00Z')
const TODAY = '2026-12-01'
const members = ['Ann', 'Mia', 'Leo'].map((name) => ({ id: name.toLowerCase(), name, color: '#EC4899' }))

let n = 0
const chore = (more: Record<string, unknown> & { memberIds?: string[] } = {}) => ({
  id: `t${++n}`,
  assigned_member_id: more.memberIds?.[0] ?? null,
  memberIds: [] as string[],
  completions: [] as { member_id: string; completed_at: string; status?: 'done' | 'skipped' }[],
  recurrence: 'DAILY',
  due_date: null,
  schedule_from: '2026-11-01',
  lastDoneAt: null,
  ...more,
})
const at = (member_id: string, status: 'done' | 'skipped' = 'done', completed_at = '2026-12-01T14:00:00.000Z') => ({ member_id, completed_at, status })

const counts = (columns: { name: string; done: number; total: number }[]) => columns.map((c) => `${c.name} ${c.done}/${c.total}`)

describe('choreColumns', () => {
  const tasks = [
    chore({ memberIds: ['ann'], completions: [at('ann')] }),
    // A routine of another part of the day than the one at 15:12: the wall that the tile opens shows it.
    chore({ memberIds: ['ann'], time_block: 'morning' }),
    chore({ memberIds: ['ann'], time_block: 'evening' }),
    // Weekly, on Fridays: not today.
    chore({ memberIds: ['ann'], recurrence: 'RRULE:FREQ=WEEKLY;BYDAY=FR' }),
    // Shared: done for the one who did it.
    chore({ memberIds: ['ann', 'mia'], completions: [at('mia')] }),
    // Skipped counts as handled.
    chore({ memberIds: ['mia'], completions: [at('mia', 'skipped')] }),
    // Yesterday's tick is not today's.
    chore({ memberIds: ['mia'], completions: [at('mia', 'done', '2026-11-30T20:00:00.000Z')] }),
    chore(),
    // Its only member was removed: anybody's.
    chore({ memberIds: ['gone'] }),
  ]

  it('counts what the wall counts under "Show all", whatever the block', () => {
    const rows = choreColumns(tasks, members, TZ, TODAY, NOW)
    expect(counts(rows)).toEqual(['Ann 1/4', 'Mia 2/3', 'Anyone 0/2'])
    for (const block of ['morning', 'afternoon', 'evening'] as const) {
      const wall = buildWallColumns(tasks, members, TZ, NOW, undefined, { scope: 'all', block, today: TODAY })
      expect(rows.map((r) => r.a11yLabel)).toEqual(wall.filter((c) => c.total > 0).map((c) => c.a11yLabel))
    }
  })

  it('leaves out whoever has no chore today: Leo, and a member whose chores are for another day', () => {
    expect(choreColumns([chore({ memberIds: ['ann'], recurrence: 'RRULE:FREQ=WEEKLY;BYDAY=FR' }), chore({ memberIds: ['mia'] })], members, TZ, TODAY, NOW).map((r) => r.name)).toEqual(['Mia'])
    expect(choreColumns([], members, TZ, TODAY, NOW)).toEqual([])
  })

  it('without members, a chore is anybody’s', () => {
    expect(counts(choreColumns([chore(), chore({ memberIds: ['ann'] })], [], TZ, TODAY, NOW))).toEqual(['Anyone 0/2'])
  })
})

describe('choreRows', () => {
  const rows = (length: number) => choreRows(Array.from({ length }, (_, i) => i))

  it('shows up to 8 rows, and 7 with the rest counted beyond that', () => {
    for (const length of [0, 1, 4, 5, 8]) expect([rows(length).shown.length, rows(length).hidden.length], String(length)).toEqual([length, 0])
    expect([rows(9).shown.length, rows(9).hidden]).toEqual([7, [7, 8]])
    expect([rows(10).shown.length, rows(10).hidden]).toEqual([7, [7, 8, 9]])
  })
})

describe('choreCount', () => {
  it('is done of total, and the number alone when all are done', () => {
    expect(choreCount({ done: 3, total: 5 })).toEqual({ all: false, text: '3/5' })
    expect(choreCount({ done: 0, total: 1 })).toEqual({ all: false, text: '0/1' })
    expect(choreCount({ done: 5, total: 5 })).toEqual({ all: true, text: '5' })
  })
})

describe('inPairs', () => {
  const metrics = (more: Partial<MetricsInput> = {}) =>
    todayMetrics({ width: 928, height: 768, factor: 1, spacing: 'compact', isPad: true, times: ['10:30 AM'], ...more })
  const rows = (length: number, total = 5) => Array.from({ length }, () => ({ done: total - 1, total }))

  it('from 5 rows on, where the counts fit beside the avatars', () => {
    const wall = metrics()
    expect(inPairs(wall, 332, rows(4))).toBe(false)
    for (const n of [5, 7, 8]) expect(inPairs(wall, 332, rows(n)), String(n)).toBe(true)
  })

  it('stays one column where a count would not show whole: large text in a narrow tile', () => {
    const large = metrics({ width: 320, height: 700, factor: 2 })
    expect(inPairs(large, 288, rows(5, 12))).toBe(false)
    expect(inPairs(metrics({ width: 320, height: 700 }), 288, rows(5, 12))).toBe(true)
  })
})

describe('the sizes of section 3.3', () => {
  const of = (width: number, height: number) => {
    const m = todayMetrics({ width, height, factor: 1, spacing: 'compact', isPad: true, times: ['10:30 AM'] })
    const { tileLabel, choreName, choreCount, chorePair, chorePairCount } = m.size
    return { tileLabel, one: [choreName, choreCount, m.chore.bar, m.chore.row], two: [chorePair, chorePairCount, m.chore.pairRow] }
  }

  it('on the wall and on a narrow screen', () => {
    expect(of(928, 768)).toEqual({ tileLabel: 20, one: [24, 24, 12, 48], two: [18, 22, 52] })
    expect(of(375, 700)).toEqual({ tileLabel: 15, one: [18, 18, 10, 44], two: [15, 18, 44] })
  })
})

describe('choreWallHref', () => {
  it('opens the wall, with the column in view, and says that Today asked', () => {
    expect(choreWallHref('m 1&x')).toBe('/(tabs)/tasks?wall=1&member=m%201%26x&from=today')
    expect(choreWallHref()).toBe('/(tabs)/tasks?wall=1&from=today')
  })
})
