// @vitest-environment jsdom
/**
 * "Use the household in my iCloud" on screen (components/sync/HouseholdJoinHost.tsx;
 * docs/specs/household-sync.md 7.5; #479): the welcome screen's entry, what each answer of the
 * look-up shows and offers, that nothing joins before the yes and a second tap does nothing, the
 * warning, the backup and the PIN on a device with a household, and the button under "This is
 * your household". The look-up itself is tested in lib/sync/welcome-icloud.test.ts.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, createElement, type ReactNode } from 'react'
import { mount } from '../testing/mount'

type Member = { id: string; name: string; role: string; color: string }

const state = vi.hoisted(() => ({
  runtime: null as unknown,
  pushed: [] as string[],
  replaced: [] as string[],
  admin: [] as string[],
  adminAnswer: true,
  kept: null as string | null,
  household: null as { id: string; name: string; timezone: string } | null,
  members: [] as Member[],
  onboardingComplete: false,
  currentMember: null as Member | null,
  chosen: [] as string[],
  refreshes: 0,
  created: [] as Record<string, unknown>[],
  appListeners: [] as ((s: string) => void)[],
  announced: [] as string[],
  restore: null as Promise<null> | null,
}))

vi.mock('react-native', async () => {
  const { reactNativeMock } = await import('../testing/rn-dom-mock')
  return {
    ...reactNativeMock,
    ActivityIndicator: () => null,
    Keyboard: { addListener: () => ({ remove: () => {} }), dismiss: () => {} },
    AppState: {
      currentState: 'active',
      addEventListener: (_e: string, fn: (s: string) => void) => {
        state.appListeners.push(fn)
        return { remove: () => void (state.appListeners = state.appListeners.filter((f) => f !== fn)) }
      },
    },
    AccessibilityInfo: { ...reactNativeMock.AccessibilityInfo, announceForAccessibility: (t: string) => void state.announced.push(t) },
    useWindowDimensions: () => ({ width: 800, height: 1000 }),
    findNodeHandle: () => null,
  }
})
vi.mock('@expo/vector-icons', () => ({ Ionicons: () => null }))
vi.mock('react-native-safe-area-context', () => ({ SafeAreaView: ({ children }: { children?: ReactNode }) => createElement('div', null, children) }))
vi.mock('expo-secure-store', () => ({ getItemAsync: async () => null, setItemAsync: async () => undefined, deleteItemAsync: async () => undefined }))
vi.mock('expo-router', () => ({
  useRouter: () => ({ push: (r: string) => state.pushed.push(r), replace: (r: string) => state.replaced.push(r), back: () => {} }),
}))
vi.mock('../../theme', () => ({
  useAppTheme: () => ({ colors: new Proxy({}, { get: (_t, k) => String(k) }), accent: '#000' }),
  readableOnLoose: () => '#000',
  MIN_TAP_TARGET: 44,
}))
vi.mock('../layout/ScreenContainer', () => ({ useContentStyle: () => ({}) }))
vi.mock('../../hooks/usePresented', () => ({ usePresented: (v: boolean) => v }))
vi.mock('../../lib/after-dismiss', () => ({
  createAfterDismiss: () => {
    let fn: (() => void) | null = null
    return {
      arm: (f: () => void) => {
        fn = f
        // The mock Modal never calls onDismiss: run as soon as the sheet is gone.
        setTimeout(() => {
          const run = fn
          fn = null
          run?.()
        }, 0)
      },
      dismissed: () => undefined,
      cancel: () => void (fn = null),
    }
  },
}))
vi.mock('../../contexts/HouseholdContext', () => ({
  useHousehold: () => ({
    household: state.household,
    members: state.members,
    onboardingComplete: state.onboardingComplete,
    currentMember: state.currentMember,
    memberChosen: false,
    refresh: async () => void state.refreshes++,
    setCurrentMember: async (id: string) => {
      state.chosen.push(id)
      return true
    },
  }),
}))
vi.mock('../../lib/db/client', () => ({
  getDb: async () => ({}),
  getRepos: async () => ({
    members: {
      create: async (input: Record<string, unknown>) => {
        state.created.push(input)
        return { id: 'new-member', ...input }
      },
    },
  }),
}))
vi.mock('../../lib/household/current-member', () => ({ readCurrentMemberId: async () => state.kept }))
vi.mock('../../lib/pin-guard', () => ({
  requireAdminAccess: async (reason: string) => {
    state.admin.push(reason)
    return state.adminAnswer
  },
}))
vi.mock('../backup/restoreFlow', () => ({ runRestoreFlow: async () => state.restore }))
vi.mock('./syncRuntime', async () => ({
  sharingCopy: await import('../../lib/sync/sharing-copy'),
  SharingError: (await import('../../lib/sync/types')).SharingError,
  householdSyncRuntime: () => state.runtime,
}))

const { SharingError } = await import('../../lib/sync/types')
const copy = await import('../../lib/sync/sharing-copy')
const { householdJoin, householdSyncFlags } = await import('./syncStore')
const { HouseholdJoinHost } = await import('./HouseholdJoinHost')
const { default: OnboardingScreen } = await import('../../app/onboarding/index')

const INVITATION = { id: 'i1', title: 'The Doe Home', ownerName: 'Alex Doe', url: 'https://www.icloud.com/share/x', zone: { zoneName: 'household', ownerName: '_o' }, isOwner: false }

const settle = async () => {
  for (let i = 0; i < 8; i++) await act(async () => new Promise((r) => setTimeout(r, 0)))
}
const text = (host: HTMLElement) => host.textContent ?? ''
const labels = (host: HTMLElement) => Array.from(host.querySelectorAll('[role="button"]')).map((b) => b.getAttribute('aria-label'))
const press = async (host: HTMLElement, label: string) => {
  const b = Array.from(host.querySelectorAll<HTMLElement>('[role="button"]')).find((el) => el.getAttribute('aria-label') === label)
  if (!b) throw new Error(`no button "${label}" in [${labels(host).join(', ')}]`)
  await act(async () => b.click())
  await settle()
}
const ZONE = { zoneName: 'household', ownerName: '_me' }
const FRESH = { pending: 0, sameHousehold: false, albums: 0, photos: 0, hasHousehold: false }
const FOUND = { kind: 'found', zone: ZONE, householdId: 'h1', name: 'The Doe Home', impact: FRESH }

/** The runtime as the sheet uses it: what the next look-up and the next join answer, and what was called. */
function fakeRuntime(look: unknown) {
  const calls: string[] = []
  /** The look-up's last answer: what the question on screen is about. */
  let asked: { impact?: { hasHousehold?: boolean } } | null = null
  const rt = {
    calls,
    look,
    join: { kind: 'joined', quarantined: 0 } as unknown,
    lookInICloud: async () => {
      calls.push('look')
      if (rt.look instanceof Error) throw rt.look
      asked = (await rt.look) as typeof asked
      return asked
    },
    useHouseholdInICloud: async (zone: unknown, householdId: string, opts?: unknown) => {
      calls.push(`join:${householdId}`)
      expect(zone).toEqual(ZONE)
      // Never the take-over of a stopped upload (7.2): that writes to iCloud. And the join is told
      // when the question said that there is no household here.
      expect(opts).toEqual(asked?.impact?.hasHousehold === false ? { expectNoHousehold: true } : {})
      if (rt.join instanceof Error) throw rt.join
      return rt.join
    },
    previewInvitation: async () => ({ kind: 'own_household' }),
    dismissInvitation: () => {
      calls.push('dismiss')
      householdJoin.forget()
    },
  }
  state.runtime = rt
  return rt
}
type Rt = ReturnType<typeof fakeRuntime>

