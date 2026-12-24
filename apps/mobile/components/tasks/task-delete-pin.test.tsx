// @vitest-environment jsdom
/**
 * Deleting a task from its card (issue #366), rendered through the real PIN
 * gate (lib/pin-guard with only the Keychain read and the PIN pad stood in):
 * with a PIN set, Delete asks for it BEFORE the "Are you sure?" question, and
 * a cancelled PIN deletes nothing; with no PIN set, Delete goes straight to
 * the question as before. Also: on a shared display, Mark Done on the card
 * asks who did it (the sheet), never crediting the wall profile.
 */
import { act, createElement, type ReactNode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mount } from '../testing/mount'

type Button = { text: string; style?: string; onPress?: () => void }
const state = vi.hoisted(() => ({
  pinSet: true,
  pinAnswer: true,
  log: [] as string[],
  alerts: [] as { title: string; buttons: Button[] }[],
  sheets: [] as { options: string[]; cb: (i: number) => void }[],
  deleted: [] as string[],
  completed: [] as unknown[],
  mode: 'personal' as 'shared' | 'personal',
}))

vi.mock('react-native', async () => {
  const { reactNativeMock } = await import('../testing/rn-dom-mock')
  return {
    ...reactNativeMock,
    Alert: {
      alert: (title: string, _m: string | undefined, buttons: Button[] = []) => {
        state.log.push(`alert:${title}`)
        state.alerts.push({ title, buttons })
      },
    },
    // The star pop: a sequence that finishes at once.
    Animated: { ...reactNativeMock.Animated, sequence: () => ({ start: () => undefined }) },
    ActionSheetIOS: { showActionSheetWithOptions: (o: { options: string[] }, cb: (i: number) => void) => void state.sheets.push({ options: o.options, cb }) },
    Platform: { ...reactNativeMock.Platform, OS: 'ios', isPad: true },
    findNodeHandle: () => 1,
  }
})
vi.mock('react-native-gesture-handler', async () => {
  const { createElement: h } = await import('react')
  return { Swipeable: ({ children }: { children?: ReactNode }) => h('div', null, children) }
})
vi.mock('@expo/vector-icons', () => ({ Ionicons: () => null }))
vi.mock('expo-haptics', () => ({ notificationAsync: async () => undefined, NotificationFeedbackType: { Success: 'success' } }))
vi.mock('expo-secure-store', () => ({ getItemAsync: async () => null, deleteItemAsync: async () => undefined }))
vi.mock('../../lib/pin', () => ({ hasPinOrUnknown: async () => state.pinSet }))
vi.mock('../../theme', () => ({ useAppTheme: () => ({ colors: new Proxy({}, { get: (_t, k) => String(k) }), accent: 'accent' }) }))
vi.mock('../household/MemberAvatarStack', () => ({ MemberAvatarStack: () => null }))
vi.mock('../../contexts/HouseholdContext', () => ({
  useHousehold: () => ({
    members: [
      { id: 'mom', name: 'Mom', color: '#111' },
      { id: 'ann', name: 'Ann', color: '#222' },
    ],
    currentMember: { id: 'mom', name: 'Mom' },
    timezone: 'UTC',
  }),
}))
vi.mock('../../hooks/useTimeFormat', () => ({ useTimeFormat: () => ({ formatHHmm: (v: string) => v }) }))
vi.mock('../../hooks/useDeviceMode', () => ({ useDeviceMode: () => ({ mode: state.mode, shared: state.mode === 'shared' }) }))
vi.mock('../../hooks/mutations/useTaskMutations', () => {
  const idle = { isPending: false, mutate: () => undefined }
  return {
    useCompleteTask: () => ({ isPending: false, mutate: (t: unknown) => void state.completed.push(t) }),
    useDeleteTask: () => ({ isPending: false, mutate: (id: string) => void state.deleted.push(id) }),
    useSkipTask: () => idle,
    useUndoSkip: () => idle,
  }
})

const { adminUnlock, registerPinPrompter } = await import('../../lib/pin-guard')
const { TaskCard } = await import('./TaskCard')

