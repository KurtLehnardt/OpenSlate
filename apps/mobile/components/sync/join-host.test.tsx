// @vitest-environment jsdom
/**
 * The join sheet (components/sync/HouseholdJoinHost.tsx; docs/specs/household-sync.md
 * 7.4; phase 4, #280), rendered: the question names the household and the owner as
 * iCloud names them, nothing is accepted before Join, a device with a household is
 * offered Back up first and asked for its PIN, "Who are you?" picks or adds a profile,
 * the paste-link field resolves a link or says why not, and the welcome screen of a
 * fresh install opens it (Join a household) only in a build with household sync.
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
vi.mock('../../lib/household/current-member', () => ({
  readCurrentMemberId: async () => state.kept,
  setCurrentMemberId: async (_d: unknown, id: string) => {
    state.chosen.push(id)
    return true
  },
}))
vi.mock('../../lib/pin-guard', () => ({
  requireAdminAccess: async (reason: string) => {
    state.admin.push(reason)
    return state.adminAnswer
  },
}))
vi.mock('../backup/restoreFlow', () => ({ runRestoreFlow: async () => null }))
vi.mock('./syncRuntime', async () => ({
  sharingCopy: await import('../../lib/sync/sharing-copy'),
  SharingError: (await import('../../lib/sync/types')).SharingError,
  householdSyncRuntime: () => state.runtime,
}))

const { SharingError } = await import('../../lib/sync/types')
const { householdJoin, householdSyncFlags, REOPEN_DELAY_MS } = await import('./syncStore')
const { HouseholdJoinHost } = await import('./HouseholdJoinHost')
const { default: OnboardingScreen } = await import('../../app/onboarding/index')

const INVITATION = { id: 'i1', title: 'The Doe Home', ownerName: 'Alex Doe', url: 'https://www.icloud.com/share/x', zone: { zoneName: 'household', ownerName: '_o' }, isOwner: false }

const settle = async () => {
  for (let i = 0; i < 8; i++) await act(async () => new Promise((r) => setTimeout(r, 0)))
}
const reopened = async () => {
  await act(async () => new Promise((r) => setTimeout(r, REOPEN_DELAY_MS + 20)))
  await settle()
}
const text = (host: HTMLElement) => host.textContent ?? ''
const labels = (host: HTMLElement) => Array.from(host.querySelectorAll('[role="button"]')).map((b) => b.getAttribute('aria-label'))
const press = async (host: HTMLElement, label: string) => {
  const b = Array.from(host.querySelectorAll<HTMLElement>('[role="button"]')).find((el) => el.getAttribute('aria-label') === label)
  if (!b) throw new Error(`no button "${label}" in [${labels(host).join(', ')}]`)
  await act(async () => b.click())
  await settle()
}
const type = async (host: HTMLElement, label: string, value: string) => {
  const input = host.querySelector<HTMLInputElement>(`input[aria-label="${label}"]`)
  if (!input) throw new Error(`no field "${label}"`)
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!
  await act(async () => {
    setter.call(input, value)
    input.dispatchEvent(new Event('input', { bubbles: true }))
  })
}

function fakeRuntime(over: Record<string, unknown> = {}) {
  const calls: string[] = []
  const rt = {
    calls,
    impact: { pending: 0, sameHousehold: false, albums: 0, photos: 0, hasHousehold: false },
    joinResult: { kind: 'joined', quarantined: 0 } as Record<string, unknown>,
    joinPreview: async () => rt.impact,
    preview: null as Record<string, unknown> | Error | null,
    /** Previews read (counted apart: one per showing of an invitation). */
    previews: 0,
    previewInvitation: async () => {
      rt.previews++
      if (rt.preview instanceof Error) throw rt.preview
      return rt.preview ?? { kind: 'ask', impact: rt.impact }
    },
    /** The automatic re-accept (onlyRejoin) is logged as rejoin, the confirmed join as join. */
    joinInvitation: async (inv: { id: string }, opts: { onlyRejoin?: boolean } = {}) => {
      calls.push(`${opts.onlyRejoin ? 'rejoin' : 'join'}:${inv.id}`)
      return rt.joinResult
    },
    resolveInvitationLink: async (link: string) => {
      calls.push(`resolve:${link}`)
      if (!link.includes('icloud.com/share/')) throw new SharingError('invalidLink')
      householdJoin.offer(INVITATION)
      return INVITATION
    },
    dismissInvitation: () => {
      calls.push('dismiss')
      householdJoin.forget()
    },
    ...over,
  }
  return rt
}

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
})
afterEach(() => {
  householdJoin.reset()
  householdSyncFlags.reset()
  document.body.innerHTML = ''
})

