// @vitest-environment jsdom
/**
 * "Show countdown" in the event form (#248), rendered: what it saves for a new
 * and an existing event, and that an event of a device calendar has no switch
 * and sends no value.
 */
import { act, createElement, type ReactNode } from 'react'
import { describe, expect, it, vi } from 'vitest'
import { mount } from '../testing/mount'

vi.mock('react-native', async () => {
  const { reactNativeMock } = await import('../testing/rn-dom-mock')
  return { ...reactNativeMock, KeyboardAvoidingView: reactNativeMock.View, ActionSheetIOS: {}, findNodeHandle: () => null }
})
vi.mock('@expo/vector-icons', () => ({ Ionicons: () => null }))
vi.mock('@tanstack/react-query', () => ({ useQuery: () => ({ data: undefined }) }))
vi.mock('../../lib/db/client', () => ({ getRepos: async () => ({}) }))
vi.mock('../../hooks/useCalendarDisplay', () => ({ useCalendarDisplay: () => ({ weekStart: null, dimPast: false, shadeWeekends: false, loaded: true }) }))
vi.mock('../../hooks/useTimeFormat', () => ({ useTimeFormat: () => ({ formatHHmm: (v: string) => v, timeOptions: () => [] }) }))
vi.mock('../layout/ScreenContainer', async () => {
  const { createElement: h } = await import('react')
  return { ScreenContainer: ({ children }: { children?: ReactNode }) => h('div', null, children) }
})
vi.mock('../../theme', async () => ({
  ...(await import('../../theme/spacing')),
  ...(await import('../../theme/color-math')),
  useAppTheme: () => ({ colors: new Proxy({}, { get: (_t, k) => String(k) }), accent: '#336699' }),
}))
const { default: EventForm } = await import('./EventForm')

const TRIP = { id: 'e1', title: 'Trip', start_time: '2026-12-26T00:00:00', end_time: '2026-12-26T23:59:59', all_day: true }

function render(props: object) {
  const onSave = vi.fn()
  const m = mount(createElement(EventForm, { members: [], onSave, onCancel: () => undefined, ...props } as never))
  const labelled = (l: string) => m.host.querySelector<HTMLElement>(`[aria-label="${l}"]`)
  const press = (l: string) => act(() => labelled(l)!.click())
  return { labelled, press, saved: () => onSave.mock.calls.at(-1)![0] as Record<string, unknown> }
}

describe('Show countdown', () => {
  it('is off for a new event, and saves what it shows', () => {
    const f = render({ initialValues: { ...TRIP, id: undefined } })
    const row = f.labelled('Show countdown')!
    expect([row.getAttribute('role'), row.getAttribute('aria-checked')]).toEqual(['switch', 'false'])
    expect(JSON.parse(row.getAttribute('data-style')!).minHeight).toBeGreaterThanOrEqual(44)
    f.press('Save event')
    expect(f.saved().countdown).toBe(false)
    f.press('Show countdown')
    f.press('Save event')
    expect(f.saved().countdown).toBe(true)
  })

  it('shows the stored value, and turns it off', () => {
    const f = render({ initialValues: { ...TRIP, countdown: true } })
    expect(f.labelled('Show countdown')!.getAttribute('aria-checked')).toBe('true')
    f.press('Show countdown')
    f.press('Save event')
    expect(f.saved().countdown).toBe(false)
  })

  it('says that a repeating event counts to the next one each time', () => {
    expect(render({ initialValues: TRIP }).labelled('Show countdown')!.dataset.hint).toBe('The calendar shows the days left.')
    const yearly = render({ initialValues: { ...TRIP, recurrence_rule: 'RRULE:FREQ=YEARLY' } })
    expect(yearly.labelled('Show countdown')!.dataset.hint).toMatch(/the next one, each time/)
  })

  it('is not there for an event of a device calendar, new or existing, which sends no value', () => {
    const existing = render({ initialValues: TRIP, fixedCalendar: { name: 'Work', sourceName: 'iCloud' } })
    expect(existing.labelled('Show countdown')).toBeNull()
    const targets = [{ id: 'local', label: 'OpenSlate' }, { id: 'cal-1', label: 'Work' }]
    const f = render({ initialValues: { ...TRIP, id: undefined }, calendarTargets: targets })
    f.press('Show countdown')
    f.press('Calendar Work')
    expect(f.labelled('Show countdown')).toBeNull()
    f.press('Save event')
    expect(f.saved()).toMatchObject({ calendar_id: 'cal-1', countdown: undefined })
  })
})
