// @vitest-environment jsdom
/**
 * Star values on a shared family display (issue #366), rendered: a tap on the
 * wall credits stars with no PIN, so setting what a chore is worth is the
 * admin action there. Saving a task whose star value changed, or a new task
 * (worth at least one star), asks for the Security PIN when one is set: the
 * form sheet closes first (a PIN modal cannot open over it), the PIN is asked
 * once it is gone, and only then is the task saved; a cancelled PIN saves
 * nothing and says so. An edit that keeps the star value, and every save on a
 * personal device, are unchanged. Real PIN gate; only the Keychain read and
 * the PIN pad are stood in.
 */
import { act, createElement, type ReactNode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mount } from '../testing/mount'

const state = vi.hoisted(() => ({
  mode: 'shared' as 'shared' | 'personal',
  pinSet: true,
  pinAnswer: true,
  log: [] as string[],
  saved: [] as { op: string; input: Record<string, unknown> }[],
}))

vi.mock('react-native', async () => {
  const { reactNativeMock } = await import('../testing/rn-dom-mock')
  return { ...reactNativeMock, ActivityIndicator: () => null, Alert: { alert: (t: string) => void state.log.push(`alert:${t}`) } }
})
vi.mock('@expo/vector-icons', () => ({ Ionicons: () => null }))
vi.mock('expo-secure-store', () => ({ getItemAsync: async () => null, deleteItemAsync: async () => undefined }))
vi.mock('../../lib/pin', () => ({ hasPinOrUnknown: async () => state.pinSet }))
vi.mock('../../lib/db/client', () => ({ getDb: async () => ({}) }))
vi.mock('../../lib/device-mode-store', () => ({ storedDeviceMode: async () => state.mode }))
vi.mock('../../theme', () => ({ useAppTheme: () => ({ colors: new Proxy({}, { get: (_t, k) => String(k) }), accent: 'accent' }) }))
vi.mock('../../hooks/usePresented', () => ({ usePresented: (v: boolean) => v }))
vi.mock('../../hooks/useHouseholdToday', () => ({ useHouseholdToday: () => '2026-12-23' }))
vi.mock('../../contexts/HouseholdContext', () => ({ useHousehold: () => ({ members: [{ id: 'ann', name: 'Ann', color: '#222' }] }) }))
vi.mock('../../hooks/queries/useTasksQuery', () => ({ useTasksQuery: () => ({ data: [] }) }))
vi.mock('../../hooks/mutations/useTaskMutations', () => ({
  useCreateTask: () => ({ mutateAsync: async (input: Record<string, unknown>) => void state.saved.push({ op: 'create', input }) }),
  useUpdateTask: () => ({ mutateAsync: async (input: Record<string, unknown>) => void state.saved.push({ op: 'update', input }) }),
}))
vi.mock('../layout/ScreenContainer', async () => {
  const { createElement: h } = await import('react')
  return { ScreenContainer: ({ children }: { children?: ReactNode }) => h('div', null, children) }
})
vi.mock('../ui/ChipSelect', () => ({ ChipSelect: () => null }))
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

async function openAndSave(opts: { editTask?: typeof EDIT | null; moreStars?: boolean; title?: string }) {
  const onClose = vi.fn()
  const m = mount(createElement(TaskForm, { visible: true, onClose, editTask: (opts.editTask ?? null) as never }))
  if (opts.title) {
    const input = m.host.querySelector<HTMLInputElement>('input[aria-label="Task title"]')!
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, opts.title)
      input.dispatchEvent(new Event('input', { bubbles: true }))
    })
  }
  if (opts.moreStars) await act(async () => button(m.host, 'Increase star value').click())
  await act(async () => button(m.host, 'Save task').click())
  await wait(0)
  return { m, onClose }
}

let unregister: () => void = () => undefined
beforeEach(() => {
  Object.assign(state, { mode: 'shared', pinSet: true, pinAnswer: true, log: [], saved: [] })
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
    expect(onClose).toHaveBeenCalled()
    expect(state.saved).toEqual([])
    await wait(800)
    expect(state.log).toEqual(['pin:Change star value'])
    expect(state.saved).toEqual([{ op: 'update', input: expect.objectContaining({ id: 't1', star_value: 3 }) }])
    m.unmount()
  })

  it('a cancelled PIN saves nothing and says so', async () => {
    state.pinAnswer = false
    const { m } = await openAndSave({ editTask: EDIT, moreStars: true })
    await wait(800)
    expect(state.log).toEqual(['pin:Change star value', 'alert:Not saved'])
    expect(state.saved).toEqual([])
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