describe('the join sheet', () => {
  it('renders nothing until an invitation is offered (a build without sync never offers one)', async () => {
    const m = mount(createElement(HouseholdJoinHost))
    await settle()
    expect(m.host.innerHTML).toBe('')
    m.unmount()
  })

  it('a fresh install: the question names the household and the owner; Join accepts only now; then Who are you? with Add me (an admin)', async () => {
    const rt = fakeRuntime()
    state.runtime = rt
    const m = mount(createElement(HouseholdJoinHost))
    act(() => householdJoin.offer(INVITATION))
    await settle()
    expect(text(m.host)).toContain('Join The Doe Home?')
    expect(text(m.host)).toContain('Shared by Alex Doe, as iCloud names the owner.')
    expect(text(m.host)).toContain('come to this device')
    // Nothing to back up on a fresh install, and nothing accepted yet.
    expect(labels(m.host)).toEqual(['Join', 'Cancel'])
    expect(rt.calls).toEqual([])

    // The joined household's members appear after the refresh.
    state.household = { id: 'h1', name: 'The Doe Home', timezone: 'UTC' }
    state.members = [{ id: 'm1', name: 'Alex', role: 'admin', color: '#f00' }]
    await press(m.host, 'Join')
    expect(rt.calls).toEqual(['join:i1'])
    // No PIN on a device that had no household.
    expect(state.admin).toEqual([])
    expect(state.refreshes).toBe(1)
    m.rerender(createElement(HouseholdJoinHost))
    expect(text(m.host)).toContain('Who are you?')
    expect(labels(m.host)).toContain('Choose Alex')

    await type(m.host, 'Your name', 'Sam')
    await press(m.host, 'Add me')
    expect(state.created).toEqual([{ household_id: 'h1', name: 'Sam', color: expect.any(String), role: 'admin' }])
    // Stored directly, then read again: the switcher does not know the new member until the next render.
    expect(state.chosen).toEqual(['new-member'])
    expect(state.refreshes).toBe(2)
    expect(householdJoin.get().open).toBe(false)
    expect(m.host.innerHTML).toBe('')
    m.unmount()
  })

  it('a device with a household: what it loses, Back up first (the invitation waits), and the PIN before joining; a kept profile skips Who are you?', async () => {
    const rt = fakeRuntime()
    rt.impact = { pending: 2, sameHousehold: false, albums: 1, photos: 3, hasHousehold: true }
    state.runtime = rt
    state.onboardingComplete = true
    state.household = { id: 'hp', name: 'Phone home', timezone: 'UTC' }
    state.currentMember = { id: 'mp', name: 'Me', role: 'admin', color: '#00f' }
    const m = mount(createElement(HouseholdJoinHost))
    act(() => householdJoin.offer(INVITATION))
    await settle()
    expect(text(m.host)).toContain('replace what is on this device')
    expect(text(m.host)).toContain('1 photo album and 3 photos and videos')
    expect(text(m.host)).toContain('2 changes on this device have not reached iCloud and will be lost')
    expect(text(m.host)).toContain('The PIN on this device stays.')
    expect(labels(m.host)).toEqual(['Join', 'Back up first, with photos', 'Cancel'])

    await press(m.host, 'Back up first, with photos')
    // Backup & Restore opens with Include photos turned on (#345 round 2).
    expect(state.pushed).toEqual(['/settings/data?includePhotos=1'])
    expect(householdJoin.get()).toMatchObject({ open: false, invitation: INVITATION })
    expect(rt.calls).toEqual([])

    // The PIN is refused: nothing joins, the question is back.
    // The sheet closes and opens again a moment later, so iOS presents it afresh (#335 N2).
    act(() => householdJoin.reopen())
    expect(householdJoin.get().open).toBe(false)
    await reopened()
    state.adminAnswer = false
    await press(m.host, 'Join')
    expect(state.admin).toEqual(['Join a household'])
    expect(rt.calls).toEqual([])
    expect(text(m.host)).toContain('Join The Doe Home?')

    state.adminAnswer = true
    state.kept = 'mp'
    await press(m.host, 'Join')
    expect(rt.calls).toEqual(['join:i1'])
    // Re-joining kept this device's profile: the sheet closes.
    expect(householdJoin.get().open).toBe(false)
    m.unmount()
  })

  it('a join that cannot finish says why and keeps the question; the own household is said and closes on OK', async () => {
    const rt = fakeRuntime()
    rt.joinResult = { kind: 'not_ready' }
    state.runtime = rt
    const m = mount(createElement(HouseholdJoinHost))
    act(() => householdJoin.offer(INVITATION))
    await settle()
    await press(m.host, 'Join')
    expect(text(m.host)).toContain('Not ready yet.')
    expect(labels(m.host)).toEqual(['Join', 'Cancel'])

    rt.joinResult = { kind: 'own_household' }
    await press(m.host, 'Join')
    expect(text(m.host)).toContain('This is your household')
    expect(rt.calls).toEqual(['join:i1', 'join:i1', 'dismiss'])
    await press(m.host, 'OK')
    expect(householdJoin.get()).toEqual({ invitation: null, open: false, paste: false })
    m.unmount()
  })

  it('Cancel forgets the invitation (tapping the link again brings it back)', async () => {
    const rt = fakeRuntime()
    state.runtime = rt
    const m = mount(createElement(HouseholdJoinHost))
    act(() => householdJoin.offer(INVITATION))
    await settle()
    await press(m.host, 'Cancel')
    expect(rt.calls).toEqual(['dismiss'])
    expect(householdJoin.get()).toEqual({ invitation: null, open: false, paste: false })
    m.unmount()
  })

  it('the paste-link field: a pasted link is resolved into the question; anything else says what to paste', async () => {
    const rt = fakeRuntime()
    state.runtime = rt
    const m = mount(createElement(HouseholdJoinHost))
    act(() => householdJoin.openPaste())
    await settle()
    expect(text(m.host)).toContain('Join a household')
    await type(m.host, 'Invitation link', 'see you there')
    await press(m.host, 'Continue')
    expect(text(m.host)).toContain('That is not an iCloud invitation link.')
    await type(m.host, 'Invitation link', 'https://www.icloud.com/share/x')
    await press(m.host, 'Continue')
    expect(rt.calls).toEqual(['resolve:see you there', 'resolve:https://www.icloud.com/share/x'])
    expect(text(m.host)).toContain('Join The Doe Home?')
    m.unmount()
  })
})

