// @vitest-environment jsdom
/**
 * The screens of household sync phase 3 (#279), rendered: Backup & Restore shows the
 * restore refusal while sharing is on (and nothing new while it is off or in a build
 * without sync), and Settings, Household sharing turns on, offers the copy to keep,
 * joins after the question, warns before Turn off, and says when the build has no
 * sync.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, createElement, type ReactNode } from 'react'
import { mount } from '../testing/mount'

type AlertButton = { text: string; style?: string; onPress?: () => void }

const state = vi.hoisted(() => ({
  alerts: [] as { title: string; message?: string; buttons: AlertButton[] }[],
  /** The button each Alert presses, by text; unlisted alerts press nothing. */
  answers: [] as string[],
  pushed: [] as string[],
  runtime: null as unknown,
  admin: [] as string[],
}))

vi.mock('react-native', async () => {
  const { reactNativeMock } = await import('../testing/rn-dom-mock')
  return {
    ...reactNativeMock,
    ScrollView: reactNativeMock.View,
    ActivityIndicator: () => null,
    Share: { share: async () => ({ action: 'dismissedAction' }), sharedAction: 'sharedAction' },
    Platform: { OS: 'ios', isPad: false, select: (o: Record<string, unknown>) => o.ios },
    findNodeHandle: () => null,
    Alert: {
      alert: (title: string, message?: string, buttons: AlertButton[] = []) => {
        state.alerts.push({ title, message, buttons })
        const answer = state.answers.shift()
        const b = buttons.find((x) => x.text === answer) ?? (answer === undefined ? undefined : buttons.find((x) => x.text === 'OK'))
        if (b) setTimeout(() => b.onPress?.(), 0)
      },
    },
  }
})
vi.mock('@expo/vector-icons', () => ({ Ionicons: () => null }))
vi.mock('expo-constants', () => ({ default: { expoConfig: { version: '1.0.0' } } }))
vi.mock('expo-secure-store', () => ({ getItemAsync: async () => null, setItemAsync: async () => undefined, deleteItemAsync: async () => undefined }))
vi.mock('expo-router', async () => {
  const { useEffect } = await import('react')
  return {
    useRouter: () => ({ push: (r: string) => state.pushed.push(r), replace: () => {}, back: () => {}, canGoBack: () => false }),
    useFocusEffect: (effect: () => void | (() => void)) => useEffect(effect, [effect]),
  }
})
vi.mock('../../theme', () => ({ useAppTheme: () => ({ colors: new Proxy({}, { get: (_t, k) => String(k) }), accent: '#000' }) }))
vi.mock('../../hooks/useTimeFormat', () => ({ useTimeFormat: () => ({ formatDateTime: (d: Date) => d.toISOString() }) }))
vi.mock('../layout/ScreenContainer', () => ({
  useContentStyle: () => ({}),
  ScreenContainer: ({ children }: { children?: ReactNode }) => createElement('div', null, children),
}))
vi.mock('../../contexts/HouseholdContext', () => ({
  useHousehold: () => ({
    refresh: async () => undefined,
    currentMember: { id: 'm1', role: 'admin', name: 'Mum' },
    household: { id: 'h1', name: 'Home' },
    onboardingComplete: true,
  }),
}))
vi.mock('../../lib/db/client', () => ({ getDb: async () => ({ get: async () => null, run: async () => ({ changes: 0 }) }) }))
vi.mock('../backup/restoreFlow', () => ({
  appArchiveDeps: () => ({}),
  appEraseDeps: () => ({}),
  appUi: { alert: async () => undefined, confirm: async () => false },
  runRestoreFlow: async () => null,
}))
vi.mock('../../lib/backup/archive', () => ({ estimatePhotoBackup: async () => ({ bytes: 0, count: 0 }), formatBytes: () => '0 B' }))
vi.mock('../../lib/backup/cache-files', () => ({ deleteFileQuietly: async () => undefined, writeCacheFile: () => ({ uri: 'file:///x' }) }))
vi.mock('../../lib/backup/include-photos', () => ({ INCLUDE_PHOTOS_HINT: 'hint', getIncludePhotos: async () => false, setIncludePhotos: async () => undefined }))
vi.mock('../grocery/krogerRuntime', () => ({ resetKrogerClient: () => {}, sendGuard: { acknowledge: () => {} } }))
vi.mock('../../hooks/useAdminGate', () => ({ usePinSet: () => true, useAdminGate: () => ({ allowed: true, pinSet: true }) }))
vi.mock('../../lib/pin-guard', () => ({
  showAdminControls: () => true,
  requireAdminAccess: async (reason: string) => {
    state.admin.push(reason)
    return true
  },
}))
vi.mock('./syncRuntime', async () => ({
  sharingCopy: await import('../../lib/sync/sharing-copy'),
  startHouseholdSync: async () => state.runtime,
  householdSyncRuntime: () => state.runtime,
}))

const { householdSyncFlags } = await import('./syncStore')
const { RESTORE_WHILE_SYNC_MESSAGE } = await import('../../lib/db/backup')
const { default: DataSettingsScreen } = await import('../../app/settings/data')
const { default: HouseholdSharingScreen } = await import('../../app/settings/sharing')