async function open(look: unknown): Promise<{ rt: Rt; host: HTMLElement; m: ReturnType<typeof mount> }> {
  const rt = fakeRuntime(look)
  const m = mount(createElement(HouseholdJoinHost))
  act(() => householdJoin.openICloud())
  await settle()
  return { rt, host: m.host, m }
}

const CLOSED = { invitation: null, open: false, paste: false }

beforeEach(() => {
  state.runtime = null
  state.pushed = []
  state.replaced = []
  state.admin = []
  state.adminAnswer = true
  state.kept = null
  state.household = null
  state.members = []
  state.onboardingComplete = false
  state.currentMember = null
  state.chosen = []
  state.refreshes = 0
  state.created = []
  state.appListeners = []
  state.announced = []
  state.restore = null
})
afterEach(() => {
  householdJoin.reset()
  householdSyncFlags.reset()
  document.body.innerHTML = ''
})

describe('the welcome screen', () => {
  it('offers it next to Join a household, only in a build with household sync; it opens the sheet and touches nothing else', async () => {
    const m = mount(createElement(OnboardingScreen))
    await settle()
    expect(labels(m.host)).not.toContain(copy.USE_MY_ICLOUD)
    act(() => householdSyncFlags.set({ available: true, enabled: false }))
    await settle()
    expect(labels(m.host)).toContain('Join a household')
    await press(m.host, copy.USE_MY_ICLOUD)
    expect(householdJoin.get()).toEqual({ invitation: null, open: true, paste: false, icloud: true })
    m.unmount()
  })
})