describe('the welcome screen (Join a household in onboarding, 7.4 step 1)', () => {
  it('offers Join a household only in a build with household sync, and it opens the join sheet over onboarding', async () => {
    const off = mount(createElement(OnboardingScreen))
    await settle()
    expect(labels(off.host)).toContain('Restore from a backup')
    expect(labels(off.host)).not.toContain('Join a household')
    off.unmount()

    const rt = fakeRuntime()
    state.runtime = rt
    householdSyncFlags.set({ available: true, enabled: false })
    const m = mount(createElement('div', null, createElement(OnboardingScreen), createElement(HouseholdJoinHost)))
    await settle()
    await press(m.host, 'Join a household')
    expect(householdJoin.get()).toEqual({ invitation: null, open: true, paste: true })
    await type(m.host, 'Invitation link', 'Join us: https://www.icloud.com/share/x')
    await press(m.host, 'Continue')
    expect(text(m.host)).toContain('Join The Doe Home?')
    state.household = { id: 'h1', name: 'The Doe Home', timezone: 'UTC' }
    state.members = [{ id: 'm1', name: 'Alex', role: 'admin', color: '#f00' }]
    await press(m.host, 'Join')
    expect(rt.calls).toEqual(['resolve:Join us: https://www.icloud.com/share/x', 'join:i1'])
    m.rerender(createElement('div', null, createElement(OnboardingScreen), createElement(HouseholdJoinHost)))
    await press(m.host, 'Choose Alex')
    expect(state.chosen).toEqual(['m1'])
    expect(householdJoin.get().open).toBe(false)
    m.unmount()
  })
})