const settle = async () => {
  for (let i = 0; i < 6; i++) await act(async () => new Promise((r) => setTimeout(r, 0)))
}
const text = (host: HTMLElement) => host.textContent ?? ''
const press = async (host: HTMLElement, label: string) => {
  const b = Array.from(host.querySelectorAll<HTMLElement>('[role="button"]')).find((el) => el.getAttribute('aria-label') === label)
  if (!b) throw new Error(`no button "${label}"`)
  await act(async () => b.click())
  await settle()
}

const OFF_VIEW = {
  enabled: false,
  running: false,
  status: { lastSuccessAt: null, lastError: null, paused: null, quarantined: 0, heldBack: 0 },
  upload: null,
  zone: null,
  pending: 3,
}

function fakeRuntime(over: Record<string, unknown> = {}) {
  const calls: string[] = []
  let view: Record<string, unknown> = { ...OFF_VIEW }
  const listeners = new Set<() => void>()
  const zone = { zoneName: 'household', ownerName: 'owner' }
  const rt = {
    calls,
    setView(v: Record<string, unknown>) {
      view = v
      for (const fn of listeners) fn()
    },
    view: async () => view,
    subscribe: (fn: () => void) => {
      listeners.add(fn)
      return () => void listeners.delete(fn)
    },
    turnOn: async () => {
      calls.push('turnOn')
      return { kind: 'choose', zone, householdId: 'h1' }
    },
    useHouseholdInICloud: async () => {
      calls.push('join')
      view = { ...OFF_VIEW, enabled: true, pending: 0, status: { ...OFF_VIEW.status, lastSuccessAt: '2026-12-22T10:00:00.000Z' } }
      return { kind: 'joined', quarantined: 0 }
    },
    replace: async () => {
      calls.push('replace')
      return { kind: 'uploading', mode: 'replace' }
    },
    deleteFromICloud: async () => void calls.push('delete'),
    turnOff: async () => void calls.push('turnOff'),
    syncNow: async () => {
      calls.push('syncNow')
      return null
    },
    dismissNotice: async () => void calls.push('dismiss'),
    cloudKitCheck: async () => null,
    joinPreview: async (householdId: string | null) => {
      calls.push(`preview:${householdId}`)
      return { pending: 3, sameHousehold: householdId === 'h1', albums: 2, photos: 41 }
    },
    ...over,
  }
  return rt
}

beforeEach(() => {
  state.alerts = []
  state.answers = []
  state.pushed = []
  state.admin = []
  state.runtime = null
})
afterEach(() => {
  householdSyncFlags.reset()
  document.body.innerHTML = ''
})

describe('Backup & Restore while household sharing is on (sync spec 12.2)', () => {
  it('shows the restore refusal while sharing is on, and nothing of it otherwise', async () => {
    const off = mount(createElement(DataSettingsScreen))
    await settle()
    expect(text(off.host)).not.toContain(RESTORE_WHILE_SYNC_MESSAGE)
    off.unmount()

    householdSyncFlags.set({ available: true, enabled: true })
    const on = mount(createElement(DataSettingsScreen))
    await settle()
    expect(text(on.host)).toContain(RESTORE_WHILE_SYNC_MESSAGE)
    // Turned off on this device: the note goes.
    act(() => householdSyncFlags.set({ available: true, enabled: false }))
    expect(text(on.host)).not.toContain(RESTORE_WHILE_SYNC_MESSAGE)
    on.unmount()
  })
})

