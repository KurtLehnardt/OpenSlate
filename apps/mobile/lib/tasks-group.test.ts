import { describe, expect, it } from 'vitest'
import {
  UNCATEGORISED_KEY,
  buildTaskListRows,
  categoryKey,
  groupHeaderA11yLabel,
  groupProgressFraction,
  groupProgressLabel,
  groupTasksByCategory,
  MAX_COLLAPSED_KEYS,
  collapsedForHousehold,
  collapsedStorageKey,
  keepCollapsedKey,
  categoryFilterOptions,
  parseCollapsed,
  serializeCollapsed,
  toggleCollapsed,
} from './tasks-group'
import { completionState, filterTasks } from './tasks-segment'

interface T {
  id: string
  category: string | null
  assigned_member_id: string | null
  memberIds?: string[]
  isCompletedToday: boolean
  completedTodayBy?: string[]
}

let n = 0
function task(over: Partial<T> = {}): T {
  n += 1
  return { id: `t${n}`, category: null, assigned_member_id: null, isCompletedToday: false, ...over }
}

const summary = (groups: ReturnType<typeof groupTasksByCategory<T>>) =>
  groups.map((g) => [g.label, g.done, g.total])

describe('groupTasksByCategory: order', () => {
  it('lists default categories in their listed order, then custom A to Z, then Uncategorised', () => {
    const groups = groupTasksByCategory(
      [
        task({ category: null }),
        task({ category: 'Zoo' }),
        task({ category: 'Pets' }),
        task({ category: 'apples' }),
        task({ category: 'Chores' }),
        task({ category: 'School' }),
        task({ category: 'Kitchen' }),
      ],
      null,
    )
    expect(groups.map((g) => g.label)).toEqual(['Chores', 'School', 'Pets', 'Kitchen', 'apples', 'Zoo', 'Uncategorised'])
  })

  it('treats blank and whitespace categories as Uncategorised', () => {
    const groups = groupTasksByCategory([task({ category: '' }), task({ category: '   ' }), task({ category: null })], null)
    expect(groups).toHaveLength(1)
    expect(groups[0]).toMatchObject({ key: UNCATEGORISED_KEY, label: 'Uncategorised', category: null, total: 3 })
  })

  it('joins categories case-insensitively and shows the default spelling', () => {
    const groups = groupTasksByCategory([task({ category: 'chores' }), task({ category: 'CHORES ' })], null)
    expect(groups).toHaveLength(1)
    expect(groups[0]).toMatchObject({ label: 'Chores', category: 'Chores', total: 2 })
  })

  it('uses the first task spelling for a custom category', () => {
    const groups = groupTasksByCategory([task({ category: 'Piano' }), task({ category: 'piano' })], null)
    expect(groups.map((g) => g.label)).toEqual(['Piano'])
  })

  it('does not let a custom category named like the Uncategorised group merge with it', () => {
    const groups = groupTasksByCategory([task({ category: 'Uncategorised' }), task({ category: null })], null)
    expect(groups.map((g) => g.key)).toEqual(['c:uncategorised', UNCATEGORISED_KEY])
  })

  it('keeps input order inside a group', () => {
    const a = task({ category: 'Home' })
    const b = task({ category: 'Home' })
    const c = task({ category: 'Home' })
    expect(groupTasksByCategory([b, c, a], null)[0].tasks).toEqual([b, c, a])
  })
})

describe('groupTasksByCategory: empty groups', () => {
  it('gives no groups for no tasks', () => {
    expect(groupTasksByCategory([], 'm1')).toEqual([])
  })

  it('makes no group for a category with no tasks left after filtering', () => {
    const tasks = [
      task({ category: 'Chores', assigned_member_id: 'm1' }),
      task({ category: 'School', assigned_member_id: 'm2' }),
    ]
    const filtered = filterTasks(tasks, { filter: 'all', memberId: 'm1' }, null)
    expect(summary(groupTasksByCategory(filtered, 'm1'))).toEqual([['Chores', 0, 1]])
  })

  it('counts an all-undone group as 0 of total', () => {
    const groups = groupTasksByCategory([task({ category: 'Home' }), task({ category: 'Home' })], null)
    expect(summary(groups)).toEqual([['Home', 0, 2]])
    expect(groupProgressFraction(groups[0])).toBe(0)
  })
})