describe('the join sheet, review round 1 (#335)', () => {
  it('N3: an invitation for this Apple Account\'s own household is said at once, with no question and no PIN', async () => {
    const rt = fakeRuntime()
    rt.preview = { kind: 'own_household' }
    state.runtime = rt
    state.onboardingComplete = true
    const m = mount(createElement(HouseholdJoinHost))
    act(() => householdJoin.offer({ ...INVITATION, isOwner: true }))
    await settle()
    expect(text(m.host)).toContain('This is your household')
    expect(labels(m.host)).toEqual(['Use the household in my iCloud', 'OK'])
    expect(state.admin).toEqual([])
    expect(rt.calls).toEqual(['dismiss'])
    await press(m.host, 'OK')
    expect(householdJoin.get().open).toBe(false)
    m.unmount()
  })

  it('N3: a household this device already syncs is accepted again at once (iCloud verifies the device), with no question and no PIN', async () => {
    const rt = fakeRuntime()
    rt.preview = { kind: 'already_joined' }
    rt.joinResult = { kind: 'already_joined' }
    state.runtime = rt
    state.onboardingComplete = true
    state.household = { id: 'h1', name: 'The Doe Home', timezone: 'UTC' }
    const m = mount(createElement(HouseholdJoinHost))
    act(() => householdJoin.offer(INVITATION))
    await settle()
    expect(rt.calls).toEqual(['rejoin:i1', 'dismiss'])
    expect(state.admin).toEqual([])
    expect(text(m.host)).toContain('Already in this household')
    expect(text(m.host)).not.toContain('replace what is on this device')
    m.unmount()
  })

  it('N1: sync on with another household is refused before the question', async () => {
    const rt = fakeRuntime()
    rt.preview = { kind: 'sync_on' }
    state.runtime = rt
    const m = mount(createElement(HouseholdJoinHost))
    act(() => householdJoin.offer(INVITATION))
    await settle()
    expect(text(m.host)).toContain('Turn off Household sharing on this device first')
    expect(rt.calls).toEqual(['dismiss'])
    m.unmount()
  })

  it('N7 and N8: a household not finished setting up still asks for the PIN; a refused PIN says so and joins nothing', async () => {
    const rt = fakeRuntime()
    rt.impact = { pending: 0, sameHousehold: false, albums: 0, photos: 0, hasHousehold: true }
    state.runtime = rt
    state.onboardingComplete = false
    state.adminAnswer = false
    const m = mount(createElement(HouseholdJoinHost))
    act(() => householdJoin.offer(INVITATION))
    await settle()
    // Back up first needs the app set up (Backup & Restore is not reachable from the welcome screen).
    expect(labels(m.host)).toEqual(['Join', 'Cancel'])
    await press(m.host, 'Join')
    expect(state.admin).toEqual(['Join a household'])
    expect(rt.calls).toEqual([])
    expect(text(m.host)).toContain('it needs the Security PIN, or an admin profile when no PIN is set')
    m.unmount()
  })

  it('N8: a preview that fails says so and offers Retry, which reads it again', async () => {
    const rt = fakeRuntime()
    rt.preview = new Error('db busy')
    state.runtime = rt
    const m = mount(createElement(HouseholdJoinHost))
    act(() => householdJoin.offer(INVITATION))
    await settle()
    expect(text(m.host)).toContain('could not read what joining would change')
    expect(labels(m.host)).toEqual(['Retry', 'Join', 'Cancel'])
    rt.preview = null
    await press(m.host, 'Retry')
    expect(rt.previews).toBe(2)
    expect(text(m.host)).toContain('Join The Doe Home?')
    expect(labels(m.host)).toEqual(['Join', 'Cancel'])
    m.unmount()
  })

  it('N2: a sheet iOS never presented is offered again when the app comes back; one that was shown is left alone', async () => {
    const rt = fakeRuntime()
    state.runtime = rt
    const m = mount(createElement(HouseholdJoinHost))
    act(() => householdJoin.offer(INVITATION))
    await settle()
    // The mock Modal never calls onShow: as if another modal kept iOS from presenting it.
    expect(state.appListeners).toHaveLength(1)
    act(() => state.appListeners[0]('active'))
    expect(householdJoin.get().open).toBe(false)
    await reopened()
    expect(householdJoin.get().open).toBe(true)
    expect(text(m.host)).toContain('Join The Doe Home?')
    // A second invitation while a question shows closes the sheet and opens it on the new one.
    act(() => householdJoin.offer({ ...INVITATION, id: 'i2', title: 'Other' }))
    expect(householdJoin.get()).toMatchObject({ open: false, invitation: { id: 'i2' } })
    await reopened()
    expect(text(m.host)).toContain('Join Other?')
    // Closed: no listener left.
    await press(m.host, 'Cancel')
    expect(state.appListeners).toHaveLength(0)
    m.unmount()
  })

  it('announces joining and the next step to VoiceOver', async () => {
    const rt = fakeRuntime()
    state.runtime = rt
    const m = mount(createElement(HouseholdJoinHost))
    act(() => householdJoin.offer(INVITATION))
    await settle()
    await press(m.host, 'Join')
    expect(state.announced).toEqual(['Joining The Doe Home', 'Joined. Who are you?'])
    m.unmount()
  })
})

