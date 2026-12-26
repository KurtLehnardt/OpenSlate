// @vitest-environment jsdom
/**
 * Star values on a shared family display (issue #366), rendered: a tap on the
 * wall credits stars with no PIN, so setting what a chore is worth is the
 * admin action there. Saving a task whose star value changed, or a new task
 * (worth at least one star), asks for the Security PIN when one is set: the
 * form sheet closes first (a PIN modal cannot open over it), the PIN is asked
 * once it is gone, and only then is the task saved; a cancelled PIN, or a save
 * that fails after it, says so and reopens the sheet with every edit. The star
 * value is compared with the stored row, not the form's copy. An edit that
 * keeps the star value, and every save on a personal device, are unchanged.
 * Real PIN gate; only the Keychain read and the PIN pad are stood in.
 */
import { act, createElement, useState, type ReactNode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mount } from '../testing/mount'

const state = vi.hoisted(() => ({
  mode: 'shared' as 'shared' | 'personal',
  pinSet: true,
  pinAnswer: true,
  log: [] as string[],
  saved: [] as { op: string; input: Record<string, unknown> }[],
  // What the database says the task is worth (null: the row is gone).
  storedStars: 2 as number | null,
  // The next save rejects with this message.
  failWith: null as string | null,
  // The OK button of the last alert.
  ok: null as (() => void) | null,
}))
const save = (op: string) => async (input: Record<string, unknown>) => {
  if (state.failWith) throw new Error(state.failWith)
  state.saved.push({ op, input })
}

vi.mock('react-native', async () => {
  const { reactNativeMock } = await import('../testing/rn-dom-mock')
  return {
    ...reactNativeMock,
    ActivityIndicator: () => null,
    Alert: {
      alert: (t: string, _message?: string, buttons?: { text: string; onPress?: () => void }[]) => {
        state.log.push(`alert:${t}`)
        state.ok = buttons?.find((b) => b.text === 'OK')?.onPress ?? null
      },
    },
  }
})
vi.mock('@expo/vector-icons', () => ({ Ionicons: () => null }))
vi.mock('expo-secure-store', () => ({ getItemAsync: async () => null, deleteItemAsync: async () => undefined }))
vi.mock('../../lib/pin', () => ({ hasPinOrUnknown: async () => state.pinSet }))
vi.mock('../../lib/db/client', () => ({
  getDb: async () => ({}),
  getRepos: async () => ({ tasks: { get: async (id: string) => (state.storedStars === null ? null : { id, star_value: state.storedStars }) } }),
}))
vi.mock('../../lib/device-mode-store', () => ({ storedDeviceMode: async () => state.mode }))
vi.mock('../../theme', () => ({ MIN_TAP_TARGET: 44, useAppTheme: () => ({ colors: new Proxy({}, { get: (_t, k) => String(k) }), accent: 'accent' }) }))
vi.mock('../../hooks/usePresented', () => ({ usePresented: (v: boolean) => v }))
vi.mock('../../hooks/useHouseholdToday', () => ({ useHouseholdToday: () => '2026-12-23' }))
vi.mock('../../contexts/HouseholdContext', () => ({ useHousehold: () => ({ members: [{ id: 'ann', name: 'Ann', color: '#222' }] }) }))
vi.mock('../../hooks/queries/useTasksQuery', () => ({ useTasksQuery: () => ({ data: [] }) }))
vi.mock('../../hooks/mutations/useTaskMutations', () => ({
  useCreateTask: () => ({ mutateAsync: save('create') }),
  useUpdateTask: () => ({ mutateAsync: save('update') }),
}))
vi.mock('../layout/ScreenContainer', async () => {
  const { createElement: h } = await import('react')
  return { ScreenContainer: ({ children }: { children?: ReactNode }) => h('div', null, children) }
})
// The category chips: the chosen one as text, and a button that types a new one into the '+' input without adding it.
vi.mock('../ui/ChipSelect', async () => {
  const { createElement: h } = await import('react')
  return {
    ChipSelect: (p: { groupLabel?: string; selected: readonly string[]; onDraftChange?: (t: string) => void }) =>
      p.onDraftChange
        ? h('div', { 'data-testid': 'category' }, p.selected.join(','), h('div', { role: 'button', 'aria-label': 'Type Pets', onClick: () => p.onDraftChange!('Pets') }))
        : null,
  }
})
vi.mock('./TaskScheduleFields', () => ({ TaskScheduleFields: () => null }))

