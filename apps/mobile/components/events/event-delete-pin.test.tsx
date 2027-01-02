// @vitest-environment jsdom
/**
 * Deleting an event (issue #366), rendered: the delete is asked inside the
 * edit sheet, where a PIN modal cannot open (iOS presents one modal at a
 * time). With a PIN set and the unlock window closed, the sheet closes, the
 * PIN is asked once it is gone, and only then is the event deleted; a
 * cancelled PIN deletes nothing. Within the unlock window, or with no PIN
 * set, it is deleted at once, as before. An event of the device's own
 * calendars (EventKit) on a personal device is not household content: no PIN.
 * On a shared display it is gated like the others. Uses the real PIN gate
 * with only the Keychain read and the PIN pad stood in.
 */
import { act, createElement, type ReactNode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mount } from '../testing/mount'

const state = vi.hoisted(() => ({
  pinSet: true,
  pinAnswer: true,
  log: [] as string[],
  deleted: [] as unknown[],
  back: 0,
  behind: true,
  replaced: [] as string[],
  device: false,
  mode: 'personal' as 'shared' | 'personal',
}))

vi.mock('react-native', async () => {
  const { reactNativeMock } = await import('../testing/rn-dom-mock')
  return { ...reactNativeMock, ActivityIndicator: () => null, Alert: { alert: (t: string) => void state.log.push(`alert:${t}`) } }
})
vi.mock('react-native-safe-area-context', async () => {
  const { createElement: h } = await import('react')
  return { SafeAreaView: ({ children }: { children?: ReactNode }) => h('div', null, children) }
})
vi.mock('expo-router', () => ({
  useLocalSearchParams: () => ({ id: 'e1' }),
  useRouter: () => ({ back: () => void state.back++, replace: (to: string) => void state.replaced.push(to), canGoBack: () => state.behind }),
  Stack: { Screen: () => null },
}))
vi.mock('@expo/vector-icons', () => ({ Ionicons: () => null }))
vi.mock('expo-secure-store', () => ({ getItemAsync: async () => null, deleteItemAsync: async () => undefined }))
vi.mock('../../lib/pin', () => ({ hasPinOrUnknown: async () => state.pinSet }))
vi.mock('@tanstack/react-query', () => ({
  useQuery: () => ({
    data: {
      id: 'e1',
      title: 'Dentist',
      start_time: '2026-12-24T09:00:00.000Z',
      end_time: '2026-12-24T10:00:00.000Z',
      all_day: false,
      location: null,
      description: null,
      member_id: null,
      memberIds: [],
      color_override: null,
      recurrence_rule: null,
      reminder_minutes: null,
      ...(state.device ? { ref: 'cal:1', calendarName: 'Work', sourceName: 'iCloud', readOnly: false, recurring: false } : {}),
    },
    isLoading: false,
  }),
  useQueryClient: () => ({ invalidateQueries: async () => undefined }),
}))
vi.mock('../../lib/db/client', () => ({ getRepos: async () => ({}) }))
vi.mock('../../lib/event-series', () => ({ loadEventDetail: async () => null }))
vi.mock('../../contexts/HouseholdContext', () => ({ useHousehold: () => ({ members: [], timezone: 'UTC' }) }))
vi.mock('../../hooks/mutations/useEventMutations', () => ({
  useUpdateEvent: () => ({ mutateAsync: async () => ({ id: 'e1' }) }),
  useDeleteEvent: () => ({
    mutateAsync: async (input: unknown) => {
      state.log.push('delete')
      state.deleted.push(input)
    },
  }),
}))
// The form: its Delete stands for "Delete Event" confirmed inside the sheet.
vi.mock('../../components/events/EventForm', async () => {
  const { createElement: h } = await import('react')
  return {
    default: ({ onDelete, onSave }: { onDelete: (mode?: string) => void; onSave: (values: Record<string, unknown>) => void }) =>
      h(
        'div',
        null,
        h('div', { role: 'button', 'aria-label': 'Confirm delete in sheet', onClick: () => onDelete(undefined) }),
        h('div', { role: 'button', 'aria-label': 'Save in sheet', onClick: () => onSave({ title: 'Dentist' }) })
      ),
  }
})
vi.mock('../../components/layout/ScreenContainer', async () => {
  const { createElement: h } = await import('react')
  return { ScreenContainer: ({ children }: { children?: ReactNode }) => h('div', null, children) }
})
vi.mock('../../hooks/useTimeFormat', () => ({
  useTimeFormat: () => ({ formatTime: () => '9:00', formatTimeRange: () => '9:00 - 10:00', formatHHmm: (v: string) => v, formatDateTime: () => 'Dec 24' }),
}))
vi.mock('../../hooks/usePresented', () => ({ usePresented: (v: boolean) => v }))
vi.mock('../../theme', () => ({
  useAppTheme: () => ({ colors: new Proxy({}, { get: (_t, k) => String(k) }), accent: 'accent' }),
  readableOnLoose: (c: string) => c,
  MIN_TAP_TARGET: 44,
}))
vi.mock('../../lib/event-colors', () => ({ resolveEventColor: () => '#123' }))
vi.mock('../../lib/external-calendar/device/detail', () => ({
  loadDeviceEventDetail: async () => null,
  realDetailDeps: () => ({}),
  detailInZone: (d: unknown) => d,
}))
vi.mock('../../lib/external-calendar/device/actions', () => ({
  removeDeviceEvent: async () => void state.log.push('device-delete'),
  saveDeviceEdit: async () => void state.log.push('device-save'),
}))
vi.mock('../../lib/external-calendar/device/event-ref', () => ({ isDeviceEventRef: () => state.device }))
vi.mock('../../hooks/useDeviceMode', () => ({ useDeviceMode: () => ({ mode: state.mode, shared: state.mode === 'shared' }) }))
vi.mock('../../lib/external-calendar/refresh', () => ({ EXTERNAL_EVENTS_KEY: 'external-events', isForegroundTransition: () => false }))
vi.mock('../../lib/external-calendar/to-calendar-event', () => ({ FAMILY_LABEL: 'Family' }))