describe('the join sheet, review round 2 (#335)', () => {
  it('B2: the automatic re-accept answers ask_again (removed meanwhile): the question shows, and joining needs Join and the PIN', async () => {
    const rt = fakeRuntime()
    rt.preview = { kind: 'already_joined' }
    rt.impact = { pending: 1, sameHousehold: true, albums: 0, photos: 0, hasHousehold: true }
    rt.joinInvitation = async (inv: { id: string }, opts: { onlyRejoin?: boolean } = {}) => {
      rt.calls.push(`${opts.onlyRejoin ? 'rejoin' : 'join'}:${inv.id}`)
      if (!opts.onlyRejoin) return { kind: 'joined', quarantined: 0 }
      // A run turned sync off: this device is not in that household any more.
      rt.preview = null
      return { kind: 'ask_again' }
    }
    state.runtime = rt
    state.onboardingComplete = true
    state.household = { id: 'h1', name: 'The Doe Home', timezone: 'UTC' }
    state.kept = 'mp'
    const m = mount(createElement(HouseholdJoinHost))
    act(() => householdJoin.offer(INVITATION))
    await settle()
    // Only the re-accept ran; then the preview was read again and the question is up. Nothing more without Join.
    expect(rt.calls).toEqual(['rejoin:i1'])
    expect(rt.previews).toBe(2)
    expect(state.admin).toEqual([])
    expect(text(m.host)).toContain('Join The Doe Home?')
    expect(text(m.host)).not.toContain('Already in this household')
    expect(labels(m.host)).toContain('Join')
    await press(m.host, 'Join')
    expect(state.admin).toEqual(['Join a household'])
    expect(rt.calls).toEqual(['rejoin:i1', 'join:i1'])
    m.unmount()
  })

  it('N1: an automatic re-accept that fails says why and offers Retry, which tries again', async () => {
    const rt = fakeRuntime()
    rt.preview = { kind: 'already_joined' }
    let fail: unknown = new SharingError('networkUnavailable')
    rt.joinInvitation = async (inv: { id: string }, opts: { onlyRejoin?: boolean } = {}) => {
      rt.calls.push(`${opts.onlyRejoin ? 'rejoin' : 'join'}:${inv.id}`)
      if (fail instanceof Error) throw fail
      return (fail as Record<string, unknown> | null) ?? { kind: 'already_joined' }
    }
    state.runtime = rt
    const m = mount(createElement(HouseholdJoinHost))
    act(() => householdJoin.offer(INVITATION))
    await settle()
    expect(text(m.host)).toContain('There is no connection to iCloud')
    expect(labels(m.host)).toEqual(['Retry', 'Join', 'Cancel'])

    // A result that is not a join (busy) offers Retry too.
    fail = { kind: 'app_busy' }
    await press(m.host, 'Retry')
    expect(text(m.host)).toContain('Please wait. A backup, restore, erase, household join or photo import is running.')
    expect(labels(m.host)).toEqual(['Retry', 'Join', 'Cancel'])

    fail = null
    await press(m.host, 'Retry')
    expect(rt.calls).toEqual(['rejoin:i1', 'rejoin:i1', 'rejoin:i1', 'dismiss'])
    expect(text(m.host)).toContain('Already in this household')
    expect(state.admin).toEqual([])
    m.unmount()
  })

  it('N3: a second link for the same household while "Who are you?" shows does not skip that step', async () => {
    const rt = fakeRuntime()
    state.runtime = rt
    const m = mount(createElement(HouseholdJoinHost))
    act(() => householdJoin.offer(INVITATION))
    await settle()
    state.household = { id: 'h1', name: 'The Doe Home', timezone: 'UTC' }
    state.members = [{ id: 'm1', name: 'Alex', role: 'admin', color: '#f00' }]
    await press(m.host, 'Join')
    m.rerender(createElement(HouseholdJoinHost))
    expect(text(m.host)).toContain('Who are you?')

    // The link is tapped again: this device now syncs that household.
    rt.preview = { kind: 'already_joined' }
    act(() => householdJoin.offer({ ...INVITATION, id: 'i2' }))
    await reopened()
    expect(rt.calls).toEqual(['join:i1'])
    expect(text(m.host)).toContain('Who are you?')
    await press(m.host, 'Choose Alex')
    expect(state.chosen).toEqual(['m1'])
    m.unmount()
  })
})