const { adminUnlock, registerPinPrompter } = await import('../../lib/pin-guard')
const { TaskForm } = await import('./TaskForm')

const EDIT = {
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
}

const button = (host: HTMLElement, label: string) =>
  Array.from(host.querySelectorAll<HTMLElement>('[role="button"]')).find((b) => b.getAttribute('aria-label') === label)!
const wait = async (ms: number) => act(async () => new Promise((r) => setTimeout(r, ms)))

const sheet = (host: HTMLElement) => host.querySelector('[data-modal]')
const titleOf = (host: HTMLElement) => host.querySelector<HTMLInputElement>('input[aria-label="Task title"]')?.value

/** The screen that owns the form: it closes when the form says so, and `refetch` gives it a new object for the same task. */
const owner: { refetch: () => void } = { refetch: () => undefined }
function Owner({ onClose, editTask }: { onClose: () => void; editTask: typeof EDIT | null }) {
  const [visible, setVisible] = useState(true)
  const [task, setTask] = useState(editTask)
  owner.refetch = () => setTask((t) => (t ? { ...t, updated_at: '2026-12-23T09:00:00.000Z' } : t))
  return createElement(TaskForm, {
    visible,
    onClose: () => {
      onClose()
      setVisible(false)
    },
    editTask: task as never,
  })
}

async function openAndSave(opts: { editTask?: typeof EDIT | null; moreStars?: boolean; title?: string; typedCategory?: boolean }) {
  const onClose = vi.fn()
  const m = mount(createElement(Owner, { onClose, editTask: opts.editTask ?? null }))
  if (opts.title) {
    const input = m.host.querySelector<HTMLInputElement>('input[aria-label="Task title"]')!
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, opts.title)
      input.dispatchEvent(new Event('input', { bubbles: true }))
    })
  }
  if (opts.moreStars) await act(async () => button(m.host, 'Increase star value').click())
  if (opts.typedCategory) await act(async () => button(m.host, 'Type Pets').click())
  await act(async () => button(m.host, 'Save task').click())
  await wait(0)
  return { m, onClose }
}

