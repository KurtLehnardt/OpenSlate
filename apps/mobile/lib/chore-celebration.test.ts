/** Celebrations for finished chores (issue #525): the rules. */
import { describe, expect, it, vi } from 'vitest'
import {
  CELEBRATION_CHOICES,
  EMPTY_STAGE,
  addCelebration,
  celebrationKind,
  choreCelebrationAnnouncement,
  completionDay,
  decideCelebration,
  finishedAllChores,
  nextCelebration,
  parseCelebrationLevel,
  parseShownDays,
  starOffsets,
  type Celebration,
  type TickedChore,
} from './chore-celebration'

const TZ = 'America/New_York'
/** Tuesday, 1 December 2026, 15:12 in New York. */
const NOW = '2026-12-01T20:12:00.000Z'
const members = ['Ann', 'Mia'].map((name) => ({ id: name.toLowerCase(), name, color: '#EC4899' }))

type Row = { member_id: string; completed_at: string; status?: 'done' | 'skipped' }
const at = (member_id: string, completed_at = NOW, status: 'done' | 'skipped' = 'done'): Row => ({ member_id, completed_at, status })

function chore(id: string, memberIds: string[], completions: Row[] = [], more: Record<string, unknown> = {}) {
  const done = completions.filter((c) => c.status !== 'skipped')
  return {
    id,
    assigned_member_id: memberIds[0] ?? null,
    memberIds,
    completions,
    recurrence: 'DAILY' as string | null,
    due_date: null as string | null,
    created_at: '2026-11-01T12:00:00.000Z',
    lastDoneAt: done[0]?.completed_at ?? null,
    lastDoneBy: Object.fromEntries(done.map((c) => [c.member_id, c.completed_at])),
    ...more,
  }
}

const tick = (task_id: string, member_id: string, completed_at = NOW): TickedChore => ({ id: `c-${task_id}-${member_id}`, task_id, member_id, completed_at })
const finished = (tasks: ReturnType<typeof chore>[], ticked: TickedChore, tz = TZ) => finishedAllChores(tasks, members, tz, ticked)

describe('finishedAllChores', () => {
  it('is true only for the tick that leaves the person with nothing for the day', () => {
    const open = [chore('bed', ['mia'], [at('mia')]), chore('cat', ['mia'])]
    expect(finished(open, tick('bed', 'mia'))).toBe(false)
    const all = [chore('bed', ['mia'], [at('mia')]), chore('cat', ['mia'], [at('mia')])]
    expect(finished(all, tick('cat', 'mia'))).toBe(true)
  })

  it('counts every block of the day, not only the current one', () => {
    const tasks = [chore('cat', ['mia'], [at('mia')]), chore('read', ['mia'], [], { time_block: 'evening' })]
    expect(finished(tasks, tick('cat', 'mia'))).toBe(false)
  })

  it('a chore of another day does not count', () => {
    const tasks = [chore('cat', ['mia'], [at('mia')]), chore('bins', ['mia'], [], { recurrence: 'RRULE:FREQ=WEEKLY;BYDAY=FR', due_date: '2026-11-06' })]
    expect(finished(tasks, tick('cat', 'mia'))).toBe(true)
  })

  it('a shared chore is done per person', () => {
    const tasks = [chore('table', ['ann', 'mia'], [at('mia')])]
    expect(finished(tasks, tick('table', 'mia'))).toBe(true)
    // Ann still has it.
    expect(finished([...tasks, chore('dog', ['ann'], [at('ann')])], tick('dog', 'ann'))).toBe(false)
  })

  it('a chore for anyone ends nobody’s day, and does not keep anybody’s open', () => {
    const tasks = [chore('cat', ['mia'], [at('mia')]), chore('plants', [], [at('mia')])]
    expect(finished(tasks, tick('plants', 'mia'))).toBe(false)
    expect(finished([chore('cat', ['mia'], [at('mia')]), chore('plants', [])], tick('cat', 'mia'))).toBe(true)
    expect(finished([chore('plants', [], [at('ann')])], tick('plants', 'ann'))).toBe(false)
  })

  it('a skipped chore counts as handled, as on the wall', () => {
    const tasks = [chore('bed', ['mia'], [at('mia', NOW, 'skipped')]), chore('cat', ['mia'], [at('mia')])]
    expect(finished(tasks, tick('cat', 'mia'))).toBe(true)
  })

  it('a one-off chore and one that repeats after it is done count on the day they are done', () => {
    const tasks = [
      chore('once', ['mia'], [at('mia')], { recurrence: null, due_date: '2026-11-28' }),
      chore('sheets', ['mia'], [at('mia')], { recurrence: null, repeat_mode: 'completion', repeat_every_days: 7, due_date: '2026-11-30' }),
    ]
    expect(finished(tasks, tick('once', 'mia'))).toBe(true)
    expect(finished(tasks, tick('sheets', 'mia'))).toBe(true)
    expect(finished([...tasks, chore('car', ['mia'], [], { recurrence: null, due_date: '2026-11-20' })], tick('once', 'mia'))).toBe(false)
  })

  it('the day is the household’s: a tick of 23:59 counts for that day, and yesterday’s tick not for today', () => {
    const late = '2026-12-02T04:59:00.000Z' // 23:59 on 1 December in New York
    expect(completionDay({ completed_at: late }, TZ)).toBe('2026-12-01')
    expect(completionDay({ completed_at: late }, 'Europe/London')).toBe('2026-12-02')
    const tasks = [chore('bed', ['mia'], [at('mia', NOW)]), chore('cat', ['mia'], [at('mia', late)])]
    expect(finished(tasks, tick('cat', 'mia', late))).toBe(true)
    // In London the bed was made yesterday: it is open again.
    expect(finished(tasks, tick('cat', 'mia', late), 'Europe/London')).toBe(false)
  })

  it('a removed person, or a chore that is gone, ends no day', () => {
    expect(finished([chore('cat', ['mia'], [at('mia')])], tick('cat', 'gone'))).toBe(false)
    expect(finished([chore('cat', ['mia'], [at('mia')])], tick('other', 'mia'))).toBe(false)
  })
})

