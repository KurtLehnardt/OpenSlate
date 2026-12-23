// @vitest-environment jsdom
/**
 * The clock options of the screensaver settings (#333): every control has a
 * label, a tap saves the right patch, the steppers stop at their ends, the
 * text transparency floor is stated on screen, and the preview follows the
 * settings.
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createElement } from 'react'
import { SCREENSAVER_DEFAULTS, type ScreensaverSettings } from '../../lib/screensaver/settings'
import { byTestId, mount } from '../testing/mount'
import { accessibilityAction, layout } from '../testing/rn-dom-mock'

vi.mock('react-native', async () => (await import('../testing/rn-dom-mock')).reactNativeMock)
vi.mock('../../theme', () => ({
  MIN_TAP_TARGET: 44,
  useAppTheme: () => ({ colors: new Proxy({}, { get: (_t, k) => String(k) }), accent: 'accent' }),
}))

const { ClockOverlaySettings, FIXED_PLACE_HINT, TEXT_TRANSPARENCY_HINT } = await import('./ClockOverlaySettings')

afterEach(() => {
  document.body.innerHTML = ''
})

function render(patch: Partial<ScreensaverSettings> = {}, disabled = false) {
  const change = vi.fn()
  const settings = { ...SCREENSAVER_DEFAULTS, ...patch }
  const m = mount(createElement(ClockOverlaySettings, { settings, change, disabled }))
  return { m, change }
}
const byLabel = (host: HTMLElement, label: string) => host.querySelector<HTMLElement>(`[aria-label="${label}"]`)
const style = (el: HTMLElement | null) => JSON.parse(el?.getAttribute('data-style') ?? '{}') as Record<string, unknown>

describe('ClockOverlaySettings', () => {
  it('every control has an accessibility label', () => {
    const { m } = render()
    const labels = [
      'Automatic',
      'Clock position: Top left',
      'Clock position: Top centre',
      'Clock position: Top right',
      'Clock position: Middle left',
      'Clock position: Middle centre',
      'Clock position: Middle right',
      'Clock position: Bottom left',
      'Clock position: Bottom centre',
      'Clock position: Bottom right',
      'Make the clock smaller',
      'Make the clock larger',
      'Off',
      'Soft',
      'Strong',
      'Make the clock background less transparent',
      'Make the clock background more transparent',
      'Make the clock text less transparent',
      'Make the clock text more transparent',
      'Reset the clock look',
      'Clock size',
      'Background transparency',
      'Clock text transparency',
      'Clock position',
      'Preview of the clock with these settings',
    ]
    for (const l of labels) expect(byLabel(m.host, l), l).not.toBeNull()
    // Nothing interactive is left unlabelled.
    for (const el of Array.from(m.host.querySelectorAll('[role="button"], [role="radio"]'))) expect(el.getAttribute('aria-label'), el.outerHTML).toBeTruthy()
    m.unmount()
  })

  it('position is one radio group (Automatic and the grid together), and each stepper is one adjustable element with a spoken value', () => {
    const { m } = render({ clockScalePercent: 120, clockBackgroundTransparency: 30, clockTextTransparency: 50 })
    const groups = m.host.querySelectorAll('[role="radiogroup"][aria-label="Clock position"]')
    expect(groups).toHaveLength(1)
    expect(groups[0].contains(byLabel(m.host, 'Automatic'))).toBe(true)
    expect(groups[0].contains(byTestId(m.host, 'clock-position-top-left'))).toBe(true)
    const size = byTestId(m.host, 'clock-size-adjustable')!
    expect(size.getAttribute('role')).toBe('adjustable')
    expect(size.getAttribute('data-accessible')).toBe('true')
    expect(size.getAttribute('aria-label')).toBe('Clock size')
    expect(size.getAttribute('data-value')).toBe('120 percent')
    expect(byTestId(m.host, 'clock-background-adjustable')!.getAttribute('data-value')).toBe('30 percent')
    expect(byTestId(m.host, 'clock-text-adjustable')!.getAttribute('data-value')).toBe('50 percent')
    m.unmount()
  })

  it('VoiceOver increment and decrement change a stepper by one step, and stop at the ends', () => {
    const { m, change } = render({ clockScalePercent: 100 })
    const size = byTestId(m.host, 'clock-size-adjustable')!
    m.act(() => accessibilityAction(size, 'increment'))
    expect(change).toHaveBeenLastCalledWith({ clockScalePercent: 110 })
    m.act(() => accessibilityAction(size, 'decrement'))
    expect(change).toHaveBeenLastCalledWith({ clockScalePercent: 90 })
    m.unmount()
    const top = render({ clockScalePercent: 200, clockTextTransparency: 80 })
    top.m.act(() => accessibilityAction(byTestId(top.m.host, 'clock-size-adjustable')!, 'increment'))
    top.m.act(() => accessibilityAction(byTestId(top.m.host, 'clock-text-adjustable')!, 'increment'))
    expect(top.change).not.toHaveBeenCalled()
    top.m.unmount()
  })

  it('a disabled stepper says so to VoiceOver', () => {
    const on = render()
    expect(byTestId(on.m.host, 'clock-size-adjustable')!.getAttribute('aria-disabled')).toBeNull()
    on.m.unmount()
    const off = render({}, true)
    expect(byTestId(off.m.host, 'clock-size-adjustable')!.getAttribute('aria-disabled')).toBe('true')
    off.m.unmount()
  })

  it('the size hint says the clock fits inside the screen margins (not the safe area: Automatic ignores it)', () => {
    const { m } = render()
    expect(m.host.textContent).toContain('inside the screen margins')
    expect(m.host.textContent).not.toContain('fit inside the safe area')
    m.unmount()
  })

  it('a fixed place shows the plain warning about a lasting mark on some iPhone screens; Automatic does not', () => {
    const fixed = render({ clockPosition: 'top-right' })
    expect(byTestId(fixed.m.host, 'clock-fixed-hint')!.textContent).toBe(FIXED_PLACE_HINT)
    expect(FIXED_PLACE_HINT).toContain('lasting mark on some iPhone screens')
    fixed.m.unmount()
    const auto = render()
    expect(byTestId(auto.m.host, 'clock-fixed-hint')).toBeNull()
    auto.m.unmount()
  })

  it('does not claim the clock text "cannot disappear"', () => {
    expect(TEXT_TRANSPARENCY_HINT).not.toContain('cannot disappear')
    expect(TEXT_TRANSPARENCY_HINT).toContain('20%')
  })

  it('shows the current choices: Automatic, Soft, and no grid cell selected by default', () => {
    const { m } = render()
    expect(byLabel(m.host, 'Automatic')!.getAttribute('aria-selected')).toBe('true')
    expect(byLabel(m.host, 'Soft')!.getAttribute('aria-selected')).toBe('true')
    expect(byLabel(m.host, 'Off')!.getAttribute('aria-selected')).toBe('false')
    expect(m.host.querySelectorAll('[data-testid^="clock-position-"][aria-selected="true"]')).toHaveLength(0)
    expect(byTestId(m.host, 'clock-size-value')!.textContent).toBe('100%')
    m.unmount()
  })

  it('a grid cell saves its position and is shown selected', () => {
    const { m, change } = render({ clockPosition: 'bottom-right' })
    expect(byLabel(m.host, 'Clock position: Bottom right')!.getAttribute('aria-selected')).toBe('true')
    expect(byLabel(m.host, 'Automatic')!.getAttribute('aria-selected')).toBe('false')
    m.act(() => byLabel(m.host, 'Clock position: Top centre')!.click())
    expect(change).toHaveBeenCalledWith({ clockPosition: 'top-center' })
    m.act(() => byLabel(m.host, 'Automatic')!.click())
    expect(change).toHaveBeenLastCalledWith({ clockPosition: 'auto' })
    m.unmount()
  })

  it('the size stepper moves in 10 percent steps', () => {
    const { m, change } = render({ clockScalePercent: 100 })
    m.act(() => byTestId(m.host, 'clock-size-more')!.click())
    expect(change).toHaveBeenLastCalledWith({ clockScalePercent: 110 })
    m.act(() => byTestId(m.host, 'clock-size-less')!.click())
    expect(change).toHaveBeenLastCalledWith({ clockScalePercent: 90 })
    m.unmount()
  })

  it('the size stepper stops at 50 and 200 percent', () => {
    const low = render({ clockScalePercent: 50 })
    expect(byTestId(low.m.host, 'clock-size-less')!.getAttribute('aria-disabled')).toBe('true')
    low.m.act(() => byTestId(low.m.host, 'clock-size-less')!.click())
    expect(low.change).not.toHaveBeenCalled()
    low.m.unmount()
    const high = render({ clockScalePercent: 200 })
    expect(byTestId(high.m.host, 'clock-size-more')!.getAttribute('aria-disabled')).toBe('true')
    high.m.act(() => byTestId(high.m.host, 'clock-size-more')!.click())
    expect(high.change).not.toHaveBeenCalled()
    high.m.unmount()
  })

  it('shadow chips save Off, Soft and Strong', () => {
    const { m, change } = render()
    m.act(() => byLabel(m.host, 'Strong')!.click())
    expect(change).toHaveBeenLastCalledWith({ clockShadow: 'strong' })
    m.act(() => byLabel(m.host, 'Off')!.click())
    expect(change).toHaveBeenLastCalledWith({ clockShadow: 'off' })
    m.unmount()
  })

  it('background transparency runs 0 to 100 percent', () => {
    const { m, change } = render({ clockBackgroundTransparency: 40 })
    m.act(() => byTestId(m.host, 'clock-background-more')!.click())
    expect(change).toHaveBeenLastCalledWith({ clockBackgroundTransparency: 50 })
    m.act(() => byTestId(m.host, 'clock-background-less')!.click())
    expect(change).toHaveBeenLastCalledWith({ clockBackgroundTransparency: 30 })
    m.unmount()
    const top = render({ clockBackgroundTransparency: 100 })
    expect(byTestId(top.m.host, 'clock-background-more')!.getAttribute('aria-disabled')).toBe('true')
    top.m.unmount()
    const bottom = render({ clockBackgroundTransparency: 0 })
    expect(byTestId(bottom.m.host, 'clock-background-less')!.getAttribute('aria-disabled')).toBe('true')
    bottom.m.unmount()
  })

  it('the text transparency stops at 80 percent and the screen says the clock stays 20 percent visible', () => {
    const { m } = render({ clockTextTransparency: 80 })
    expect(byTestId(m.host, 'clock-text-more')!.getAttribute('aria-disabled')).toBe('true')
    expect(byTestId(m.host, 'clock-text-floor-hint')!.textContent).toBe(TEXT_TRANSPARENCY_HINT)
    expect(TEXT_TRANSPARENCY_HINT).toContain('20%')
    m.unmount()
    const mid = render({ clockTextTransparency: 70 })
    mid.m.act(() => byTestId(mid.m.host, 'clock-text-more')!.click())
    expect(mid.change).toHaveBeenLastCalledWith({ clockTextTransparency: 80 })
    mid.m.unmount()
  })

  it('reset puts the five clock fields back to the defaults, and is off when they already are', () => {
    const changed = render({ clockPosition: 'top-left', clockScalePercent: 150, clockShadow: 'off', clockBackgroundTransparency: 0, clockTextTransparency: 30 })
    changed.m.act(() => byTestId(changed.m.host, 'clock-look-reset')!.click())
    expect(changed.change).toHaveBeenCalledWith({
      clockPosition: 'auto',
      clockScalePercent: 100,
      clockShadow: 'soft',
      clockBackgroundTransparency: 40,
      clockTextTransparency: 0,
    })
    changed.m.unmount()
    const fresh = render()
    expect(byTestId(fresh.m.host, 'clock-look-reset')!.getAttribute('aria-disabled')).toBe('true')
    fresh.m.unmount()
  })

  it('while saving, every control is disabled', () => {
    const { m, change } = render({}, true)
    for (const el of Array.from(m.host.querySelectorAll('[role="button"], [role="radio"]'))) {
      if (el.getAttribute('role') === 'button' && el.getAttribute('aria-label') === 'Preview of the clock with these settings') continue
      expect(el.getAttribute('aria-disabled'), el.getAttribute('aria-label') ?? '').toBe('true')
    }
    m.act(() => byLabel(m.host, 'Strong')!.click())
    expect(change).not.toHaveBeenCalled()
    m.unmount()
  })
})

describe('the live preview', () => {
  function previewed(patch: Partial<ScreensaverSettings> = {}) {
    const r = render(patch)
    r.m.act(() => layout(byTestId(r.m.host, 'clock-preview')!, 512, 317))
    return r
  }

  it('draws nothing inside until it knows its width, then the sample time', () => {
    const r = render()
    expect(byTestId(r.m.host, 'clock-preview-time')).toBeNull()
    r.m.act(() => layout(byTestId(r.m.host, 'clock-preview')!, 512, 317))
    expect(byTestId(r.m.host, 'clock-preview-time')!.textContent).toBe('10:42')
    r.m.unmount()
  })

  it('with the Photos source it is the overlay over a photo, at half size (512 of 1024 pt)', () => {
    const { m } = previewed({ source: 'photos' })
    expect(style(byTestId(m.host, 'clock-preview-time'))).toMatchObject({ fontSize: 52, opacity: 1, textShadowRadius: 4 })
    expect(style(byTestId(m.host, 'clock-preview'))).not.toHaveProperty('backgroundColor', 'black')
    m.unmount()
  })

  it('with the Clock source it is the clock alone on black: 72 pt at half size, no panel, no shadow', () => {
    const { m } = previewed({ source: 'clock' })
    const t = style(byTestId(m.host, 'clock-preview-time'))
    expect(t.fontSize).toBe(72)
    expect(t.textShadowRadius).toBeUndefined()
    expect(byTestId(m.host, 'clock-preview')!.getAttribute('data-style')).toContain('"backgroundColor":"black"')
    m.unmount()
  })

  it('follows size, text transparency and shadow', () => {
    const { m } = previewed({ source: 'photos', clockScalePercent: 200, clockTextTransparency: 60, clockShadow: 'off' })
    const t = style(byTestId(m.host, 'clock-preview-time'))
    expect(t.fontSize).toBe(104)
    expect(t.opacity).toBeCloseTo(0.4)
    expect(t.textShadowRadius).toBeUndefined()
    m.unmount()
  })

  it('is one described picture for VoiceOver, with the sample digits hidden', () => {
    const { m } = previewed()
    const p = byTestId(m.host, 'clock-preview')!
    expect(p.getAttribute('role')).toBe('image')
    expect(p.getAttribute('data-accessible')).toBe('true')
    expect(p.querySelector('[data-important="no-hide-descendants"]')).not.toBeNull()
    expect(p.querySelector('[data-important="no-hide-descendants"]')!.contains(byTestId(m.host, 'clock-preview-time'))).toBe(true)
    m.unmount()
  })
})
