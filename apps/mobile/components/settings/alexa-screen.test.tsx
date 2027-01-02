// @vitest-environment jsdom
/** Settings > Alexa (issue #554): the calendar that both sides know, the steps in the Alexa app, and what does not work. */
import { createElement } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { DeviceCalendar } from '../../lib/external-calendar/device/calendars'
import type { CalendarAccess } from '../../lib/external-calendar/device/permission'
import type { DeviceCalendarSettings } from '../../lib/external-calendar/device/settings'
import { ALEXA_PHRASES } from '../../lib/settings/alexa'
import { mount } from '../testing/mount'

const state = vi.hoisted(() => ({
  allowed: true,
  admin: true,
  access: 'granted' as CalendarAccess | null,
  calendars: [] as DeviceCalendar[],
  loading: false,
  settings: { selected: [], members: {}, target: 'local' } as DeviceCalendarSettings,
  saveFails: false,
  requests: 0,
  opened: 0,
  alerts: [] as string[],
}))

vi.mock('react-native', async () => ({
  ...(await import('../testing/rn-dom-mock')).reactNativeMock,
  Alert: { alert: (title: string) => state.alerts.push(title) },
  Linking: { openSettings: async () => void state.opened++ },
}))
vi.mock('@expo/vector-icons', () => ({ Ionicons: () => null }))
vi.mock('expo-calendar', () => ({}))
vi.mock('../../theme', () => ({
  MIN_TAP_TARGET: 44,
  useAppTheme: () => ({ colors: new Proxy({}, { get: (_t, k) => String(k) }), accent: 'accent' }),
}))
vi.mock('../ui/Text', async () => ({ Text: (await import('../testing/rn-dom-mock')).reactNativeMock.Text }))
vi.mock('../alexa/alexaRuntime', () => ({ alexaSync: null }))
vi.mock('../layout/ScreenContainer', () => ({ useContentStyle: () => ({}) }))
vi.mock('../../contexts/HouseholdContext', () => ({ useHousehold: () => ({ members: [{ id: 'm1' }] }) }))
vi.mock('../../hooks/useAdminGate', () => ({ useAdminGate: () => ({ allowed: state.allowed }) }))
vi.mock('../../lib/pin-guard', () => ({ requireAdminAccess: async () => state.admin }))
// The rules of the settings are the real ones. The stored values: integration/journeys/alexa-calendar.test.tsx.
vi.mock('../../lib/db/kv', () => ({ KV_KEYS: {}, kvGet: async () => null, kvSet: async () => undefined }))
vi.mock('../../hooks/useDeviceCalendars', () => ({
  useCalendarAccess: () => ({ access: state.access, request: async () => void state.requests++ }),
  useDeviceCalendars: () => ({ calendars: state.calendars, loading: state.loading }),
  useDeviceCalendarSettings: () => ({
    settings: state.settings,
    update: async (patch: (cur: DeviceCalendarSettings) => Partial<DeviceCalendarSettings>) => {
      if (state.saveFails) throw new Error('disk full')
      state.settings = { ...state.settings, ...patch(state.settings) }
    },
  }),
}))

const { default: AlexaSettingsScreen } = await import('../../app/settings/alexa')

const cal = (id: string, title: string, sourceName: string, sourceType = 'caldav'): DeviceCalendar => ({ id, title, color: null, sourceId: sourceName, sourceName, sourceType, allowsModifications: true })
const FAMILY = cal('fam', 'Family', 'Gmail')
const radios = (host: HTMLElement) => Array.from(host.querySelectorAll<HTMLElement>('[role="radio"]'))
const chosen = (host: HTMLElement) => radios(host).filter((r) => r.getAttribute('aria-selected') === 'true').map((r) => r.getAttribute('aria-label'))
const radio = (host: HTMLElement, label: string) => radios(host).find((r) => r.getAttribute('aria-label') === label)!

beforeEach(() => {
  Object.assign(state, { allowed: true, admin: true, access: 'granted', calendars: [FAMILY, cal('mine', 'Mine', 'On this device', 'local')], loading: false, settings: { selected: [], members: {}, target: 'local' }, saveFails: false, requests: 0, opened: 0, alerts: [] })
})
afterEach(() => {
  document.body.innerHTML = ''
})