describe('while a restore runs on the welcome screen', () => {
  it('Join a household and Use the household in my iCloud are disabled, and work again after it', async () => {
    let end: (v: null) => void = () => undefined
    state.restore = new Promise((r) => (end = r))
    const m = mount(createElement(OnboardingScreen))
    act(() => householdSyncFlags.set({ available: true, enabled: false }))
    await settle()
    const disabled = (label: string) => m.host.querySelector(`[aria-label="${label}"]`)?.getAttribute('aria-disabled')
    await press(m.host, 'Restore from a backup')
    for (const label of ['Join a household', copy.USE_MY_ICLOUD]) {
      expect(disabled(label), label).toBe('true')
      await act(async () => m.host.querySelector<HTMLElement>(`[aria-label="${label}"]`)!.click())
    }
    expect(householdJoin.get()).toEqual(CLOSED)
    await act(async () => end(null))
    await settle()
    for (const label of ['Join a household', copy.USE_MY_ICLOUD]) expect(disabled(label), label).not.toBe('true')
    m.unmount()
  })
})

describe('a device with no household', () => {
  it('looks, asks once with the name, and joins only after the yes; then Who are you?', async () => {
    let answer: (v: unknown) => void = () => undefined
    const { rt, host, m } = await open(new Promise((r) => (answer = r)))
    expect(text(host)).toContain(copy.LOOKING_IN_ICLOUD)
    expect(labels(host)).toEqual(['Cancel'])
    await act(async () => answer(FOUND))
    await settle()
    expect(text(host)).toContain('Use The Doe Home?')
    // Nothing here to back up or to replace.
    expect(labels(host)).toEqual([copy.USE_ICLOUD_HOUSEHOLD, 'Cancel'])
    expect(text(host)).not.toMatch(/replace/i)
    expect(rt.calls).toEqual(['look'])
    expect(state.announced).toEqual([copy.LOOKING_IN_ICLOUD, 'Use The Doe Home?'])

    state.household = { id: 'h1', name: 'The Doe Home', timezone: 'UTC' }
    state.members = [{ id: 'm1', name: 'Alex', role: 'admin', color: '#f00' }]
    await press(host, copy.USE_ICLOUD_HOUSEHOLD)
    expect(rt.calls).toEqual(['look', 'join:h1'])
    expect(state.admin).toEqual([])
    expect(state.refreshes).toBe(1)
    m.rerender(createElement(HouseholdJoinHost))
    expect(text(host)).toContain('Who are you?')
    expect(state.announced).toContain('Joining The Doe Home')
    await press(host, 'Choose Alex')
    expect(state.chosen).toEqual(['m1'])
    expect(householdJoin.get()).toEqual(CLOSED)
    m.unmount()
  })

  it('asks without the name when it could not be read', async () => {
    const { host, m } = await open({ ...FOUND, name: null })
    expect(text(host)).toContain('Use the household in iCloud?')
    m.unmount()
  })

  it('a second tap on the yes does nothing', async () => {
    const { rt, host, m } = await open(FOUND)
    rt.join = new Promise(() => undefined)
    const yes = Array.from(host.querySelectorAll<HTMLElement>('[role="button"]')).find((b) => b.getAttribute('aria-label') === copy.USE_ICLOUD_HOUSEHOLD)!
    await act(async () => {
      yes.click()
      yes.click()
    })
    await settle()
    expect(rt.calls).toEqual(['look', 'join:h1'])
    m.unmount()
  })

  it('Cancel while it looks closes the sheet; the late answer changes nothing, and the next opening starts over', async () => {
    let answer: (v: unknown) => void = () => undefined
    const { rt, host, m } = await open(new Promise((r) => (answer = r)))
    await press(host, 'Cancel')
    expect(householdJoin.get()).toEqual(CLOSED)
    rt.look = new Promise(() => undefined)
    act(() => householdJoin.openICloud())
    answer(FOUND)
    await settle()
    expect(text(host)).toContain(copy.LOOKING_IN_ICLOUD)
    expect(text(host)).not.toContain('The Doe Home')
    // Not an invitation: nothing is dismissed.
    expect(rt.calls).toEqual(['look', 'look'])
    m.unmount()
  })

  it('not found: says so, and offers a new household, an invitation, or another look', async () => {
    const { rt, host, m } = await open({ kind: 'not_found' })
    expect(text(host)).toContain('No household in your iCloud')
    expect(labels(host)).toEqual(['Set up a new household', 'Look again', 'Paste an invitation'])
    rt.look = FOUND
    await press(host, 'Look again')
    expect(text(host)).toContain('Use The Doe Home?')
    await press(host, 'Cancel')

    rt.look = { kind: 'not_found' }
    act(() => householdJoin.openICloud())
    await settle()
    await press(host, 'Set up a new household')
    // The welcome screen is under the sheet.
    expect(householdJoin.get()).toEqual(CLOSED)
    act(() => householdJoin.openICloud())
    await settle()
    await press(host, 'Paste an invitation')
    expect(householdJoin.get()).toEqual({ invitation: null, open: true, paste: true })
    expect(rt.calls.filter((c) => c !== 'look')).toEqual([])
    m.unmount()
  })

  it('not found, but another parent shares a household with this account: the invitation is what is missing', async () => {
    const { host, m } = await open({ kind: 'not_found', shared: true })
    expect(text(host)).toContain('open the invitation again on this device')
    expect(labels(host)).toEqual(['Set up a new household', 'Look again', 'Paste an invitation'])
    m.unmount()
  })

  it('an upload that has not finished, or stopped: what to do when the other device is gone, and Set up a new household', async () => {
    const { host, m } = await open({ kind: 'not_ready' })
    expect(text(host)).toContain(copy.joinMessage({ kind: 'not_ready' })!.message)
    expect(text(host)).toContain('If the device that was uploading it is gone, set up a new household here. Then Settings, Household sharing offers what to do with the one in iCloud.')
    expect(labels(host)).toEqual(['Look again', 'Set up a new household'])
    await press(host, 'Set up a new household')
    expect(householdJoin.get()).toEqual(CLOSED)
    m.unmount()
  })

  it('a failure that comes after Cancel is not shown, not said, and not there on the next opening', async () => {
    let fail: (e: unknown) => void = () => undefined
    const { rt, host, m } = await open(new Promise((_r, reject) => (fail = reject)))
    await press(host, 'Cancel')
    rt.look = new Promise(() => undefined)
    act(() => householdJoin.openICloud())
    await act(async () => fail(new SharingError('networkUnavailable')))
    await settle()
    expect(text(host)).toContain(copy.LOOKING_IN_ICLOUD)
    expect(text(host)).not.toContain(copy.LOOK_FAILED_TITLE)
    expect(state.announced).not.toContain(copy.LOOK_FAILED_TITLE)
    m.unmount()
  })

  it('a household appeared here since the question: said in its own words, nothing joined, and the full question with the PIN follows', async () => {
    const { rt, host, m } = await open(FOUND)
    rt.join = { kind: 'household_here' }
    // What a restore that finished meanwhile left.
    state.onboardingComplete = true
    const impact = { pending: 2, sameHousehold: false, albums: 1, photos: 3, hasHousehold: true }
    const yes = press(host, copy.USE_ICLOUD_HOUSEHOLD)
    rt.look = { ...FOUND, impact }
    await yes
    expect(state.refreshes).toBe(1)
    const said = copy.joinMessage({ kind: 'household_here' })!
    expect(text(host)).toContain(said.title)
    expect(text(host)).toContain(said.message)
    expect(text(host)).toContain(copy.joinQuestion(impact).message)
    expect(labels(host)).toEqual([copy.USE_ICLOUD_HOUSEHOLD, 'Back up first, with photos', 'Cancel'])
    expect(rt.calls).toEqual(['look', 'join:h1', 'look'])
    expect(state.admin).toEqual([])
    // VoiceOver: why, then the question.
    expect(state.announced.at(-1)).toBe(`${said.title}. ${said.message} ${copy.joinQuestion(impact).title}`)

    rt.join = { kind: 'joined', quarantined: 0 }
    await press(host, copy.USE_ICLOUD_HOUSEHOLD)
    expect(state.admin).toEqual([copy.USE_ICLOUD_HOUSEHOLD])
    m.unmount()
  })

  it('an old error is not on the paste screen, whichever way it opens', async () => {
    const { rt, host, m } = await open(FOUND)
    rt.join = { kind: 'changed' }
    rt.look = { kind: 'not_found' }
    await press(host, copy.USE_ICLOUD_HOUSEHOLD)
    expect(text(host)).toContain(copy.ICLOUD_HOUSEHOLD_CHANGED)
    await press(host, 'Paste an invitation')
    expect(text(host)).toContain('Paste the invitation link')
    expect(text(host)).not.toContain(copy.ICLOUD_HOUSEHOLD_CHANGED)
    m.unmount()
  })

  it.each([
    ['the first upload has not finished, or stopped', { kind: 'not_ready' }, copy.joinMessage({ kind: 'not_ready' })!, ['Look again', 'Set up a new household']],
    ['a newer version of the app', { kind: 'update_required' }, copy.joinMessage({ kind: 'update_required' })!, ['OK']],
    ['no iCloud account', { kind: 'no_account', status: 'noAccount' }, copy.turnOnMessage({ kind: 'no_account', status: 'noAccount' })!, ['Look again', 'Cancel']],
    ['no network', new SharingError('networkUnavailable'), { title: copy.LOOK_FAILED_TITLE, message: copy.sharingErrorText('networkUnavailable') }, ['Look again', 'Cancel']],
  ])('%s: the existing text, and nothing to join', async (_name, look, message, buttons) => {
    const { rt, host, m } = await open(look)
    expect(text(host)).toContain(message.title)
    expect(text(host)).toContain(message.message)
    expect(labels(host)).toEqual(buttons)
    expect(rt.calls).toEqual(['look'])
    m.unmount()
  })

  it('the join stops: the reason is shown under the question, which stays', async () => {
    const { rt, host, m } = await open(FOUND)
    rt.join = new SharingError('networkUnavailable')
    await press(host, copy.USE_ICLOUD_HOUSEHOLD)
    expect(text(host)).toContain(copy.sharingErrorText('networkUnavailable'))
    expect(state.announced.at(-1)).toBe(copy.sharingErrorText('networkUnavailable'))
    rt.join = { kind: 'not_ready' }
    await press(host, copy.USE_ICLOUD_HOUSEHOLD)
    expect(state.announced.at(-1)).toContain('Not ready yet')
    expect(text(host)).toContain('Not ready yet')
    expect(text(host)).not.toContain(copy.sharingErrorText('networkUnavailable'))
    expect(labels(host)).toEqual([copy.USE_ICLOUD_HOUSEHOLD, 'Cancel'])
    // The guard against a second tap let the next try through.
    rt.join = { kind: 'joined', quarantined: 0 }
    await press(host, copy.USE_ICLOUD_HOUSEHOLD)
    expect(text(host)).toContain('Who are you?')
    m.unmount()
  })

  it('another household is there by then: looks again, says why, and asks about the new one; a deleted one is not found', async () => {
    const { rt, host, m } = await open(FOUND)
    rt.join = { kind: 'changed' }
    rt.look = { ...FOUND, householdId: 'h2', name: 'New Home' }
    await press(host, copy.USE_ICLOUD_HOUSEHOLD)
    expect(text(host)).toContain('Use New Home?')
    expect(text(host)).toContain(copy.ICLOUD_HOUSEHOLD_CHANGED)
    expect(state.announced.at(-1)).toBe(`${copy.ICLOUD_HOUSEHOLD_CHANGED} Use New Home?`)
    expect(rt.calls).toEqual(['look', 'join:h1', 'look'])

    rt.join = new SharingError('zoneNotFound')
    rt.look = { kind: 'not_found' }
    await press(host, copy.USE_ICLOUD_HOUSEHOLD)
    expect(text(host)).toContain('No household in your iCloud')
    expect(rt.calls).toEqual(['look', 'join:h1', 'look', 'join:h2', 'look'])
    m.unmount()
  })
})

