// @vitest-environment jsdom
/** TimeSelect list: five-minute steps by default, whole hours on request, blocked rows are inert and say why. */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createElement } from 'react'
import { mount } from '../testing/mount'

vi.mock('react-native', async () => (await import('../testing/rn-dom-mock')).reactNativeMock)
vi.mock('../../theme', () => ({
  MIN_TAP_TARGET: 44,
  useAppTheme: () => ({ accent: 'a', colors: new Proxy({}, { get: (_t, k) => String(k) }) }),
}))
vi.mock('../../hooks/useTimeFormat', async () => {
  const dates = await import('../../lib/dates')
  return {
    useTimeFormat: () => ({
      formatHHmm: (v: string) => dates.formatHHmm(v, '24h'),
      timeOptions: () => dates.timeOptions5Min('24h'),
    }),
  }
})

const { TimeSelect } = await import('./TimeSelect')

const rows = (host: HTMLElement) => Array.from(host.querySelectorAll<HTMLElement>('[aria-label^="Start at "]'))

function render(props: Record<string, unknown> = {}) {
  const onChange = vi.fn()
  const m = mount(createElement(TimeSelect, { label: 'Start', value: '22:00', onChange, open: true, onToggle: () => {}, ...props }))
  return { m, onChange }
}

afterEach(() => {
  document.body.innerHTML = ''
})

describe('TimeSelect', () => {
  it('default props: 288 rows and no disabled hint', () => {
    const { m } = render()
    const r = rows(m.host)
    expect(r).toHaveLength(288)
    expect(r.some((e) => e.hasAttribute('data-hint') || e.hasAttribute('aria-disabled'))).toBe(false)
    m.unmount()
  })

  it('wholeHours: 24 rows', () => {
    const { m } = render({ wholeHours: true })
    expect(rows(m.host)).toHaveLength(24)
    m.unmount()
  })

  it('a blocked row has the hint and aria-disabled, and a click does not call onChange', () => {
    const { m, onChange } = render({ wholeHours: true, isOptionDisabled: (v: string) => v === '06:00', disabledOptionHint: 'Nope' })
    const blocked = m.host.querySelector<HTMLElement>('[aria-label="Start at 06:00"]')!
    expect(blocked.getAttribute('data-hint')).toBe('Nope')
    expect(blocked.getAttribute('aria-disabled')).toBe('true')
    m.act(() => blocked.click())
    expect(onChange).not.toHaveBeenCalled()
    const ok = m.host.querySelector<HTMLElement>('[aria-label="Start at 07:00"]')!
    expect(ok.hasAttribute('aria-disabled')).toBe(false)
    m.act(() => ok.click())
    expect(onChange).toHaveBeenCalledWith('07:00')
    m.unmount()
  })
})
