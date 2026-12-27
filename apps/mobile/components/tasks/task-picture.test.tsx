// @vitest-environment jsdom
/**
 * The picture of a task on the screens (#247), rendered: large on the card and
 * the wall and silent for VoiceOver; a task without one has exactly the tree
 * it had before; and the form saves, keeps and clears it.
 */
import { act, createElement, type ReactNode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mount } from '../testing/mount'

const state = vi.hoisted(() => ({ saved: [] as { op: string; input: Record<string, unknown> }[], items: [] as { task: unknown; done: boolean; skipped: boolean }[] }))

vi.mock('react-native', async () => {
  const { reactNativeMock } = await import('../testing/rn-dom-mock')
  return { ...reactNativeMock, ActivityIndicator: () => null, useWindowDimensions: () => ({ width: 1024, height: 768, fontScale: 1 }) }
})
vi.mock('react-native-gesture-handler', async () => {
  const { createElement: h } = await import('react')
  return { Swipeable: ({ children }: { children?: ReactNode }) => h('div', null, children) }
})
vi.mock('@expo/vector-icons', () => ({ Ionicons: () => null }))
vi.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }) }))
vi.mock('expo-haptics', () => ({ notificationAsync: async () => undefined, NotificationFeedbackType: { Success: 'success' } }))
vi.mock('../../theme', () => ({ MIN_TAP_TARGET: 44, useAppTheme: () => ({ colors: new Proxy({}, { get: (_t, k) => String(k) }), accent: 'accent' }) }))
vi.mock('../household/MemberAvatarStack', () => ({ MemberAvatarStack: () => null }))
vi.mock('./MemberProgress', () => ({ ProgressBar: () => null }))
vi.mock('./TaskScheduleFields', () => ({ TaskScheduleFields: () => null }))
vi.mock('../ui/ChipSelect', () => ({ ChipSelect: () => null }))
vi.mock('../layout/ScreenContainer', async () => {
  const { createElement: h } = await import('react')
  return { ScreenContainer: ({ children }: { children?: ReactNode }) => h('div', null, children) }
})
vi.mock('../../contexts/HouseholdContext', () => ({
  useHousehold: () => ({ members: [{ id: 'ann', name: 'Ann', color: '#222' }], currentMember: { id: 'ann', name: 'Ann' }, currentMemberStored: true, timezone: 'UTC' }),
}))
vi.mock('../../hooks/usePresented', () => ({ usePresented: (v: boolean) => v }))
vi.mock('../../hooks/useLayoutWidth', () => ({ useLayoutWidth: () => [1024, () => undefined] }))
vi.mock('../../hooks/useHouseholdToday', () => ({ useHouseholdToday: () => '2026-12-26' }))
vi.mock('../../hooks/useReduceMotion', () => ({ useReduceMotion: () => true }))
vi.mock('../../hooks/useTimeFormat', () => ({ useTimeFormat: () => ({ formatHHmm: (v: string) => v }) }))
vi.mock('../../hooks/useDeviceMode', () => ({ useDeviceMode: () => ({ mode: 'personal', shared: false }) }))
vi.mock('../../hooks/queries/useTasksQuery', () => ({ useTasksQuery: () => ({ data: [] }) }))
vi.mock('../../lib/db/client', () => ({ getDb: async () => ({}), getRepos: async () => ({ tasks: { get: async () => null } }) }))
vi.mock('../../lib/device-mode-store', () => ({ storedDeviceMode: async () => 'personal' }))
vi.mock('../../lib/delete-guard', () => ({ confirmDelete: async () => undefined }))
vi.mock('../../lib/pin-guard', () => ({ hasAdminAccessNow: async () => true, requireAdminAccess: async () => true }))
vi.mock('../../hooks/mutations/useTaskMutations', () => {
  const idle = { isPending: false, mutate: () => undefined }
  const save = (op: string) => async (input: Record<string, unknown>) => void state.saved.push({ op, input })
  return {
    useCompleteTask: () => idle,
    useDeleteTask: () => idle,
    useSkipTask: () => idle,
    useUndoSkip: () => idle,
    useCompleteTaskFor: () => ({ mutateAsync: async () => null }),
    useCreateTask: () => ({ mutateAsync: save('create') }),
    useUpdateTask: () => ({ mutateAsync: save('update') }),
  }
})
vi.mock('../../lib/task-wall', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../lib/task-wall')>()),
  buildWallColumns: () => [{ id: 'ann', memberId: 'ann', name: 'Ann', color: null, done: 0, total: 1, percent: 0, a11yLabel: 'Ann', items: state.items }],
}))

const { TaskCard } = await import('./TaskCard')
const { TasksWallView } = await import('./TasksWallView')
const { TaskForm } = await import('./TaskForm')

const TASK = {
  id: 't1',
  household_id: 'h1',
  title: 'Brush teeth',
  description: null,
  category: null,
  assigned_member_id: 'ann',
  memberIds: ['ann'],
  star_value: 2,
  recurrence: null,
  created_at: '2026-12-01T00:00:00.000Z',
  updated_at: '2026-12-01T00:00:00.000Z',
  completions: [],
  isCompletedToday: false,
  completedTodayBy: [],
  skippedTodayBy: [],
}