describe('Settings > Alexa', () => {
  it('starts with OpenSlate, offers only calendars that Alexa can link, and says the steps, the phrases and the limits', () => {
    const { host } = mount(createElement(AlexaSettingsScreen))
    expect(radios(host).map((r) => r.getAttribute('aria-label'))).toEqual(['OpenSlate (this device)', 'Family, Gmail'])
    expect(chosen(host)).toEqual(['OpenSlate (this device)'])
    expect(Array.from(host.querySelectorAll('[role="header"]')).map((h) => h.textContent)).toEqual(['New events go to', 'In the Alexa app', 'Say to Alexa', 'Good to know'])
    for (const { phrase } of ALEXA_PHRASES) expect(host.textContent).toContain(`“${phrase}”`)
    // One line before something first goes to another company.
    expect(host.textContent).toContain('Amazon copies the calendar you link, and anybody near a speaker can hear it.')
    expect(host.textContent).toContain('Groceries, dinner and chores do not work with Alexa.')
    // What the choice changes in OpenSlate itself.
    expect(host.textContent).toContain('OpenSlate then shows all events of the calendar you choose.')
    expect(host.textContent).toContain('New events in it do not go through Household sharing')
  })

  it('a choice shows the calendar and sends new events to it, and OpenSlate takes them back', async () => {
    const { host, act, rerender } = mount(createElement(AlexaSettingsScreen))
    await act(async () => radio(host, 'Family, Gmail').click())
    expect(state.settings).toEqual({ selected: ['fam'], members: {}, target: 'fam' })
    rerender(createElement(AlexaSettingsScreen))
    expect(chosen(host)).toEqual(['Family, Gmail'])
    await act(async () => radio(host, 'OpenSlate (this device)').click())
    expect(state.settings).toEqual({ selected: ['fam'], members: {}, target: 'local' })
  })

  it.each([
    ['is away', []],
    ['is read-only', [{ ...FAMILY, allowsModifications: false }]],
  ])('OpenSlate is saved also while the stored calendar %s, so that new events do not go there again later', async (_why, calendars) => {
    Object.assign(state, { calendars, settings: { selected: ['fam'], members: {}, target: 'fam' } })
    const { host, act } = mount(createElement(AlexaSettingsScreen))
    expect(chosen(host)).toEqual(['OpenSlate (this device)'])
    await act(async () => radio(host, 'OpenSlate (this device)').click())
    expect(state.settings).toEqual({ selected: ['fam'], members: {}, target: 'local' })
  })

  it('changes nothing without the PIN, and says when it could not be saved', async () => {
    const { host, act } = mount(createElement(AlexaSettingsScreen))
    state.admin = false
    await act(async () => radio(host, 'Family, Gmail').click())
    expect([state.settings.target, state.alerts]).toEqual(['local', []])
    Object.assign(state, { admin: true, saveFails: true })
    await act(async () => radio(host, 'Family, Gmail').click())
    expect([state.settings.target, state.alerts]).toEqual(['local', ['Could not save']])
  })

  it('says when new events go to a calendar that Alexa cannot read, and leaves it so', () => {
    state.settings = { selected: ['mine'], members: {}, target: 'mine' }
    const { host } = mount(createElement(AlexaSettingsScreen))
    expect(chosen(host)).toEqual([])
    expect(host.textContent).toContain('New events go to a calendar that Alexa cannot read.')
  })

  it('without a fitting account says which one to add, but not while the calendars are read', () => {
    state.calendars = []
    expect(mount(createElement(AlexaSettingsScreen)).host.textContent).toContain('Add one of these accounts in the Settings app')
    state.loading = true
    expect(mount(createElement(AlexaSettingsScreen)).host.textContent).not.toContain('Add one of these accounts')
  })

  it('asks for the calendars first, or leads to the Settings app', async () => {
    const button = (host: HTMLElement) => host.querySelector<HTMLElement>('[role="button"]')!
    state.access = 'undetermined'
    const ask = mount(createElement(AlexaSettingsScreen))
    expect(radios(ask.host)).toEqual([])
    await ask.act(async () => button(ask.host).click())
    expect([state.requests, state.opened]).toEqual([1, 0])
    state.access = 'denied'
    const denied = mount(createElement(AlexaSettingsScreen))
    await denied.act(async () => button(denied.host).click())
    expect([state.requests, state.opened]).toEqual([1, 1])
  })

  it('shows nothing before the PIN', () => {
    state.allowed = false
    expect(mount(createElement(AlexaSettingsScreen)).host.textContent).toBe('')
  })
})