const TASK = {
  id: 't1',
  household_id: 'h1',
  title: 'Feed the dog',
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

const settle = async () => {
  for (let i = 0; i < 4; i++) await act(async () => new Promise((r) => setTimeout(r, 0)))
}

async function openMenu(onMarkDoneFor = vi.fn(), task: object = TASK) {
  const m = mount(createElement(TaskCard, { task: task as never, onEdit: () => undefined, onMarkDoneFor }))
  const card = Array.from(m.host.querySelectorAll<HTMLElement>('[role="button"]')).find((b) => (b.getAttribute('aria-label') ?? '').startsWith('Feed the dog'))!
  await act(async () => card.click())
  const sheet = state.sheets.at(-1)!
  const choose = async (option: string) => {
    await act(async () => sheet.cb(sheet.options.indexOf(option)))
    await settle()
  }
  return { m, sheet, choose, onMarkDoneFor }
}

let unregister: () => void = () => undefined
beforeEach(() => {
  Object.assign(state, { pinSet: true, pinAnswer: true, log: [], alerts: [], sheets: [], deleted: [], completed: [], mode: 'personal' })
  adminUnlock.close()
  unregister = registerPinPrompter(async (title) => {
    state.log.push(`pin:${title}`)
    return state.pinAnswer
  })
})
afterEach(() => {
  unregister()
  document.body.innerHTML = ''
})

describe('deleting a task from its card', () => {
  it('PIN set: asks for the PIN first, then the question, then deletes', async () => {
    const { m, choose } = await openMenu()
    await choose('Delete')
    expect(state.log).toEqual(['pin:Delete task', 'alert:Delete Task'])
    await act(async () => state.alerts[0].buttons.find((b) => b.text === 'Delete')!.onPress!())
    expect(state.deleted).toEqual(['t1'])
    m.unmount()
  })

  it('PIN set and cancelled: no question, nothing deleted', async () => {
    state.pinAnswer = false
    const { m, choose } = await openMenu()
    await choose('Delete')
    expect(state.log).toEqual(['pin:Delete task'])
    expect(state.deleted).toEqual([])
    m.unmount()
  })

  it('no PIN set: straight to the question, as before', async () => {
    state.pinSet = false
    const { m, choose } = await openMenu()
    await choose('Delete')
    expect(state.log).toEqual(['alert:Delete Task'])
    await act(async () => state.alerts[0].buttons.find((b) => b.text === 'Delete')!.onPress!())
    expect(state.deleted).toEqual(['t1'])
    m.unmount()
  })

  it('Edit (an everyday change) asks for nothing', async () => {
    const onEdit = vi.fn()
    const m = mount(createElement(TaskCard, { task: TASK as never, onEdit, onMarkDoneFor: vi.fn() }))
    const card = Array.from(m.host.querySelectorAll<HTMLElement>('[role="button"]')).find((b) => (b.getAttribute('aria-label') ?? '').startsWith('Feed the dog'))!
    await act(async () => card.click())
    const sheet = state.sheets.at(-1)!
    await act(async () => sheet.cb(sheet.options.indexOf('Edit')))
    expect(onEdit).toHaveBeenCalled()
    expect(state.log).toEqual([])
    m.unmount()
  })
})

describe('Mark Done on a card on a shared display', () => {
  const UNASSIGNED = { ...TASK, id: 't2', assigned_member_id: null, memberIds: [] }

  it('an unassigned chore asks who did it instead of crediting the wall profile', async () => {
    state.mode = 'shared'
    const { m, choose, onMarkDoneFor } = await openMenu(vi.fn(), UNASSIGNED)
    await choose('Mark Done')
    expect(onMarkDoneFor).toHaveBeenCalledWith(expect.objectContaining({ id: 't2' }), null)
    expect(state.completed).toEqual([])
    expect(state.log).toEqual([])
    m.unmount()
  })

  it("a child's chore asks who did it with the child preselected", async () => {
    state.mode = 'shared'
    const { m, choose, onMarkDoneFor } = await openMenu()
    await choose('Mark Done')
    expect(onMarkDoneFor).toHaveBeenCalledWith(expect.objectContaining({ id: 't1' }), 'ann')
    m.unmount()
  })

  it('a personal device still completes an unassigned chore for its profile, as before', async () => {
    const { m, choose, onMarkDoneFor } = await openMenu(vi.fn(), UNASSIGNED)
    await choose('Mark Done')
    expect(onMarkDoneFor).not.toHaveBeenCalled()
    expect(state.completed).toEqual([expect.objectContaining({ id: 't2' })])
    m.unmount()
  })
})