describe('the setting and the days', () => {
  it('is All until chosen otherwise', () => {
    expect([undefined, null, '', 'loud'].map(parseCelebrationLevel)).toEqual(['all', 'all', 'all', 'all'])
    expect(CELEBRATION_CHOICES.map((c) => parseCelebrationLevel(c.value))).toEqual(['off', 'small', 'all'])
  })

  it('reads the days, and nothing from a damaged value', () => {
    expect(parseShownDays('{"mia":"2026-12-01","ann":3}')).toEqual({ mia: '2026-12-01' })
    expect([null, '', 'no', '[]', '"x"', 'null'].map(parseShownDays)).toEqual([{}, {}, {}, {}, {}, {}])
  })

  it('what a finished chore gets', () => {
    expect(celebrationKind('off', true, false)).toBeNull()
    expect(celebrationKind('small', true, false)).toBe('small')
    expect(celebrationKind('all', false, false)).toBe('small')
    expect(celebrationKind('all', true, false)).toBe('large')
    expect(celebrationKind('all', true, true)).toBe('small')
  })
})

describe('one at a time', () => {
  const one = (id: string, kind: Celebration['kind'], memberId = 'mia'): Celebration => ({ id, kind, memberId, day: '2026-12-01', tick: tick(id, memberId) })
  const add = (...all: Celebration[]) => all.reduce(addCelebration, EMPTY_STAGE)
  const ids = (s: ReturnType<typeof add>) => [s.current?.id ?? null, ...s.waiting.map((c) => c.id)]

  it('a newer small one replaces the small one', () => {
    expect(ids(add(one('a', 'small'), one('b', 'small', 'ann')))).toEqual(['b'])
  })

  it('a small one during a large one is dropped; a large one replaces a small one', () => {
    expect(ids(add(one('a', 'large'), one('b', 'small', 'ann')))).toEqual(['a'])
    expect(ids(add(one('a', 'small'), one('b', 'large')))).toEqual(['b'])
  })

  it('two people finish at once: one after the other, each once', () => {
    const stage = add(one('a', 'large'), one('b', 'large', 'ann'), one('d', 'large'))
    expect(ids(stage)).toEqual(['a', 'b'])
    expect(ids(nextCelebration(stage, 'a'))).toEqual(['b'])
    expect(nextCelebration(nextCelebration(stage, 'a'), 'b')).toEqual(EMPTY_STAGE)
  })

  it('a second tick of somebody who waits takes their place: the first may be undone by then', () => {
    const stage = add(one('a', 'large'), one('b', 'large', 'ann'), one('c', 'large', 'ben'), one('d', 'large', 'ann'))
    expect(ids(stage)).toEqual(['a', 'd', 'c'])
  })

  it('leaves out who is dropped, and ignores the end of one that is gone already', () => {
    const stage = add(one('a', 'large'), one('b', 'large', 'ann'), one('c', 'large', 'ben'))
    expect(ids(nextCelebration(stage, 'a', new Set(['b'])))).toEqual(['c'])
    expect(nextCelebration(stage, 'a', new Set(['b', 'c']))).toEqual(EMPTY_STAGE)
    expect(nextCelebration(stage, 'b')).toBe(stage)
  })
})

describe('what a tick gets', () => {
  const ticked = tick('bed', 'mia')
  /** Mia's only chore, done; `more` changes what is stored. */
  const facts = (more: { level?: 'off' | 'small' | 'all'; gone?: boolean; shown?: Record<string, string> } = {}) => {
    const read = vi.fn(async () => [chore('bed', ['mia'], [at('mia')])])
    return {
      read,
      level: async () => more.level ?? ('all' as const),
      exists: async () => !more.gone,
      shownDays: async () => more.shown ?? {},
      tasks: read,
      members,
      timezone: TZ,
    }
  }

  it('a large one after the last chore, read with today’s completions', async () => {
    const f = facts()
    expect(await decideCelebration(ticked, f)).toMatchObject({ id: ticked.id, kind: 'large', memberId: 'mia', day: '2026-12-01', tick: ticked })
    expect(f.read).toHaveBeenCalledWith('2026-12-01T05:00:00.000Z')
  })

  it('does not read the chores once today’s large one was shown, nor at Small', async () => {
    for (const more of [{ shown: { mia: '2026-12-01' } }, { level: 'small' as const }]) {
      const f = facts(more)
      expect((await decideCelebration(ticked, f))?.kind).toBe('small')
      expect(f.read).not.toHaveBeenCalled()
    }
  })

  it('nothing when it is off, or the tick is undone already', async () => {
    expect(await decideCelebration(ticked, facts({ level: 'off' }))).toBeNull()
    expect(await decideCelebration(ticked, facts({ gone: true }))).toBeNull()
  })
})

describe('words and stars', () => {
  it('says who', () => {
    expect(choreCelebrationAnnouncement('small', 'Mia')).toBe('Well done, Mia')
    expect(choreCelebrationAnnouncement('large', ' ')).toBe('Someone finished all chores for today')
  })

  it('places the stars in an arc over the picture, clear of the words below', () => {
    expect(starOffsets(3, 100)).toEqual([
      { x: -94, y: 34 },
      { x: 0, y: -100 },
      { x: 94, y: 34 },
    ])
    expect(starOffsets(8, 120).every((o) => o.y < 50)).toBe(true)
  })
})