describe('a device with a household of its own', () => {
  const impact = { pending: 2, sameHousehold: false, albums: 1, photos: 3, hasHousehold: true }
  beforeEach(() => {
    state.onboardingComplete = true
    state.household = { id: 'hp', name: 'Phone home', timezone: 'UTC' }
    state.currentMember = { id: 'mp', name: 'Me', role: 'admin', color: '#00f' }
  })

  it('"This is your household" leads to the question of Settings: what is removed, the backup, and the PIN before anything happens', async () => {
    const rt = fakeRuntime({ ...FOUND, impact })
    const m = mount(createElement(HouseholdJoinHost))
    act(() => householdJoin.offer(INVITATION))
    await settle()
    expect(text(m.host)).toContain('This is your household')
    expect(labels(m.host)).toEqual([copy.USE_MY_ICLOUD, 'OK'])
    expect(rt.calls).toEqual(['dismiss'])

    await press(m.host, copy.USE_MY_ICLOUD)
    const q = copy.joinQuestion(impact)
    expect(text(m.host)).toContain(q.title)
    expect(text(m.host)).toContain(q.message)
    expect(labels(m.host)).toEqual([copy.USE_ICLOUD_HOUSEHOLD, 'Back up first, with photos', 'Cancel'])

    state.adminAnswer = false
    await press(m.host, copy.USE_ICLOUD_HOUSEHOLD)
    expect(state.admin).toEqual([copy.USE_ICLOUD_HOUSEHOLD])
    expect(text(m.host)).toContain(copy.JOIN_NOT_ALLOWED)
    expect(state.announced.at(-1)).toBe(copy.JOIN_NOT_ALLOWED)
    expect(rt.calls).toEqual(['dismiss', 'look'])

    state.adminAnswer = true
    state.kept = 'mp'
    await press(m.host, copy.USE_ICLOUD_HOUSEHOLD)
    expect(rt.calls).toEqual(['dismiss', 'look', 'join:h1'])
    // This device's profile is a member of the household: nothing to ask.
    expect(householdJoin.get()).toEqual(CLOSED)
    m.unmount()
  })

  it('in the wizard (a household, but setting up is not finished) there is no backup button, and no text that sends the person to it', async () => {
    state.onboardingComplete = false
    const { rt, host, m } = await open({ ...FOUND, impact })
    expect(labels(host)).toEqual([copy.USE_ICLOUD_HOUSEHOLD, 'Cancel'])
    expect(text(host)).toContain('2 changes on this device have not reached iCloud and will be lost.')
    expect(text(host)).not.toMatch(/back up first/i)
    await press(host, 'Cancel')
    rt.previewInvitation = (async () => ({ kind: 'ask', impact })) as never
    act(() => householdJoin.offer(INVITATION))
    await settle()
    expect(labels(host)).toEqual(['Join', 'Cancel'])
    expect(text(host)).toContain('1 photo album and 3 photos and videos')
    expect(text(host)).not.toMatch(/back up first/i)
    m.unmount()
  })

  it('the button is only under the own household: another answer to an invitation has OK alone', async () => {
    const rt = fakeRuntime(FOUND)
    rt.previewInvitation = async () => ({ kind: 'not_household' })
    const m = mount(createElement(HouseholdJoinHost))
    act(() => householdJoin.offer(INVITATION))
    await settle()
    expect(text(m.host)).toContain('Not a household invitation')
    expect(labels(m.host)).toEqual(['OK'])
    m.unmount()
  })

  it('Back up first opens Backup & Restore with photos and joins nothing', async () => {
    const { rt, host, m } = await open({ ...FOUND, impact })
    await press(host, 'Back up first, with photos')
    expect(state.pushed).toEqual(['/settings/data?includePhotos=1'])
    expect(householdJoin.get()).toEqual(CLOSED)
    expect(rt.calls).toEqual(['look'])
    m.unmount()
  })

  it('not found: no offer to set up another household; a device that syncs already is told so', async () => {
    const { rt, host, m } = await open({ kind: 'not_found' })
    expect(labels(host)).toEqual(['Look again', 'Paste an invitation', 'Cancel'])
    await press(host, 'Cancel')
    rt.look = { kind: 'already_joined' }
    act(() => householdJoin.openICloud())
    await settle()
    expect(text(host)).toContain(copy.invitationMessage({ kind: 'already_joined' })!.title)
    // It may be paused: nothing here says that it syncs now.
    expect(text(host)).toContain('This device is already in this household. Settings, Household sharing shows its status.')
    await press(host, 'OK')
    expect(householdJoin.get()).toEqual(CLOSED)
    m.unmount()
  })
})