let unregister: () => void = () => undefined
beforeEach(() => {
  Object.assign(state, { mode: 'shared', pinSet: true, pinAnswer: true, log: [], saved: [], storedStars: 2, failWith: null, ok: null })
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

describe('star values on a shared display', () => {
  it('changing the stars: the sheet closes, the PIN is asked once it is gone, then the task is saved', async () => {
    const { m, onClose } = await openAndSave({ editTask: EDIT, moreStars: true })
    expect(sheet(m.host)).toBeNull()
    expect(state.log).toEqual([])
    expect(state.saved).toEqual([])
    await wait(800)
    expect(state.log).toEqual(['pin:Change star value'])
    expect(state.saved).toEqual([{ op: 'update', input: expect.objectContaining({ id: 't1', star_value: 3 }) }])
    expect(onClose).toHaveBeenCalledTimes(1)
    expect(sheet(m.host)).toBeNull()
    m.unmount()
  })

  it('a cancelled PIN saves nothing, says so, and reopens the sheet with every edit', async () => {
    state.pinAnswer = false
    const { m, onClose } = await openAndSave({ editTask: EDIT, moreStars: true, title: 'Feed the cat', typedCategory: true })
    // The task is refetched while the PIN is up (a sync): the edits stay.
    await act(async () => owner.refetch())
    await wait(800)
    expect(state.log).toEqual(['pin:Change star value', 'alert:Not saved'])
    expect(state.saved).toEqual([])
    expect(onClose).not.toHaveBeenCalled()
    // The sheet waits for OK, so it never meets the alert.
    expect(sheet(m.host)).toBeNull()
    await act(async () => state.ok!())
    expect(sheet(m.host)).not.toBeNull()
    expect(titleOf(m.host)).toBe('Feed the cat')
    // A category typed but not added yet is kept as the chosen one.
    expect(m.host.querySelector('[data-testid="category"]')!.textContent).toBe('Pets')

    // Saving again with the right PIN saves exactly those edits.
    state.pinAnswer = true
    await act(async () => button(m.host, 'Save task').click())
    await wait(800)
    expect(state.saved).toEqual([
      { op: 'update', input: expect.objectContaining({ id: 't1', title: 'Feed the cat', category: 'Pets', star_value: 3 }) },
    ])
    expect(onClose).toHaveBeenCalledTimes(1)
    m.unmount()
  })

  it('a cancelled PIN on a new task keeps what was typed too', async () => {
    state.pinAnswer = false
    const { m } = await openAndSave({ title: 'Bins', moreStars: true })
    await wait(800)
    expect(state.log).toEqual(['pin:New task with stars', 'alert:Not saved'])
    await act(async () => state.ok!())
    expect(titleOf(m.host)).toBe('Bins')
    state.pinAnswer = true
    await act(async () => button(m.host, 'Save task').click())
    await wait(800)
    expect(state.saved).toEqual([{ op: 'create', input: expect.objectContaining({ title: 'Bins', star_value: 2 }) }])
    m.unmount()
  })

  it('a save that fails after the PIN says so and reopens the sheet with the edits', async () => {
    state.failWith = 'Task not found'
    const { m, onClose } = await openAndSave({ editTask: EDIT, moreStars: true, title: 'Feed the cat' })
    await wait(800)
    expect(state.log).toEqual(['pin:Change star value', 'alert:Could not update task'])
    expect(onClose).not.toHaveBeenCalled()
    await act(async () => state.ok!())
    expect(titleOf(m.host)).toBe('Feed the cat')
    // The unlock window is open now: saved from the sheet at once.
    state.failWith = null
    await act(async () => button(m.host, 'Save task').click())
    await wait(0)
    expect(state.saved).toEqual([{ op: 'update', input: expect.objectContaining({ title: 'Feed the cat', star_value: 3 }) }])
    expect(onClose).toHaveBeenCalledTimes(1)
    m.unmount()
  })

  it('the star value is compared with the stored row: changed elsewhere meanwhile, saving the old value needs the PIN', async () => {
    state.storedStars = 5
    const { m } = await openAndSave({ editTask: EDIT, title: 'Feed the cat' })
    expect(state.saved).toEqual([])
    await wait(800)
    expect(state.log).toEqual(['pin:Change star value'])
    expect(state.saved).toEqual([{ op: 'update', input: expect.objectContaining({ star_value: 2 }) }])
    m.unmount()
  })

  it('a value that matches the stored row asks nothing, whatever the form opened with', async () => {
    state.storedStars = 3
    const { m } = await openAndSave({ editTask: EDIT, moreStars: true })
    expect(state.log).toEqual([])
    expect(state.saved).toEqual([{ op: 'update', input: expect.objectContaining({ star_value: 3 }) }])
    m.unmount()
  })

  it('a new task (worth a star) needs the PIN too', async () => {
    const { m } = await openAndSave({ title: 'Bins' })
    await wait(800)
    expect(state.log).toEqual(['pin:New task with stars'])
    expect(state.saved).toEqual([{ op: 'create', input: expect.objectContaining({ title: 'Bins', star_value: 1 }) }])
    m.unmount()
  })

  it('an edit that keeps the star value is an everyday edit: saved at once, nothing asked', async () => {
    const { m, onClose } = await openAndSave({ editTask: EDIT, title: 'Feed the cat' })
    expect(state.log).toEqual([])
    expect(state.saved).toEqual([{ op: 'update', input: expect.objectContaining({ title: 'Feed the cat', star_value: 2 }) }])
    expect(onClose).toHaveBeenCalled()
    m.unmount()
  })

  it('within the unlock window, or with no PIN set: saved at once', async () => {
    adminUnlock.grant()
    const first = await openAndSave({ editTask: EDIT, moreStars: true })
    expect(state.saved).toHaveLength(1)
    first.m.unmount()
    adminUnlock.close()
    state.pinSet = false
    const second = await openAndSave({ title: 'Bins' })
    expect(state.saved).toHaveLength(2)
    expect(state.log).toEqual([])
    second.m.unmount()
  })
})

describe('star values on a personal device (unchanged)', () => {
  it('saved at once with no PIN', async () => {
    state.mode = 'personal'
    const { m } = await openAndSave({ editTask: EDIT, moreStars: true })
    expect(state.log).toEqual([])
    expect(state.saved).toEqual([{ op: 'update', input: expect.objectContaining({ star_value: 3 }) }])
    m.unmount()
  })
})