const card = (icon?: string | null) => mount(createElement(TaskCard, { task: { ...TASK, icon } as never }))
const wall = (icon?: string | null, done = false) => {
  state.items = [{ task: { ...TASK, icon }, done, skipped: false }]
  return mount(
    createElement(TasksWallView, {
      tasks: [],
      clock: { block: 'morning', today: '2026-12-26', now: new Date('2026-12-26T08:00:00Z') },
      onExit: () => undefined,
      onMarkDoneFor: () => undefined,
      scope: 'all',
      block: 'morning',
      onScopeChange: () => undefined,
    } as never)
  )
}
const picture = (host: HTMLElement) => host.querySelector<HTMLElement>('[data-testid="task-picture"]')
const style = (el: HTMLElement) => JSON.parse(el.getAttribute('data-style') ?? '{}') as Record<string, unknown>
const labelOf = (host: HTMLElement) =>
  Array.from(host.querySelectorAll('[role="button"]')).map((b) => b.getAttribute('aria-label') ?? '').find((l) => l.startsWith('Brush teeth'))

beforeEach(() => {
  state.saved = []
})
afterEach(() => {
  document.body.innerHTML = ''
})

describe.each([
  ['the card', card, 40],
  ['the wall', wall, 64],
] as const)('%s', (_name, render, atLeast) => {
  it('shows the picture large, and VoiceOver hears the same label as without it', () => {
    const m = render('🪥')
    const p = picture(m.host)!
    expect(p.textContent).toBe('🪥')
    expect(style(p).fontSize).toBeGreaterThanOrEqual(atLeast)
    expect(p.getAttribute('data-important')).toBe('no-hide-descendants')
    expect(p.getAttribute('data-accessible')).toBe('false')
    const label = labelOf(m.host)
    expect(label).toBeDefined()
    expect(label).not.toContain('🪥')
    expect(label).toBe(labelOf(render(null).host))
  })

  it('bounds the width, so an emoji that iOS draws as several people stays in its place', () => {
    const p = style(picture(render('👨🏽‍👩🏽‍👧🏽‍👦🏽').host)!)
    expect(p.maxWidth).toBeLessThanOrEqual((p.fontSize as number) * 2)
  })

  it('a task without a picture, and one this app cannot draw, look exactly the same as a task of before', () => {
    const before = render(undefined).host.innerHTML
    expect(before).toContain('Brush teeth')
    expect(before).not.toContain('task-picture')
    for (const icon of [null, '', 'abc', '🪥🪥']) expect(render(icon).host.innerHTML, String(icon)).toBe(before)
  })
})

describe('the wall', () => {
  it('puts the title and the stars below the picture, and only then', () => {
    const row = (host: HTMLElement) => style(Array.from(host.querySelectorAll<HTMLElement>('[role="button"]')).find((b) => b.getAttribute('aria-label')?.startsWith('Brush'))!)
    expect(row(wall('🪥').host).flexDirection).toBe('column')
    expect(row(wall(null).host).flexDirection).toBe('row')
    expect(row(wall('🪥', true).host).opacity).toBe(0.6)
  })
})

describe('the form', () => {
  const press = async (host: HTMLElement, label: string) => {
    const el = Array.from(host.querySelectorAll<HTMLElement>('[aria-label]')).find((e) => e.getAttribute('aria-label') === label)
    if (!el) throw new Error(`nothing labelled ${label}`)
    await act(async () => el.click())
    await act(async () => new Promise((r) => setTimeout(r, 0)))
  }
  const open = (editTask: object | null) => mount(createElement(TaskForm, { visible: true, onClose: () => undefined, editTask: editTask as never })).host

  it('saves a new task with the picture that was chosen', async () => {
    const host = open(null)
    const input = host.querySelector<HTMLInputElement>('input[aria-label="Task title"]')!
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, 'Brush teeth')
      input.dispatchEvent(new Event('input', { bubbles: true }))
    })
    await press(host, 'Use suggested picture: Toothbrush')
    await press(host, 'Save task')
    expect(state.saved).toEqual([{ op: 'create', input: expect.objectContaining({ title: 'Brush teeth', icon: '🪥' }) }])
  })

  it('a suggestion that nobody tapped is not saved', async () => {
    const host = open(TASK)
    await press(host, 'Save task')
    expect(state.saved[0].input).toHaveProperty('icon', undefined)
  })

  it('an edit keeps the picture, one this app cannot draw too; Remove clears it', async () => {
    for (const icon of ['🪥', 'from-a-later-build']) {
      state.saved = []
      await press(open({ ...TASK, icon }), 'Save task')
      expect(state.saved).toEqual([{ op: 'update', input: expect.objectContaining({ id: 't1', icon }) }])
    }
    state.saved = []
    const host = open({ ...TASK, icon: '🪥' })
    await press(host, 'Remove picture')
    await press(host, 'Save task')
    // Present but undefined: buildTaskPatch clears the column.
    expect(Object.keys(state.saved[0].input)).toContain('icon')
    expect(state.saved[0].input.icon).toBeUndefined()
  })
})