const { adminUnlock, registerPinPrompter } = await import('../../lib/pin-guard')
const { default: EventDetailScreen } = await import('../../app/event/[id]')

const byLabel = (host: HTMLElement, label: string) =>
  Array.from(host.querySelectorAll<HTMLElement>('[role="button"]')).find((b) => b.getAttribute('aria-label') === label) ?? null
const wait = async (ms: number) => act(async () => new Promise((r) => setTimeout(r, ms)))

async function deleteFromSheet() {
  const m = mount(createElement(EventDetailScreen))
  await act(async () => byLabel(m.host, 'Edit event')!.click())
  expect(m.host.querySelector('[data-modal="true"]')).not.toBeNull()
  await act(async () => byLabel(m.host, 'Confirm delete in sheet')!.click())
  await wait(0)
  return m
}

let unregister: () => void = () => undefined
beforeEach(() => {
  Object.assign(state, { pinSet: true, pinAnswer: true, log: [], deleted: [], back: 0, behind: true, replaced: [], device: false, mode: 'personal' })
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

describe('deleting an event', () => {
  it('PIN set: the sheet closes, the PIN is asked once it is gone, then the event is deleted', async () => {
    const m = await deleteFromSheet()
    // Closed, and nothing asked or deleted while it was still on screen.
    expect(m.host.querySelector('[data-modal="true"]')).toBeNull()
    expect(state.log).toEqual([])
    await wait(800)
    expect(state.log).toEqual(['pin:Delete event', 'delete'])
    expect(state.deleted).toEqual([{ id: 'e1', editMode: undefined }])
    expect(state.back).toBe(1)
    m.unmount()
  })

  it('PIN set and cancelled: nothing deleted, the detail stays', async () => {
    state.pinAnswer = false
    const m = await deleteFromSheet()
    await wait(800)
    expect(state.log).toEqual(['pin:Delete event'])
    expect(state.deleted).toEqual([])
    expect(state.back).toBe(0)
    m.unmount()
  })

  it('within the unlock window: deleted at once, no prompt', async () => {
    adminUnlock.grant()
    const m = await deleteFromSheet()
    expect(state.log).toEqual(['delete'])
    m.unmount()
  })

  it('no PIN set: deleted at once, as before', async () => {
    state.pinSet = false
    const m = await deleteFromSheet()
    expect(state.log).toEqual(['delete'])
    expect(state.back).toBe(1)
    m.unmount()
  })
})

describe("an event of the device's own calendars (EventKit)", () => {
  it('on a personal device: deleted at once with no PIN, as before', async () => {
    state.device = true
    const m = await deleteFromSheet()
    expect(state.log).toEqual(['device-delete'])
    m.unmount()
  })

  it('on a shared display: gated like any other event', async () => {
    state.device = true
    state.mode = 'shared'
    const m = await deleteFromSheet()
    expect(state.log).toEqual([])
    await wait(800)
    expect(state.log).toEqual(['pin:Delete event', 'device-delete'])
    m.unmount()
  })
})

// A link that started the app (a widget, issue #253) leaves nothing to go back to: the calendar takes its place.
describe('an event of the device opened by a link that started the app', () => {
  beforeEach(() => {
    state.device = true
    state.behind = false
  })

  it('deleted: on to the calendar', async () => {
    const m = await deleteFromSheet()
    expect(state.log).toEqual(['device-delete'])
    expect([state.replaced, state.back]).toEqual([['/(tabs)/calendar'], 0])
    m.unmount()
  })

  it('saved: on to the calendar', async () => {
    const m = mount(createElement(EventDetailScreen))
    await act(async () => byLabel(m.host, 'Edit event')!.click())
    await act(async () => byLabel(m.host, 'Save in sheet')!.click())
    await wait(0)
    expect(state.log).toEqual(['device-save'])
    expect([state.replaced, state.back]).toEqual([['/(tabs)/calendar'], 0])
    m.unmount()
  })
})
