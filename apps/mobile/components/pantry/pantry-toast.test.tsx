// @vitest-environment jsdom
/** Where the floating toast stands: above the home indicator, or above a bar at the bottom of the screen where one is given. */
import { describe, expect, it, vi } from 'vitest'
import { createElement } from 'react'
import { mount } from '../testing/mount'

vi.mock('react-native', async () => (await import('../testing/rn-dom-mock')).reactNativeMock)
vi.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ top: 0, bottom: 34, left: 0, right: 0 }) }))
vi.mock('../../theme', () => ({
  useAppTheme: () => ({ colors: new Proxy({}, { get: (_t, k) => String(k) }) }),
  spacing: { sm: 8, md: 12, lg: 16 },
  MIN_TAP_TARGET: 44,
}))

const { PantryToast } = await import('./PantryToast')

const bottom = (bottomOffset?: number) => {
  const { host } = mount(createElement(PantryToast, { toast: { text: 'Added' }, onDismiss() {}, bottomOffset }))
  return (JSON.parse(host.querySelector('[role="alert"]')!.getAttribute('data-style')!) as { bottom: number }).bottom
}

describe('PantryToast', () => {
  it('stands above the bottom safe area', () => {
    expect(bottom()).toBe(34 + 12)
  })

  it('can have another button than Undo', () => {
    const onPress = vi.fn()
    const { host } = mount(createElement(PantryToast, { toast: { text: 'Waiting', action: { text: 'Open', label: 'Open the item', onPress } }, onDismiss() {} }))
    const button = host.querySelector<HTMLElement>('[aria-label="Open the item"]')!
    expect(button.textContent).toBe('Open')
    button.click()
    expect(onPress).toHaveBeenCalledOnce()
    expect(host.querySelector('[aria-label="Undo"]')).toBeNull()
  })

  it('stands above a bar at the bottom, whose height already covers the safe area where the two overlap', () => {
    expect(bottom(84)).toBe(84 + 12)
  })
})
