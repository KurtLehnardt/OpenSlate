import { beforeEach, describe, expect, it, vi } from 'vitest'

const cal = vi.hoisted(() => ({
  getCalendarPermissionsAsync: vi.fn(),
  requestCalendarPermissionsAsync: vi.fn(),
}))
vi.mock('expo-calendar', () => cal)

const { accessFromResponse, describeAccess, getCalendarAccess, requestCalendarAccess } = await import('./permission')

beforeEach(() => {
  cal.getCalendarPermissionsAsync.mockReset()
  cal.requestCalendarPermissionsAsync.mockReset()
})

describe('calendar access state (R1)', () => {
  it('maps the system answer to granted, undetermined or denied', () => {
    expect(accessFromResponse({ status: 'granted', granted: true, canAskAgain: true })).toBe('granted')
    expect(accessFromResponse({ status: 'undetermined', granted: false, canAskAgain: true })).toBe('undetermined')
    expect(accessFromResponse({ status: 'denied', granted: false, canAskAgain: false })).toBe('denied')
    expect(accessFromResponse({ status: 'denied', granted: false, canAskAgain: true })).toBe('denied')
  })

  it('reads the state without asking (R1.6)', async () => {
    cal.getCalendarPermissionsAsync.mockResolvedValue({ status: 'granted', granted: true, canAskAgain: true })
    expect(await getCalendarAccess()).toBe('granted')
    expect(cal.requestCalendarPermissionsAsync).not.toHaveBeenCalled()
  })

  it('asks for full access when the button is pressed (R1.2)', async () => {
    cal.requestCalendarPermissionsAsync.mockResolvedValue({ status: 'granted', granted: true, canAskAgain: true })
    expect(await requestCalendarAccess()).toBe('granted')
    expect(cal.requestCalendarPermissionsAsync).toHaveBeenCalledTimes(1)
  })

  it('treats a failing system call as denied, never as a crash', async () => {
    cal.getCalendarPermissionsAsync.mockRejectedValue(new Error('no module'))
    cal.requestCalendarPermissionsAsync.mockRejectedValue(new Error('no module'))
    expect(await getCalendarAccess()).toBe('denied')
    expect(await requestCalendarAccess()).toBe('denied')
  })
})

describe('permission screen copy (R1.1, R1.4)', () => {
  // That calendar data stays on the device is in PRIVACY.md (lib/external-calendar/privacy-copy.test.ts), not here (#545).
  it('explains what is read and written, with a request button', () => {
    const c = describeAccess('undetermined')
    expect(c.action).toBe('request')
    expect(c.body).toMatch(/calendars on this device/i)
    expect(c.body).toMatch(/save new events/i)
    expect(c.body).toMatch(/none are shown until you do/i)
  })

  it('tells a denied or restricted user where to turn it on and offers the settings button', () => {
    const c = describeAccess('denied')
    expect(c.action).toBe('open-settings')
    expect(c.body).toMatch(/Settings/)
    expect(c.body).toMatch(/Calendars/)
    expect(c.body).toMatch(/Screen Time|restricted/i)
  })

  it('explains that "Add Events Only" is not enough, because iPadOS reports it as a refusal', () => {
    const c = describeAccess('denied')
    expect(c.body).toMatch(/Add Events Only/)
    expect(c.body).toMatch(/Full Calendar Access/)
    expect(c.body).toMatch(/full access/i)
    expect(c.action).toBe('open-settings')
    expect(c.actionLabel).toBe('Open Settings')
  })

  it('has no button when access is granted', () => {
    expect(describeAccess('granted').action).toBeNull()
  })
})