describe('groupTasksByCategory: progress', () => {
  it('counts a single-member or unassigned task done when anyone completed it today', () => {
    const groups = groupTasksByCategory(
      [
        task({ category: 'Chores', isCompletedToday: true }),
        task({ category: 'Chores', assigned_member_id: 'm1', isCompletedToday: true }),
        task({ category: 'Chores', assigned_member_id: 'm1' }),
      ],
      'm2',
    )
    expect(summary(groups)).toEqual([['Chores', 2, 3]])
  })

  describe('shared tasks', () => {
    const shared = (by: string[]) =>
      task({ category: 'Chores', memberIds: ['m1', 'm2', 'm3'], isCompletedToday: by.length > 0, completedTodayBy: by })

    it("counts by the viewer's own completion, once per task", () => {
      const tasks = [shared(['m1']), shared(['m2', 'm3']), shared([])]
      expect(summary(groupTasksByCategory(tasks, 'm1'))).toEqual([['Chores', 1, 3]])
      expect(summary(groupTasksByCategory(tasks, 'm2'))).toEqual([['Chores', 1, 3]])
      expect(summary(groupTasksByCategory(tasks, 'm3'))).toEqual([['Chores', 1, 3]])
    })

    it('with no viewer, counts a shared task done only when every member is done', () => {
      const tasks = [shared(['m1', 'm2']), shared(['m1', 'm2', 'm3'])]
      expect(summary(groupTasksByCategory(tasks, null))).toEqual([['Chores', 1, 2]])
    })

    it('a parent who is not a member sees a shared task done only when all members are', () => {
      const tasks = [shared(['m1', 'm2', 'm3']), shared(['m1']), shared([])]
      expect(summary(groupTasksByCategory(tasks, 'mom'))).toEqual([['Chores', 1, 3]])
    })

    it('counts only active members: a removed member does not hold the count down', () => {
      const tasks = [shared(['m1', 'm2'])]
      expect(summary(groupTasksByCategory(tasks, 'mom', ['m1', 'm2', 'm3']))).toEqual([['Chores', 0, 1]])
      expect(summary(groupTasksByCategory(tasks, 'mom', ['m1', 'm2']))).toEqual([['Chores', 1, 1]])
    })
  })

  describe('member filter', () => {
    const tasks = [
      task({ category: 'Chores', assigned_member_id: 'm1', isCompletedToday: true }),
      task({ category: 'Chores', assigned_member_id: 'm2', isCompletedToday: true }),
      task({ category: 'Chores' }),
      task({ category: 'Chores', memberIds: ['m1', 'm2'], completedTodayBy: ['m2'], isCompletedToday: true }),
      task({ category: null, assigned_member_id: 'm2' }),
    ]

    it("counts only the filtered member's tasks, plus unassigned ones, in the current member's view", () => {
      const filtered = filterTasks(tasks, { filter: 'all', memberId: 'm1' }, 'm9')
      // m9 is not a member: the shared task is not done until both are.
      expect(summary(groupTasksByCategory(filtered, 'm9'))).toEqual([['Chores', 1, 3]])
    })

    it('does not change a card or header when the filter picks another member', () => {
      const filtered = filterTasks(tasks, { filter: 'all', memberId: 'm2' }, 'm1')
      // Viewer m1 (current member) has not completed the shared task: 1 done (m2's own task is done).
      expect(summary(groupTasksByCategory(filtered, 'm1'))).toEqual([
        ['Chores', 1, 3],
        ['Uncategorised', 0, 1],
      ])
    })

    it('narrows to one group under a category filter, matching trimmed and case-insensitively', () => {
      const withCase = [...tasks, task({ category: ' chores ', assigned_member_id: 'm1' })]
      const filtered = filterTasks(withCase, { filter: 'Chores', memberId: null }, 'm1')
      expect(summary(groupTasksByCategory(filtered, 'm1'))).toEqual([['Chores', 2, 5]])
    })
  })

  describe('header count equals the cards shown done', () => {
    const viewers = ['m1', 'm2', 'm3', 'mom', null]
    const tasks = [
      task({ category: 'Chores', isCompletedToday: true }),
      task({ category: 'Chores', assigned_member_id: 'm1' }),
      task({ category: 'Chores', memberIds: ['m1', 'm2'], completedTodayBy: ['m1'], isCompletedToday: true }),
      task({ category: 'Chores', memberIds: ['m1', 'm2'], completedTodayBy: ['m1', 'm2'], isCompletedToday: true }),
      task({ category: 'Home', memberIds: ['m2', 'm3', 'gone'], completedTodayBy: ['m2', 'm3'], isCompletedToday: true }),
      task({ category: null, memberIds: ['m3', 'm1'], completedTodayBy: ['m3'], isCompletedToday: true }),
    ]
    const active = ['m1', 'm2', 'm3']

    it.each(viewers)('for viewer %s', (viewer) => {
      for (const g of groupTasksByCategory(tasks, viewer, active)) {
        const cardsDone = g.tasks.filter((t) => completionState(t, viewer, active).done).length
        expect(g.done).toBe(cardsDone)
      }
    })
  })

  describe('recurring tasks, per day', () => {
    // The query turns completions into "done today" for the household day, so a
    // daily task is undone again on the next day. The grouping just follows it.
    const dailyShared = (by: string[]) =>
      task({ category: 'Morning', memberIds: ['m1', 'm2'], completedTodayBy: by, isCompletedToday: by.length > 0 })
    const dailySolo = (done: boolean) => task({ category: 'Morning', assigned_member_id: 'm1', isCompletedToday: done })

    it('resets the count when the next day has no completions', () => {
      const monday = [dailySolo(true), dailyShared(['m1'])]
      const tuesday = [dailySolo(false), dailyShared([])]
      expect(summary(groupTasksByCategory(monday, 'm1'))).toEqual([['Morning', 2, 2]])
      expect(summary(groupTasksByCategory(tuesday, 'm1'))).toEqual([['Morning', 0, 2]])
    })

    it('does not count yesterday\'s other member against today', () => {
      expect(summary(groupTasksByCategory([dailyShared(['m2'])], 'm1'))).toEqual([['Morning', 0, 1]])
    })
  })
})

