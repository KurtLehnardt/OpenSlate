// @vitest-environment jsdom
/**
 * The screens of household sync phase 3 (#279), rendered: Backup & Restore shows the
 * restore refusal while sharing is on (and nothing new while it is off or in a build
 * without sync), and Settings, Household sharing turns on, offers the copy to keep,
 * joins after the question, warns before Turn off, and says when the build has no
 * sync. Phase 4 (#280): the owner's people, Invite a parent, the QR code, Remove and
 * Stop sharing; Leave on an invited device; Join a household and a waiting invitation
 * while off.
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
  /** Include photos and videos on this device (phase 5), and the file counts the screen shows. */
  includeFiles: true,
  includeWrites: [] as boolean[],
  /** Backup & Restore's route params, and its Include photos setting (#345 round 2). */
  params: {} as Record<string, string>,
  backupPhotos: false,
  files: { uploading: 0, downloading: 0, tooLarge: 0 },
  /** The size of the media folder (#461). */
  mediaBytes: 1234 as number | null,
  sizeReads: 0,
}))

vi.mock('react-native', async () => {
  const { reactNativeMock } = await import('../testing/rn-dom-mock')
  return {
    ...reactNativeMock,
    ScrollView: reactNativeMock.View,
    ActivityIndicator: () => null,
    Image: (p: { source?: { uri?: string }; accessibilityLabel?: string }) => createElement('img', { src: p.source?.uri, alt: p.accessibilityLabel }),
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
    useLocalSearchParams: () => state.params,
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
vi.mock('../../lib/backup/archive', () => ({ estimatePhotoBackup: async () => ({ bytes: 0, count: 0 }), formatBytes: (n: number) => `${n} B` }))
const deleteInviteQrCodes = vi.hoisted(() => vi.fn())
vi.mock('../../lib/backup/cache-files', () => ({ deleteFileQuietly: async () => undefined, writeCacheFile: () => ({ uri: 'file:///x' }), deleteInviteQrCodes }))
vi.mock('../../lib/backup/include-photos', () => ({
  INCLUDE_PHOTOS_HINT: 'hint',
  getIncludePhotos: async () => state.backupPhotos,
  setIncludePhotos: async (_d: unknown, on: boolean) => void (state.backupPhotos = on),
}))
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
  SharingError: (await import('../../lib/sync/types')).SharingError,
  startHouseholdSync: async () => state.runtime,
  householdSyncRuntime: () => state.runtime,
  getIncludePhotosAndVideos: async () => state.includeFiles,
  setIncludePhotosAndVideos: async (on: boolean) => {
    state.includeWrites.push(on)
    state.includeFiles = on
  },
  sharedFileCounts: async () => state.files,
  photosAndVideosBytes: () => {
    state.sizeReads++
    return state.mediaBytes
  },
}))
const eraseFlow = vi.hoisted(() => vi.fn(async () => null as unknown))
vi.mock('../../lib/backup/flows', async (importOriginal) => ({ ...(await importOriginal<typeof import('../../lib/backup/flows')>()), eraseFlow }))

const { householdJoin, householdSyncFlags, REOPEN_DELAY_MS } = await import('./syncStore')
const copy = await import('../../lib/sync/sharing-copy')
const { SharingError, SyncTransportError } = await import('../../lib/sync/types')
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
    merge: async () => {
      calls.push('merge')
      return { kind: 'uploading', mode: 'replace' }
    },
    deleteFromICloud: async () => {
      calls.push('delete')
      return 'deleted'
    },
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
    // Phase 4. people() is read whenever the owner's screen shows, so it is counted apart.
    peopleReads: 0,
    peopleList: [] as unknown[],
    people: async () => {
      rt.peopleReads++
      return rt.peopleList
    },
    invite: async (anchor: unknown) => {
      calls.push(`invite:${JSON.stringify(anchor)}`)
      return { kind: 'done', changed: true, publicReset: false }
    },
    inviteCode: async (size: number) => {
      calls.push(`qr:${size}`)
      return { kind: 'done', uri: 'file:///caches/household-invite/a.png' }
    },
    removePerson: async (id: string) => {
      calls.push(`remove:${id}`)
      return { kind: 'removed' }
    },
    stopSharing: async () => {
      calls.push('stop')
      return { kind: 'stopped' }
    },
    leave: async () => {
      calls.push('leave')
      return 'left'
    },
    dismissShareWarning: async () => void calls.push('dismissShareWarning'),
    ...over,
  }
  return rt
}

