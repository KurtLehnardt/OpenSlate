// @vitest-environment jsdom
/**
 * The Tasks wall on a shared family display (issue #366), rendered: a tap on a
 * chore in a member's column completes it for that member at once, with no
 * sheet and no PIN, and hands the completion to the screen's Undo toast; the
 * Anyone column asks who did it (no PIN); VoiceOver hears whose chore it is.
 * On a personal device a tap in another member's column still opens "Mark
 * done for…", where the PIN rules apply. The columns themselves are covered by
 * lib/task-wall.test.ts; here they are fixed.
 */
import { act, createElement } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mount } from '../testing/mount'

const state = vi.hoisted(() => ({
  mode: 'shared' as 'shared' | 'personal',
  completes: [] as { task: { id: string }; memberId: string }[],
  result: { id: 'c1', member_id: 'ann', completed_at: '2026-12-23T08:00:00.000Z', status: 'done' } as unknown,
  alerts: [] as string[],
}))

vi.mock('react-native', async () => {
  const { reactNativeMock } = await import('../testing/rn-dom-mock')
  return { ...reactNativeMock, Alert: { alert: (t: string) => void state.alerts.push(t) }, useWindowDimensions: () => ({ width: 1024, height: 768, fontScale: 1 }) }
})
vi.mock('@expo/vector-icons', () => ({ Ionicons: () => null }))
vi.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }) }))
vi.mock('expo-haptics', () => ({ notificationAsync: async () => undefined, NotificationFeedbackType: { Success: 'success' } }))
vi.mock('../../theme', () => ({ useAppTheme: () => ({ colors: new Proxy({}, { get: (_t, k) => String(k) }), accent: 'accent' }) }))
vi.mock('../../contexts/HouseholdContext', () => ({
  useHousehold: () => ({
    members: [
      { id: 'mom', name: 'Mom', color: '#111' },
      { id: 'ann', name: 'Ann', color: '#222' },
    ],
    // The wall profile is a parent, as on the review's iPad.
    currentMember: { id: 'mom', name: 'Mom' },
    currentMemberStored: true,
    timezone: 'UTC',
  }),
}))
vi.mock('../../hooks/useLayoutWidth', () => ({ useLayoutWidth: () => [1024, () => undefined] }))
vi.mock('../../hooks/useHouseholdToday', () => ({ useHouseholdToday: () => '2026-12-23' }))
vi.mock('../../hooks/useReduceMotion', () => ({ useReduceMotion: () => true }))
vi.mock('../../hooks/useTimeFormat', () => ({ useTimeFormat: () => ({ formatHHmm: (v: string) => v }) }))
vi.mock('../../hooks/useDeviceMode', () => ({ useDeviceMode: () => ({ mode: state.mode, shared: state.mode === 'shared' }) }))
vi.mock('../../hooks/mutations/useTaskMutations', () => ({
  useCompleteTaskFor: () => ({
    mutateAsync: async (input: { task: { id: string }; memberId: string }) => {
      state.completes.push(input)
      return state.result
    },
  }),
}))
vi.mock('./MemberProgress', () => ({ ProgressBar: () => null }))

const FEED = { id: 'feed', title: 'Feed the dog', star_value: 2, assigned_member_id: 'ann', memberIds: ['ann'] }
const BINS = { id: 'bins', title: 'Bins', star_value: 1, assigned_member_id: null, memberIds: [] }
const DONE = { id: 'beds', title: 'Make bed', star_value: 1, assigned_member_id: 'ann', memberIds: ['ann'] }
vi.mock('../../lib/task-wall', async (importOriginal) => {
  const real = await importOriginal<typeof import('../../lib/task-wall')>()
  const column = (id: string, memberId: string | null, name: string, items: { task: unknown; done: boolean }[]) => ({
    id,
    memberId,
    name,
    color: null,
    done: 0,
    total: items.length,
    percent: 0,
    a11yLabel: `${name}: 0 of ${items.length} chores done`,
    items: items.map((i) => ({ ...i, skipped: false })),
  })
  return {
    ...real,
    buildWallColumns: () => [
      column('mom', 'mom', 'Mom', []),
      column('ann', 'ann', 'Ann', [
        { task: FEED, done: false },
        { task: DONE, done: true },
      ]),
      column('anyone', null, 'Anyone', [{ task: BINS, done: false }]),
    ],
  }
})