describe('progress text', () => {
  const g = { done: 2, total: 5, label: 'Chores' }

  it('reads "N of M done"', () => {
    expect(groupProgressLabel(g)).toBe('2 of 5 done')
  })

  it('gives a 0 to 1 fraction, 0 when empty', () => {
    expect(groupProgressFraction(g)).toBe(0.4)
    expect(groupProgressFraction({ done: 0, total: 0 })).toBe(0)
    expect(groupProgressFraction({ done: 3, total: 3 })).toBe(1)
  })

  it('announces title, progress and state', () => {
    expect(groupHeaderA11yLabel(g, false)).toBe('Chores, 2 of 5 done')
    expect(groupHeaderA11yLabel(g, true)).toBe('Chores, 2 of 5 done, collapsed')
  })

  it('keys categories case-insensitively', () => {
    expect(categoryKey(' Chores ')).toBe(categoryKey('chores'))
    expect(categoryKey(null)).toBe(UNCATEGORISED_KEY)
  })
})

describe('collapsed set', () => {
  it('round-trips through the stored form, keeping order', () => {
    const set = new Set(['h1:c:school', `h1:${UNCATEGORISED_KEY}`])
    expect([...parseCollapsed(serializeCollapsed(set))]).toEqual([...set])
  })

  it('ignores missing or corrupt values', () => {
    for (const raw of [null, undefined, '', 'nope', '{"a":1}', '"x"', '5']) expect(parseCollapsed(raw).size).toBe(0)
  })

  it('keeps only string keys', () => {
    expect([...parseCollapsed('["a", 3, null, "", "b"]')]).toEqual(['a', 'b'])
  })

  it('over the cap, drops the oldest keys and keeps the newest', () => {
    const many = new Set(Array.from({ length: MAX_COLLAPSED_KEYS + 5 }, (_, i) => `k${i}`))
    const back = [...parseCollapsed(serializeCollapsed(many))]
    expect(back).toHaveLength(MAX_COLLAPSED_KEYS)
    expect(back[0]).toBe('k5')
    expect(back.at(-1)).toBe(`k${MAX_COLLAPSED_KEYS + 4}`)
    // A section collapsed now, at the cap, is not the one that goes.
    const full = new Set(Array.from({ length: MAX_COLLAPSED_KEYS }, (_, i) => `k${i}`))
    const withNew = toggleCollapsed(full, 'c:zoo')
    expect(parseCollapsed(serializeCollapsed(withNew)).has('c:zoo')).toBe(true)
    expect(parseCollapsed(serializeCollapsed(withNew)).has('k0')).toBe(false)
  })

  it('toggles without changing the input; a re-collapsed key becomes the newest', () => {
    const open = new Set<string>()
    const closed = toggleCollapsed(open, 'c:home')
    expect([...closed]).toEqual(['c:home'])
    expect(open.size).toBe(0)
    expect(toggleCollapsed(closed, 'c:home').size).toBe(0)
    expect([...toggleCollapsed(toggleCollapsed(new Set(['a', 'b']), 'a'), 'a')]).toEqual(['b', 'a'])
  })

  it('prefixes keys with the household id and reads back only that household', () => {
    const stored = new Set([
      collapsedStorageKey('h1', 'c:school'),
      collapsedStorageKey('h2', 'c:school'),
      collapsedStorageKey('h1', UNCATEGORISED_KEY),
    ])
    expect([...collapsedForHousehold(stored, 'h1')]).toEqual(['c:school', UNCATEGORISED_KEY])
    expect([...collapsedForHousehold(stored, 'h2')]).toEqual(['c:school'])
    expect(collapsedForHousehold(stored, 'h3').size).toBe(0)
  })

  it('prunes keys of categories that no longer exist, only for the household asked', () => {
    const stored = [
      collapsedStorageKey('h1', 'c:school'),
      collapsedStorageKey('h1', 'c:gone'),
      collapsedStorageKey('h2', 'c:gone'),
    ]
    const live = new Set(['c:school'])
    expect(stored.filter((k) => keepCollapsedKey(k, 'h1', live))).toEqual([
      collapsedStorageKey('h1', 'c:school'),
      collapsedStorageKey('h2', 'c:gone'),
    ])
  })
})