describe('another parent\'s invitation (the same race)', () => {
  const FRESH_ASK = { kind: 'ask', impact: FRESH }
  it('the question said there is no household here: the join is told; one that appeared is said, and the question with the backup and the PIN follows', async () => {
    const rt = fakeRuntime(FOUND)
    const impact = { pending: 2, sameHousehold: false, albums: 0, photos: 0, hasHousehold: true, waiting: ['c1'] }
    let answer: unknown = { kind: 'household_here' }
    const opts: unknown[] = []
    let preview: unknown = FRESH_ASK
    Object.assign(rt, {
      previewInvitation: async () => preview,
      joinInvitation: async (_inv: unknown, o: unknown) => {
        opts.push(o)
        return answer
      },
    })
    const m = mount(createElement(HouseholdJoinHost))
    act(() => householdJoin.offer(INVITATION))
    await settle()
    state.onboardingComplete = true
    const yes = press(m.host, 'Join')
    preview = { kind: 'ask', impact }
    await yes
    const said = copy.joinMessage({ kind: 'household_here' })!
    expect(opts).toEqual([{ expectNoHousehold: true }])
    expect(text(m.host)).toContain(said.message)
    expect(text(m.host)).toContain('This device\'s own household goes.')
    expect(labels(m.host)).toEqual(['Join', 'Back up first', 'Cancel'])
    expect(state.announced.at(-1)).toBe(`${said.title}. ${said.message}`)
    expect(state.admin).toEqual([])

    answer = { kind: 'not_ready' }
    await press(m.host, 'Join')
    expect(state.admin).toEqual(['Join a household'])
    // Asked with the household that is here: that is not expected any more. The commands from Siri of the new question go with it.
    expect(opts).toEqual([{ expectNoHousehold: true }, { waiting: ['c1'] }])
    expect(state.announced.at(-1)).toContain('Not ready yet')
    m.unmount()
  })
})