const { TasksWallView } = await import('./TasksWallView')

const settle = async () => {
  for (let i = 0; i < 3; i++) await act(async () => new Promise((r) => setTimeout(r, 0)))
}

function render() {
  const onMarkDoneFor = vi.fn()
  const onCompleted = vi.fn()
  const m = mount(
    createElement(TasksWallView, {
      tasks: [],
      clock: { block: 'morning', today: '2026-12-23', now: new Date('2026-12-23T08:00:00Z') },
      onExit: () => undefined,
      onMarkDoneFor,
      scope: 'all',
      block: 'morning',
      onScopeChange: () => undefined,
      onCompleted,
    } as never)
  )
  const chore = (label: RegExp) => {
    const el = Array.from(m.host.querySelectorAll<HTMLElement>('[role="button"]')).find((b) => label.test(b.getAttribute('aria-label') ?? ''))
    if (!el) throw new Error(`no chore ${label}`)
    return el
  }
  return { m, chore, onMarkDoneFor, onCompleted }
}

beforeEach(() => {
  state.mode = 'shared'
  state.completes = []
  state.alerts = []
})
afterEach(() => {
  document.body.innerHTML = ''
})

describe('the wall on a shared display', () => {
  it("a tap on a child's chore completes it for that child, with no sheet and no PIN, and hands it to Undo", async () => {
    const { m, chore, onMarkDoneFor, onCompleted } = render()
    await act(async () => chore(/^Feed the dog/).click())
    await settle()
    expect(state.completes).toEqual([{ task: FEED, memberId: 'ann' }])
    expect(onMarkDoneFor).not.toHaveBeenCalled()
    expect(onCompleted).toHaveBeenCalledWith({ id: 'feed', title: 'Feed the dog' }, 'Ann', state.result)
    expect(state.alerts).toEqual([])
    m.unmount()
  })

  it("VoiceOver hears whose chore it is and what a double tap does", () => {
    const { m, chore } = render()
    const feed = chore(/^Feed the dog/)
    expect(feed.getAttribute('aria-label')).toBe("Feed the dog, Ann's chore, 2 stars, not done")
    expect(feed.getAttribute('data-hint')).toBe('Double tap to mark done for Ann')
    const bins = chore(/^Bins/)
    expect(bins.getAttribute('aria-label')).toBe("Bins, anyone's chore, 1 star, not done")
    expect(bins.getAttribute('data-hint')).toBe('Double tap to choose who did it')
    m.unmount()
  })

  it('an Anyone chore asks who did it; a chore already done does nothing', async () => {
    const { m, chore, onMarkDoneFor, onCompleted } = render()
    await act(async () => chore(/^Bins/).click())
    expect(onMarkDoneFor).toHaveBeenCalledWith(BINS, null)
    await act(async () => chore(/^Make bed/).click())
    await settle()
    expect(state.completes).toEqual([])
    expect(onCompleted).not.toHaveBeenCalled()
    m.unmount()
  })

  it('nothing to undo when the chore was already done elsewhere (the completion resolves null)', async () => {
    state.result = null
    const { m, chore, onCompleted } = render()
    await act(async () => chore(/^Feed the dog/).click())
    await settle()
    expect(state.completes).toHaveLength(1)
    expect(onCompleted).not.toHaveBeenCalled()
    state.result = { id: 'c1', member_id: 'ann', completed_at: '2026-12-23T08:00:00.000Z', status: 'done' }
    m.unmount()
  })
})

describe('the wall on a personal device (unchanged)', () => {
  it("a tap in another member's column opens Mark done for…, where the PIN rules apply", async () => {
    state.mode = 'personal'
    const { m, chore, onMarkDoneFor, onCompleted } = render()
    expect(chore(/^Feed the dog/).getAttribute('data-hint')).toMatch(/choose who did it\. A security PIN may be needed/)
    await act(async () => chore(/^Feed the dog/).click())
    await settle()
    expect(onMarkDoneFor).toHaveBeenCalledWith(FEED, 'ann')
    expect(state.completes).toEqual([])
    expect(onCompleted).not.toHaveBeenCalled()
    m.unmount()
  })
})