describe('the join sheet, the re-accept could not check with iCloud (#338)', () => {
  /** The preview keeps saying this device syncs that household; the automatic re-accept answers `answer.value`. */
  function waitingRuntime() {
    const rt = fakeRuntime()
    rt.preview = { kind: 'already_joined' }
    const answer = { value: { kind: 'ask_again' } as Record<string, unknown> }
    rt.joinInvitation = async (inv: { id: string }, opts: { onlyRejoin?: boolean } = {}) => {
      rt.calls.push(`${opts.onlyRejoin ? 'rejoin' : 'join'}:${inv.id}`)
      return answer.value
    }
    return { rt, answer }
  }

  it('ask_again while the preview still says "already joined": no second try by itself (no loop); the sheet says why and Retry tries once more', async () => {
    const { rt, answer } = waitingRuntime()
    state.runtime = rt
    state.onboardingComplete = true
    state.household = { id: 'h1', name: 'The Doe Home', timezone: 'UTC' }
    const m = mount(createElement(HouseholdJoinHost))
    act(() => householdJoin.offer(INVITATION))
    await settle()
    // One automatic re-accept, one preview after it, then it stops.
    expect(rt.calls).toEqual(['rejoin:i1'])
    expect(rt.previews).toBe(2)
    await settle()
    expect(rt.calls).toEqual(['rejoin:i1'])
    expect(rt.previews).toBe(2)
    expect(text(m.host)).toContain('OpenSlate could not check with iCloud whether this device is still in this household, so nothing was accepted.')
    expect(labels(m.host)).toEqual(['Retry', 'Join', 'Cancel'])
    // Join stays unavailable: there is no question to answer, and no PIN is asked.
    await press(m.host, 'Join')
    expect(rt.calls).toEqual(['rejoin:i1'])
    expect(state.admin).toEqual([])

    // Retry: one more automatic try, which still has to wait.
    await press(m.host, 'Retry')
    expect(rt.calls).toEqual(['rejoin:i1', 'rejoin:i1'])
    expect(rt.previews).toBe(4)
    expect(text(m.host)).toContain('could not check with iCloud')

    // The wait is over: Retry accepts again.
    answer.value = { kind: 'already_joined' }
    await press(m.host, 'Retry')
    expect(rt.calls).toEqual(['rejoin:i1', 'rejoin:i1', 'rejoin:i1', 'dismiss'])
    expect(text(m.host)).toContain('Already in this household')
    expect(state.admin).toEqual([])
    m.unmount()
  })

  it('after Cancel, the same invitation offered again gets its one automatic try again', async () => {
    const { rt } = waitingRuntime()
    state.runtime = rt
    const m = mount(createElement(HouseholdJoinHost))
    act(() => householdJoin.offer(INVITATION))
    await settle()
    expect(rt.calls).toEqual(['rejoin:i1'])
    await press(m.host, 'Cancel')
    expect(rt.calls).toEqual(['rejoin:i1', 'dismiss'])
    act(() => householdJoin.offer(INVITATION))
    await settle()
    expect(rt.calls).toEqual(['rejoin:i1', 'dismiss', 'rejoin:i1'])
    expect(text(m.host)).toContain('could not check with iCloud')
    m.unmount()
  })
})

describe('the join sheet and a full iCloud account (#461)', () => {
  const OWNERS = "The owner's iCloud storage is full. The owner can free up space or get more iCloud storage; then try again."
  const full = async () => {
    throw new SharingError('quotaExceeded')
  }

  it('a pasted link: the storage that is full is the owner\u2019s', async () => {
    state.runtime = fakeRuntime({ resolveInvitationLink: full })
    const m = mount(createElement(HouseholdJoinHost))
    act(() => householdJoin.openPaste())
    await settle()
    await type(m.host, 'Invitation link', 'https://www.icloud.com/share/x')
    await press(m.host, 'Continue')
    expect(text(m.host)).toContain(OWNERS)
    m.unmount()
  })

  it('a join: the same', async () => {
    state.runtime = fakeRuntime({ joinInvitation: full })
    const m = mount(createElement(HouseholdJoinHost))
    act(() => householdJoin.offer(INVITATION))
    await settle()
    await press(m.host, 'Join')
    expect(text(m.host)).toContain(OWNERS)
    m.unmount()
  })
})