describe('buildTaskListRows', () => {
  const tasks = [
    task({ category: 'Chores' }),
    task({ category: 'Chores' }),
    task({ category: 'Chores' }),
    task({ category: null }),
  ]
  const groups = groupTasksByCategory(tasks, null)

  it('puts a header before each group and chunks tasks into rows of cols', () => {
    const rows = buildTaskListRows(groups, new Set(), 2)
    expect(rows.map((r) => (r.type === 'header' ? `H:${r.group.label}` : `R:${r.tasks.length}`))).toEqual([
      'H:Chores',
      'R:2',
      'R:1',
      'H:Uncategorised',
      'R:1',
    ])
  })

  it('keeps the header and drops the rows of a collapsed group', () => {
    const rows = buildTaskListRows(groups, new Set([groups[0].key]), 2)
    expect(rows.map((r) => r.type)).toEqual(['header', 'header', 'row'])
    expect(rows[0]).toMatchObject({ type: 'header', collapsed: true })
    expect(rows[1]).toMatchObject({ type: 'header', collapsed: false })
  })

  it('gives unique keys and treats a bad column count as one', () => {
    const rows = buildTaskListRows(groups, new Set(), 0)
    expect(rows.filter((r) => r.type === 'row')).toHaveLength(4)
    expect(new Set(rows.map((r) => r.key)).size).toBe(rows.length)
  })

  it('renders nothing for no groups', () => {
    expect(buildTaskListRows([], new Set(), 3)).toEqual([])
  })
})

describe('categoryFilterOptions', () => {
  it('builds the filter chips from the groups: trimmed, case-insensitive, defaults first', () => {
    const tasks = [
      task({ category: 'zoo' }),
      task({ category: 'Chores' }),
      task({ category: 'chores ' }),
      task({ category: ' Zoo' }),
      task({ category: null }),
      task({ category: '  ' }),
    ]
    expect(categoryFilterOptions(tasks)).toEqual(['Chores', 'zoo'])
  })

  it('a chip filters to exactly the group it names', () => {
    const tasks = [task({ category: 'Chores' }), task({ category: 'chores ' }), task({ category: 'Home' })]
    for (const chip of categoryFilterOptions(tasks)) {
      const shown = groupTasksByCategory(filterTasks(tasks, { filter: chip, memberId: null }, null), null)
      expect(shown).toHaveLength(1)
      expect(shown[0].label).toBe(chip)
      expect(shown[0].total).toBe(groupTasksByCategory(tasks, null).find((g) => g.label === chip)!.total)
    }
  })
})