beforeEach(() => {
  state.alerts = []
  state.answers = []
  state.pushed = []
  state.admin = []
  state.params = {}
  state.backupPhotos = false
  state.runtime = null
})
afterEach(() => {
  householdSyncFlags.reset()
  householdJoin.reset()
  eraseFlow.mockClear()
  deleteInviteQrCodes.mockClear()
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
    expect(text(m.host)).toContain('Your devices on the same Apple Account and the people you invite can see and change the whole household.')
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
    expect(state.alerts[0].message).toContain('its albums and photos in iCloud come back with it')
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
    // Backup & Restore opens with Include photos turned on (#345 round 2).
    expect(state.pushed).toEqual(['/settings/data?includePhotos=1'])
    m.unmount()
  })

  it('Backup & Restore opened with includePhotos=1 turns Include photos on; opened plainly it keeps the setting', async () => {
    const plain = mount(createElement(DataSettingsScreen))
    await settle()
    expect(state.backupPhotos).toBe(false)
    plain.unmount()
    state.params = { includePhotos: '1' }
    const preset = mount(createElement(DataSettingsScreen))
    await settle()
    expect(state.backupPhotos).toBe(true)
    preset.unmount()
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
    // The invitation QR code goes with it (PRIVACY.md item 9).
    expect(deleteInviteQrCodes).toHaveBeenCalledTimes(1)
    m.unmount()
  })

  it('another device\'s upload stopped: Replace and Delete, each after its question and the PIN', async () => {
    const zone = { zoneName: 'household', ownerName: 'owner' }
    const rt = fakeRuntime({
      turnOn: async () => {
        rt.calls.push('turnOn')
        return { kind: 'stalled', zone, householdId: 'h1', mine: false }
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
    expect(deleteInviteQrCodes).toHaveBeenCalledTimes(1)
    await press(m.host, 'Turn on')
    state.answers = ['Replace']
    await press(m.host, "Replace iCloud with this device's data")
    expect(rt.calls).toEqual(['turnOn', 'delete', 'turnOn', 'replace'])
    m.unmount()
  })

  const buttons = (host: HTMLElement) => Array.from(host.querySelectorAll('[role="button"]')).map((b) => b.getAttribute('aria-label'))
  const stopped = (over: Record<string, unknown>, extra: Record<string, unknown> = {}) => {
    const rt = fakeRuntime({
      turnOn: async () => {
        rt.calls.push('turnOn')
        return { kind: 'stalled', zone: { zoneName: 'household', ownerName: 'owner' }, householdId: 'h1', mine: true, ...over }
      },
      ...extra,
    })
    return rt
  }

  it('this device\'s own Replace stopped (#432): Turn on asks, with Merge and Replace, each after its question and the PIN', async () => {
    const rt = stopped({})
    state.runtime = rt
    const m = mount(createElement(HouseholdSharingScreen))
    await settle()
    await press(m.host, 'Turn on')
    expect(rt.calls).toEqual(['turnOn'])
    expect(text(m.host)).toContain('This device started uploading the household to iCloud and stopped before it finished.')
    const choices = ['Merge with the household in iCloud', "Replace iCloud with this device's data", 'Cancel']
    expect(buttons(m.host).slice(-3)).toEqual(choices)
    expect(buttons(m.host)).not.toContain('Delete the household from iCloud')
    // Cancel in either question does nothing, and the choices stay.
    state.answers = ['Cancel']
    await press(m.host, 'Merge with the household in iCloud')
    state.answers = ['Cancel']
    await press(m.host, "Replace iCloud with this device's data")
    expect(state.alerts.map((a) => a.title)).toEqual(['Merge with the household in iCloud?', "Replace iCloud with this device's data?"])
    expect(rt.calls).toEqual(['turnOn'])
    expect(buttons(m.host).slice(-3)).toEqual(choices)
    state.answers = ['Merge']
    await press(m.host, 'Merge with the household in iCloud')
    expect(rt.calls).toEqual(['turnOn', 'merge'])
    expect(state.admin).toEqual(['Turn on household sharing', 'Merge with the household in iCloud'])
    expect(buttons(m.host)).not.toContain('Merge with the household in iCloud')
    m.unmount()
  })

  it('a stopped upload of another household (#432): Use the household in iCloud, whose question says that some of it can be missing', async () => {
    const joins: unknown[][] = []
    const rt = stopped(
      { householdId: 'h-other', mine: false },
      {
        useHouseholdInICloud: async (...args: unknown[]) => {
          joins.push(args)
          return { kind: 'joined', quarantined: 0 }
        },
      }
    )
    state.runtime = rt
    const m = mount(createElement(HouseholdSharingScreen))
    await settle()
    await press(m.host, 'Turn on')
    expect(buttons(m.host).slice(-4)).toEqual(['Use the household in iCloud', "Replace iCloud with this device's data", 'Delete the household from iCloud', 'Cancel'])
    state.answers = ['Use the household in iCloud']
    await press(m.host, 'Use the household in iCloud')
    expect(state.alerts[0].message).toContain('stopped before it finished, so some of it can be missing')
    expect(joins).toEqual([[{ zoneName: 'household', ownerName: 'owner' }, 'h-other', { stopped: true }]])
    m.unmount()
  })

  it('a merge that iCloud\'s other household refuses (#432): said, and the other choices stay', async () => {
    const rt = stopped({}, { merge: async () => ({ kind: 'other_household' }) })
    state.runtime = rt
    const m = mount(createElement(HouseholdSharingScreen))
    await settle()
    await press(m.host, 'Turn on')
    state.answers = ['Merge', 'OK']
    await press(m.host, 'Merge with the household in iCloud')
    expect(state.alerts[1].title).toBe('Not the same household')
    expect(buttons(m.host)).toContain("Replace iCloud with this device's data")
    m.unmount()
  })

  it.each([
    [{ mode: 'first' }, 'goes on with the upload'],
    [{ mode: 'replace', how: 'first' }, 'goes on with the upload'],
    [{ mode: 'replace' }, 'asks whether to merge with it or to replace it'],
    [{ mode: 'replace', how: 'merge' }, 'asks whether to merge with it or to replace it'],
  ])('Turn off during the upload %j says what turning on again does (#432)', async (marker, says) => {
    const rt = fakeRuntime()
    rt.setView({ ...OFF_VIEW, enabled: true, pending: 0, upload: { high: 1, table: null, afterId: null, ...marker } })
    state.runtime = rt
    const m = mount(createElement(HouseholdSharingScreen))
    await settle()
    await press(m.host, 'Turn off on this device')
    expect(state.alerts[0].message).toContain(says)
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

describe('Settings, Household sharing: sharing across Apple IDs (phase 4)', () => {
  const OWNER_ON = {
    ...OFF_VIEW,
    enabled: true,
    pending: 0,
    zone: { scope: 'private', zoneName: 'household', ownerName: '_owner' },
    status: { ...OFF_VIEW.status, lastSuccessAt: '2026-12-22T10:00:00.000Z' },
  }
  const PEOPLE = [
    { id: 'p1', name: 'Alex Doe', owner: true, status: 'joined', me: true },
    { id: 'p2', name: 'Sam', owner: false, status: 'invited', me: false },
  ]
  const labels = (host: HTMLElement) => Array.from(host.querySelectorAll('[role="button"]')).map((b) => b.getAttribute('aria-label'))

  it('the owner sees the people, invites behind the PIN through the sheet, and is warned when the share had been public', async () => {
    const rt = fakeRuntime({
      invite: async (anchor: unknown) => {
        rt.calls.push(`invite:${JSON.stringify(anchor)}`)
        return { kind: 'done', changed: true, publicReset: true }
      },
    })
    rt.peopleList = PEOPLE
    rt.setView(OWNER_ON)
    state.runtime = rt
    const m = mount(createElement(HouseholdSharingScreen))
    await settle()
    expect(text(m.host)).toContain('Alex Doe')
    expect(text(m.host)).toContain('Owner (this Apple Account)')
    expect(text(m.host)).toContain('Sam')
    expect(text(m.host)).toContain('Invited, not joined yet')
    expect(text(m.host)).toContain(copy.PEOPLE_EXPLANATION)
    // The owner's own devices need no invitation (#479).
    expect(text(m.host)).toContain(copy.OWN_DEVICES_HINT)
    // The owner's own line has no Remove; nothing to stop yet beyond an invitation.
    expect(labels(m.host)).toContain('Remove Sam')
    expect(labels(m.host)).not.toContain('Remove Alex Doe')
    expect(labels(m.host)).toContain('Stop sharing with everyone')

    state.answers = ['OK']
    await press(m.host, 'Invite a parent')
    expect(state.admin).toEqual(['Invite a parent'])
    // No anchor can be measured here: the sheet is centred.
    expect(rt.calls).toEqual(['invite:null'])
    expect(state.alerts.at(-1)?.title).toBe(copy.PUBLIC_RESET_WARNING.title)
    expect(rt.peopleReads).toBeGreaterThanOrEqual(2)
    m.unmount()
  })

  it('an owner still uploading has no people card; an owner answer of not_ready is said plainly', async () => {
    const rt = fakeRuntime({
      invite: async () => {
        rt.calls.push('invite')
        return { kind: 'not_ready' }
      },
    })
    rt.setView({ ...OWNER_ON, upload: { mode: 'first', high: 1, table: null, afterId: null } })
    state.runtime = rt
    const m = mount(createElement(HouseholdSharingScreen))
    await settle()
    expect(labels(m.host)).not.toContain('Invite a parent')
    m.unmount()

    rt.setView(OWNER_ON)
    const n = mount(createElement(HouseholdSharingScreen))
    await settle()
    state.answers = ['OK']
    await press(n.host, 'Invite a parent')
    expect(state.alerts.at(-1)?.title).toBe('Not ready yet')
    n.unmount()
  })

  it('Show QR code draws the share link made on the device, with the hint; Hide QR code removes it', async () => {
    const rt = fakeRuntime()
    rt.setView(OWNER_ON)
    state.runtime = rt
    const m = mount(createElement(HouseholdSharingScreen))
    await settle()
    expect(text(m.host)).toContain('Not shared with anyone yet.')
    await press(m.host, 'Show QR code')
    expect(rt.calls).toEqual(['qr:600'])
    expect(state.admin).toEqual(['Show the invitation QR code'])
    const img = m.host.querySelector('img')
    expect(img?.getAttribute('src')).toBe('file:///caches/household-invite/a.png')
    expect(img?.getAttribute('alt')).toBe('Invitation QR code')
    expect(text(m.host)).toContain(copy.QR_CODE_HINT)
    await press(m.host, 'Hide QR code')
    expect(m.host.querySelector('img')).toBeNull()
    m.unmount()
  })

  it('Remove asks first, then the PIN; Stop sharing with everyone the same', async () => {
    const rt = fakeRuntime()
    rt.peopleList = PEOPLE
    rt.setView(OWNER_ON)
    state.runtime = rt
    const m = mount(createElement(HouseholdSharingScreen))
    await settle()
    state.answers = ['Cancel']
    await press(m.host, 'Remove Sam')
    expect(state.alerts.at(-1)?.title).toBe('Remove Sam?')
    expect(rt.calls).toEqual([])
    state.answers = ['Remove']
    await press(m.host, 'Remove Sam')
    expect(rt.calls).toEqual(['remove:p2'])
    expect(state.admin).toEqual(['Remove a person from the household'])

    state.answers = ['Stop sharing']
    await press(m.host, 'Stop sharing with everyone')
    expect(state.alerts.at(-1)?.title).toBe(copy.STOP_SHARING_QUESTION.title)
    expect(rt.calls).toEqual(['remove:p2', 'stop'])
    expect(state.admin).toEqual(['Remove a person from the household', 'Stop sharing the household'])
    m.unmount()
  })

  it('shows the warning when the owner device made the share private again, and dismisses it', async () => {
    const rt = fakeRuntime()
    rt.setView({ ...OWNER_ON, status: { ...OWNER_ON.status, shareReset: '2026-12-22T11:00:00.000Z' } })
    state.runtime = rt
    const m = mount(createElement(HouseholdSharingScreen))
    await settle()
    expect(text(m.host)).toContain(copy.PUBLIC_RESET_WARNING.message)
    await press(m.host, 'Dismiss warning')
    expect(rt.calls).toEqual(['dismissShareWarning'])
    m.unmount()
  })

  it('an invited device: Leave the household, keeping the data or erasing the device', async () => {
    const rt = fakeRuntime()
    rt.setView({ ...OWNER_ON, zone: { scope: 'shared', zoneName: 'household', ownerName: '_other' } })
    state.runtime = rt
    const m = mount(createElement(HouseholdSharingScreen))
    await settle()
    expect(labels(m.host)).not.toContain('Invite a parent')
    expect(text(m.host)).toContain('Shared with you')
    expect(rt.peopleReads).toBe(0)

    state.answers = ['Leave, keep the data']
    await press(m.host, 'Leave the household')
    expect(state.alerts.at(-1)?.title).toBe(copy.LEAVE_QUESTION.title)
    expect(state.alerts.at(-1)?.buttons.map((b) => b.text)).toEqual(['Cancel', 'Leave, keep the data', 'Leave and erase this device'])
    expect(rt.calls).toEqual(['leave'])
    expect(state.admin).toEqual(['Leave the household'])
    expect(eraseFlow).not.toHaveBeenCalled()

    state.answers = ['Leave and erase this device']
    await press(m.host, 'Leave the household')
    expect(rt.calls).toEqual(['leave', 'leave'])
    // Erase all data runs its own questions and PIN (lib/backup/flows.ts).
    expect(eraseFlow).toHaveBeenCalledTimes(1)
    m.unmount()
  })

  it('while off: Join a household opens the paste-link sheet; a waiting invitation can be answered again', async () => {
    const rt = fakeRuntime()
    state.runtime = rt
    const m = mount(createElement(HouseholdSharingScreen))
    await settle()
    await press(m.host, 'Join a household')
    expect(householdJoin.get()).toEqual({ invitation: null, open: true, paste: true })

    act(() => {
      householdJoin.offer({ id: 'i1', title: 'Home', ownerName: 'Alex', url: 'u', zone: { zoneName: 'household', ownerName: '_o' }, isOwner: false })
      householdJoin.close()
    })
    expect(text(m.host)).toContain('An invitation to join Home is waiting for your answer.')
    await press(m.host, 'Answer the invitation')
    // It closes and opens again a moment later, so iOS presents it afresh.
    await act(async () => new Promise((r) => setTimeout(r, REOPEN_DELAY_MS + 20)))
    expect(householdJoin.get().open).toBe(true)
    expect(rt.calls).toEqual([])
    m.unmount()
  })
})

describe('Settings, Household sharing, review round 1 (#335)', () => {
  const OWNER = {
    ...OFF_VIEW,
    enabled: true,
    pending: 0,
    zone: { scope: 'private', zoneName: 'household', ownerName: '_owner' },
    status: { ...OFF_VIEW.status, lastSuccessAt: '2026-12-22T10:00:00.000Z' },
  }

  it('N2: the waiting invitation is shown even while the sheet should be up (iOS may not have presented it)', async () => {
    const rt = fakeRuntime()
    state.runtime = rt
    const m = mount(createElement(HouseholdSharingScreen))
    await settle()
    act(() => householdJoin.offer({ id: 'i1', title: 'Home', ownerName: 'Alex', url: 'u', zone: { zoneName: 'household', ownerName: '_o' }, isOwner: false }))
    expect(householdJoin.get().open).toBe(true)
    expect(text(m.host)).toContain('An invitation to join Home is waiting for your answer.')
    await press(m.host, 'Answer the invitation')
    // Closed now, open again a moment later.
    expect(householdJoin.get().open).toBe(false)
    m.unmount()
  })

  it('N4: removing someone iCloud cannot find says so and reads the list again', async () => {
    const rt = fakeRuntime({
      removePerson: async () => {
        throw new (await import('../../lib/sync/types')).SharingError('participantNotFound')
      },
    })
    rt.peopleList = [
      { id: 'p1', name: 'Alex Doe', owner: true, status: 'joined', me: true },
      { id: 'p2', name: 'Sam', owner: false, status: 'joined', me: false },
    ]
    rt.setView(OWNER)
    state.runtime = rt
    const m = mount(createElement(HouseholdSharingScreen))
    await settle()
    const reads = rt.peopleReads
    state.answers = ['Remove', 'OK']
    await press(m.host, 'Remove Sam')
    expect(state.alerts.at(-1)?.message).toBe(copy.sharingErrorText('participantNotFound'))
    expect(rt.peopleReads).toBe(reads + 1)
    m.unmount()
  })
})

describe('Settings, Household sharing, review follow-ups (#331)', () => {
  const zone = { zoneName: 'household', ownerName: 'owner' }
  const buttons = (host: HTMLElement) => Array.from(host.querySelectorAll('[role="button"]')).map((b) => b.getAttribute('aria-label'))

  it('item 3: Use the household in iCloud passes the household the question was about; "changed" says so, joins nothing and goes back to Turn on', async () => {
    const rt = fakeRuntime({
      useHouseholdInICloud: async (_zone: unknown, householdId: string | null) => {
        rt.calls.push(`join:${householdId}`)
        return { kind: 'changed' }
      },
    })
    state.runtime = rt
    const m = mount(createElement(HouseholdSharingScreen))
    await settle()
    await press(m.host, 'Turn on')
    state.answers = ['Use the household in iCloud', 'OK']
    await press(m.host, 'Use the household in iCloud')
    expect(rt.calls).toEqual(['turnOn', 'preview:h1', 'join:h1'])
    expect(state.alerts.at(-1)?.title).toBe('The household in iCloud changed')
    expect(state.alerts.at(-1)?.message).toContain('nothing on this device was changed')
    expect(text(m.host)).not.toContain('iCloud already has a household. Choose which copy to keep.')
    expect(buttons(m.host)).toEqual(['Turn on', 'Join a household'])
    m.unmount()
  })

  it('the join gets the commands from Siri that the question mentioned (smart-home.md 5.2)', async () => {
    const joins: unknown[] = []
    state.runtime = fakeRuntime({
      joinPreview: async () => ({ pending: 0, sameHousehold: true, albums: 0, photos: 0, waiting: ['c1', 'c2'] }),
      useHouseholdInICloud: async (_zone: unknown, _id: unknown, opts: unknown) => {
        joins.push(opts)
        return { kind: 'joined', quarantined: 0 }
      },
    })
    const m = mount(createElement(HouseholdSharingScreen))
    await settle()
    await press(m.host, 'Turn on')
    state.answers = ['Use the household in iCloud']
    await press(m.host, 'Use the household in iCloud')
    expect(state.alerts[0].message).toContain('2 things you told Siri have not been added yet.')
    expect(joins).toEqual([{ stopped: false, waiting: ['c1', 'c2'] }])
    m.unmount()
  })

  it('a household_mismatch pause passes no household id (the question already assumed another household)', async () => {
    const rt = fakeRuntime({
      useHouseholdInICloud: async (_zone: unknown, householdId: string | null) => {
        rt.calls.push(`join:${householdId}`)
        return { kind: 'joined', quarantined: 0 }
      },
    })
    rt.setView({ ...OFF_VIEW, enabled: true, zone: { scope: 'private', ...zone }, status: { ...OFF_VIEW.status, paused: 'household_mismatch' } })
    state.runtime = rt
    const m = mount(createElement(HouseholdSharingScreen))
    await settle()
    state.answers = ['Use the household in iCloud']
    await press(m.host, 'Use the household in iCloud')
    expect(rt.calls).toEqual(['preview:null', 'join:null'])
    m.unmount()
  })

  it('Delete after Meta went away says the household is no longer in iCloud, not that the upload went on', async () => {
    const rt = fakeRuntime({
      turnOn: async () => {
        rt.calls.push('turnOn')
        return { kind: 'stalled', zone, householdId: 'h1', mine: false }
      },
      deleteFromICloud: async () => {
        rt.calls.push('delete')
        return 'gone'
      },
    })
    state.runtime = rt
    const m = mount(createElement(HouseholdSharingScreen))
    await settle()
    await press(m.host, 'Turn on')
    state.answers = ['Delete from iCloud', 'OK']
    await press(m.host, 'Delete the household from iCloud')
    expect(rt.calls).toEqual(['turnOn', 'delete'])
    expect(state.alerts.at(-1)?.message).toContain('The household is no longer in iCloud')
    expect(state.alerts.at(-1)?.message).not.toContain('went on with its upload')
    expect(buttons(m.host)).toEqual(['Turn on', 'Join a household'])
    m.unmount()
  })
})

describe('Settings, Household sharing names what cannot be shared (#342)', () => {
  const heldBackView = (heldBack: unknown[], count = heldBack.length) => ({
    ...OFF_VIEW,
    enabled: true,
    pending: 0,
    zone: { scope: 'private', zoneName: 'household', ownerName: 'owner' },
    status: { ...OFF_VIEW.status, lastSuccessAt: '2026-12-22T10:00:00.000Z', heldBack: count, savesWaiting: 2 },
    heldBack,
  })

  it('an event by its title and when it is, opened by a tap; another row by its kind only, not opened; the rest counted', async () => {
    const rt = fakeRuntime()
    rt.setView(
      heldBackView(
        [
          { table: 'events', id: 'ev 1', exists: true, event: { title: 'Soccer (new coach)', start: '2026-12-16T17:00:00', allDay: false, recurring: true } },
          { table: 'members', id: 'm7', exists: true },
          { table: 'events', id: 'ev2', exists: true, event: { title: 'Fair', start: '2026-12-20T00:00:00', allDay: true, recurring: false } },
          { table: 'lists', id: 'l9', exists: true },
        ],
        6
      )
    )
    state.runtime = rt
    const m = mount(createElement(HouseholdSharingScreen))
    await settle()
    const page = text(m.host)
    expect(page).toContain('6 changes on this device cannot be shared')
    expect(page).toContain(`"Soccer (new coach)", repeating from ${new Date('2026-12-16T17:00:00').toISOString()}`)
    expect(page).toContain('A family member')
    expect(page).toContain('"Fair", Sunday 20 December')
    // The first three are named; the fourth and the two status does not name are counted.
    expect(page).not.toContain('A list')
    expect(page).toContain('And 3 other changes that cannot be shared.')
    const opens = Array.from(m.host.querySelectorAll('[role="button"]'))
      .map((b) => b.getAttribute('aria-label'))
      .filter((l) => l?.startsWith('Open '))
    expect(opens).toEqual([`Open "Soccer (new coach)", repeating from ${new Date('2026-12-16T17:00:00').toISOString()}`, 'Open "Fair", Sunday 20 December'])
    await press(m.host, opens[0]!)
    expect(state.pushed).toEqual(['/event/ev%201'])
    m.unmount()
  })

  it('a status that names no held-back record (written by an older build): only the count, no "other" line', async () => {
    const rt = fakeRuntime()
    rt.setView(heldBackView([], 1))
    state.runtime = rt
    const m = mount(createElement(HouseholdSharingScreen))
    await settle()
    expect(text(m.host)).toContain('1 change on this device cannot be shared')
    expect(text(m.host)).not.toContain('other change')
    m.unmount()
  })

  it('a held-back row no longer on this device is named but not opened; nothing is named while sync is off', async () => {
    const rt = fakeRuntime()
    rt.setView(heldBackView([{ table: 'events', id: 'gone', exists: false }]))
    state.runtime = rt
    const m = mount(createElement(HouseholdSharingScreen))
    await settle()
    expect(text(m.host)).toContain('An event')
    expect(Array.from(m.host.querySelectorAll('[role="button"]')).some((b) => b.getAttribute('aria-label')?.startsWith('Open '))).toBe(false)
    act(() => rt.setView({ ...heldBackView([{ table: 'events', id: 'gone', exists: false }]), enabled: false }))
    await settle()
    expect(text(m.host)).not.toContain('An event')
    m.unmount()
  })
})

describe('Settings, Household sharing: photos and videos (phase 5, #281)', () => {
  const ON = {
    ...OFF_VIEW,
    enabled: true,
    pending: 0,
    zone: { scope: 'shared', zoneName: 'household', ownerName: '_owner' },
    status: { ...OFF_VIEW.status, lastSuccessAt: '2026-12-22T10:00:00.000Z' },
  }
  const toggle = (host: HTMLElement) => host.querySelector<HTMLElement>(`[role="switch"][aria-label="${copy.INCLUDE_FILES_LABEL}"]`)

  beforeEach(() => {
    state.includeFiles = true
    state.includeWrites = []
    state.files = { uploading: 0, downloading: 0, tooLarge: 0 }
  })

  it('with sharing on: Include photos and videos, on by default, with the iCloud storage note; turning it off keeps this device\'s files here', async () => {
    const rt = fakeRuntime()
    rt.setView(ON)
    state.runtime = rt
    state.files = { uploading: 2, downloading: 3, tooLarge: 1 }
    const m = mount(createElement(HouseholdSharingScreen))
    await settle()
    expect(text(m.host)).toContain('Photos and videos')
    expect(text(m.host)).toContain(copy.INCLUDE_FILES_NOTE)
    expect(copy.INCLUDE_FILES_NOTE).toContain("count against the owner's iCloud storage")
    expect(toggle(m.host)?.getAttribute('aria-checked')).toBe('true')
    expect(text(m.host)).toContain('2 files on this device are waiting to be shared.')
    expect(text(m.host)).toContain('3 files are not on this device yet.')
    expect(text(m.host)).toContain('1 file is too large to share (over 100 MB): it stays on the device that has it.')
    await act(async () => toggle(m.host)!.click())
    await settle()
    expect(state.includeWrites).toEqual([false])
    expect(toggle(m.host)?.getAttribute('aria-checked')).toBe('false')
    expect(text(m.host)).toContain('2 files on this device are not shared (Include photos and videos is off).')
    m.unmount()
  })

  it('with sharing off there is no photo setting', async () => {
    const rt = fakeRuntime()
    state.runtime = rt
    const m = mount(createElement(HouseholdSharingScreen))
    await settle()
    expect(toggle(m.host)).toBeNull()
    expect(text(m.host)).not.toContain(copy.INCLUDE_FILES_NOTE)
    m.unmount()
  })
})

describe('Settings, Household sharing: a full iCloud account (#461)', () => {
  const ON = { ...OFF_VIEW, enabled: true, pending: 0, zone: { scope: 'private', zoneName: 'household', ownerName: 'owner' } }
  const paused = { ...ON, status: { ...OFF_VIEW.status, paused: 'quota', lastError: 'quotaExceeded' } }
  const shown = async (view: Record<string, unknown>) => {
    const rt = fakeRuntime()
    rt.setView(view)
    state.runtime = rt
    const m = mount(createElement(HouseholdSharingScreen))
    await settle()
    const out = text(m.host)
    m.unmount()
    return out
  }
  beforeEach(() => {
    state.includeFiles = true
    state.sizeReads = 0
  })
  /** The screen, then the same view read again a few times, as the poll of a run does. */
  const polled = async (view: Record<string, unknown>) => {
    const rt = fakeRuntime()
    rt.setView(view)
    state.runtime = rt
    const m = mount(createElement(HouseholdSharingScreen))
    await settle()
    for (let i = 0; i < 4; i++) {
      await act(async () => rt.setView({ ...view }))
      await settle()
    }
    return { rt, m }
  }
  const upload = { mode: 'first', high: 1, table: null, afterId: null }

  it('reads the size of the photos never during an upload, and once while it is shown', async () => {
    for (const status of [paused.status, { ...OFF_VIEW.status, lastError: 'quotaExceeded' }]) {
      const during = await polled({ ...ON, upload, status })
      during.m.unmount()
    }
    expect(state.sizeReads).toBe(0)

    const { rt, m } = await polled(paused)
    expect(text(m.host)).toContain('The photos and videos on this device take 1234 B; those already shared stay in iCloud.')
    expect(state.sizeReads).toBe(1)
    // A run hides the words; when it ends still full, that is the next time they are shown.
    await act(async () => rt.setView({ ...paused, running: true }))
    await settle()
    expect(state.sizeReads).toBe(1)
    m.unmount()
  })

  it('does not say full while a run goes on: Syncing, or the upload\u2019s progress and no line under it', async () => {
    const syncing = await shown({ ...paused, running: true })
    expect(syncing).toContain('Syncing...')
    expect(syncing).not.toContain('iCloud storage is full')
    for (const status of [paused.status, { ...OFF_VIEW.status, lastError: 'quotaExceeded' }]) {
      const uploading = await shown({ ...ON, running: true, upload, status })
      expect(uploading).toContain('Uploading the household to iCloud (part')
      expect(uploading).not.toContain('iCloud storage is full')
    }
  })

  const turnOnFailing = async (code: 'quotaExceeded' | 'permissionFailure') => {
    state.alerts = []
    state.runtime = fakeRuntime({
      turnOn: async () => {
        throw new SyncTransportError(code)
      },
    })
    const m = mount(createElement(HouseholdSharingScreen))
    await settle()
    await press(m.host, 'Turn on')
    m.unmount()
    return state.alerts.at(-1)
  }

  it('a Turn on that fails says why: full storage, or a refused permission by its code', async () => {
    expect(await turnOnFailing('quotaExceeded')).toMatchObject({
      title: 'Household sharing',
      message: 'iCloud storage is full. Free up space or get more iCloud storage, then try again.',
    })
    expect((await turnOnFailing('permissionFailure'))?.message).toBe('iCloud could not do this (permissionFailure). Try again.')
  })

  it('the people that cannot be read say why, in the owner\u2019s words', async () => {
    for (const [code, message] of [
      ['quotaExceeded', 'iCloud storage is full. Free up space or get more iCloud storage, then try again.'],
      ['permissionFailure', 'iCloud could not do this (permissionFailure). Try again.'],
    ]) {
      state.runtime = fakeRuntime({
        people: async () => {
          throw new SharingError(code)
        },
      })
      ;(state.runtime as ReturnType<typeof fakeRuntime>).setView(ON)
      const m = mount(createElement(HouseholdSharingScreen))
      await settle()
      expect(text(m.host)).toContain(message)
      m.unmount()
    }
  })

  it('offers to turn off photos, with their size, only while that is on', async () => {
    const on = await shown(paused)
    expect(on).toContain('or turn off Include photos and videos, then Sync now.')
    expect(on).toContain('The photos and videos on this device take 1234 B; those already shared stay in iCloud.')
    state.includeFiles = false
    const off = await shown(paused)
    expect(off).toContain('iCloud storage is full. Free up space or get more iCloud storage, then Sync now.')
    expect(off).not.toContain('turn off Include photos')
    expect(off).not.toContain('take 1234 B')
  })

  it('during an upload says only to make room, under the upload line, never the code', async () => {
    const upload = await shown({ ...ON, upload: { mode: 'first', high: 1, table: null, afterId: null }, status: { ...OFF_VIEW.status, lastError: 'quotaExceeded' } })
    expect(upload).toContain('Uploading the household to iCloud (part')
    expect(upload).toContain('iCloud storage is full. Free up space or get more iCloud storage, then Sync now. Changes stay on this device.')
    expect(upload).not.toContain('turn off Include photos')
    expect(upload).not.toContain('take 1234 B')
    expect(upload).not.toContain('quotaExceeded')
  })
})