describe('Settings, Household sharing', () => {
  it('in a build without household sync it only says so', async () => {
    const m = mount(createElement(HouseholdSharingScreen))
    await settle()
    expect(text(m.host)).toContain('This build of OpenSlate has no household sharing.')
    expect(m.host.querySelectorAll('[role="button"]').length).toBe(0)
    m.unmount()
  })

  it('Turn on, iCloud already has a household: the choice, then Use the household in iCloud after the question with the unsent count and Back up first', async () => {
    const rt = fakeRuntime()
    state.runtime = rt
    const m = mount(createElement(HouseholdSharingScreen))
    await settle()
    expect(text(m.host)).toContain('Off on this device.')
    expect(text(m.host)).toContain('OpenSlate has no server and cannot see it')
    await press(m.host, 'Turn on')
    expect(rt.calls).toEqual(['turnOn'])
    expect(state.admin).toEqual(['Turn on household sharing'])
    expect(text(m.host)).toContain('iCloud already has a household. Choose which copy to keep.')

    // Back up first goes to Backup & Restore and joins nothing.
    state.answers = ['Back up first']
    await press(m.host, 'Use the household in iCloud')
    expect(state.pushed).toEqual(['/settings/data'])
    // The same household (the zone's household id is this device's): the question is read fresh from the runtime.
    expect(rt.calls).toEqual(['turnOn', 'preview:h1'])
    expect(state.alerts[0].title).toBe('Use the household in iCloud?')
    expect(state.alerts[0].message).toContain('3 changes on this device have not reached iCloud and will be lost')
    expect(state.alerts[0].message).toContain('the photo albums and photos on this device stay')
    expect(state.alerts[0].buttons.map((b) => b.text)).toEqual(['Cancel', 'Back up first', 'Use the household in iCloud'])

    state.answers = ['Use the household in iCloud']
    await press(m.host, 'Use the household in iCloud')
    expect(rt.calls).toEqual(['turnOn', 'preview:h1', 'preview:h1', 'join'])
    expect(text(m.host)).toContain('On. Last synced')
    expect(Array.from(m.host.querySelectorAll('[role="button"]')).map((b) => b.getAttribute('aria-label'))).toEqual(['Sync now', 'Turn off on this device'])
    m.unmount()
  })

  it('iCloud holds another household: the question says this device\'s albums and photos are removed, with the counts, and offers a backup with photos', async () => {
    const zone = { zoneName: 'household', ownerName: 'owner' }
    const rt = fakeRuntime({
      turnOn: async () => {
        rt.calls.push('turnOn')
        return { kind: 'choose', zone, householdId: 'h-other' }
      },
    })
    state.runtime = rt
    const m = mount(createElement(HouseholdSharingScreen))
    await settle()
    await press(m.host, 'Turn on')
    state.answers = ['Back up first, with photos']
    await press(m.host, 'Use the household in iCloud')
    expect(rt.calls).toEqual(['turnOn', 'preview:h-other'])
    expect(state.alerts[0].title).toBe('Use a different household?')
    expect(state.alerts[0].message).toContain("This device's own household is removed, with its 2 photo albums and 41 photos and videos.")
    expect(state.alerts[0].buttons.map((b) => b.text)).toEqual(['Cancel', 'Back up first, with photos', 'Use the household in iCloud'])
    expect(state.pushed).toEqual(['/settings/data'])
    m.unmount()
  })

  it('a household_mismatch pause: Use the household in iCloud is always another household', async () => {
    const rt = fakeRuntime()
    rt.setView({
      ...OFF_VIEW,
      enabled: true,
      zone: { scope: 'private', zoneName: 'household', ownerName: 'owner' },
      status: { ...OFF_VIEW.status, paused: 'household_mismatch' },
    })
    state.runtime = rt
    const m = mount(createElement(HouseholdSharingScreen))
    await settle()
    state.answers = ['Cancel']
    await press(m.host, 'Use the household in iCloud')
    expect(rt.calls).toEqual(['preview:null'])
    expect(state.alerts[0].title).toBe('Use a different household?')
    m.unmount()
  })

  it('Turn off warns with the unsent count and the unfinished upload, and does nothing on Cancel', async () => {
    const rt = fakeRuntime()
    rt.setView({ ...OFF_VIEW, enabled: true, pending: 2, upload: { mode: 'first', high: 9, table: 'members', afterId: 'm1' }, zone: { scope: 'private', zoneName: 'household', ownerName: 'owner' } })
    state.runtime = rt
    const m = mount(createElement(HouseholdSharingScreen))
    await settle()
    expect(text(m.host)).toContain('Uploading the household to iCloud (part')
    state.answers = ['Cancel']
    await press(m.host, 'Turn off on this device')
    expect(state.alerts.at(-1)?.message).toContain('This device is still uploading the household. Turning off stops the upload')
    expect(state.alerts.at(-1)?.message).toContain('2 changes on this device have not been sent')
    expect(rt.calls).toEqual([])
    state.answers = ['Turn off']
    await press(m.host, 'Turn off on this device')
    expect(rt.calls).toEqual(['turnOff'])
    m.unmount()
  })

  it('another device\'s upload stopped: Replace and Delete, each after its question and the PIN', async () => {
    const zone = { zoneName: 'household', ownerName: 'owner' }
    const rt = fakeRuntime({
      turnOn: async () => {
        rt.calls.push('turnOn')
        return { kind: 'stalled', zone }
      },
    })
    state.runtime = rt
    const m = mount(createElement(HouseholdSharingScreen))
    await settle()
    await press(m.host, 'Turn on')
    expect(text(m.host)).toContain('stopped before it finished')
    expect(text(m.host)).not.toContain('Use the household in iCloud')
    state.answers = ['Delete from iCloud']
    await press(m.host, 'Delete the household from iCloud')
    expect(rt.calls).toEqual(['turnOn', 'delete'])
    expect(state.admin).toEqual(['Turn on household sharing', 'Delete the household from iCloud'])
    await press(m.host, 'Turn on')
    state.answers = ['Replace']
    await press(m.host, "Replace iCloud with this device's data")
    expect(rt.calls).toEqual(['turnOn', 'delete', 'turnOn', 'replace'])
    m.unmount()
  })

  it('shows the copied-device notice while off, and dismisses it', async () => {
    const rt = fakeRuntime()
    rt.setView({ ...OFF_VIEW, status: { ...OFF_VIEW.status, notice: 'device_copied' } })
    state.runtime = rt
    const m = mount(createElement(HouseholdSharingScreen))
    await settle()
    expect(text(m.host)).toContain('This device looks like a copy of another one')
    await press(m.host, 'Dismiss notice')
    expect(rt.calls).toEqual(['dismiss'])
    m.unmount()
  })
})
