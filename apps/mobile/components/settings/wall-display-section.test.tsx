// @vitest-environment jsdom
/** The "Wall display" section of Settings > Display (#180): the switch asks for the PIN like the other display switches. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createElement } from 'react'
import { mount } from '../testing/mount'

const state = vi.hoisted(() => ({
  on: false,
  allowed: true,
  set: [] as boolean[],
  asked: [] as string[],
  pushed: [] as string[],
  isPad: true,
  os: 'ios',
}))

vi.mock('react-native', async () => {
  const mock = (await import('../testing/rn-dom-mock')).reactNativeMock
  return {
    ...mock,
    Platform: {
      get OS() {
        return state.os
      },
      get isPad() {
        return state.isPad
      },
    },
  }
})
vi.mock('@expo/vector-icons', () => ({ Ionicons: () => null }))
vi.mock('expo-router', () => ({ useRouter: () => ({ push: (p: string) => void state.pushed.push(p) }) }))
vi.mock('../../theme', () => ({
  useAppTheme: () => ({ colors: {}, accent: 'accent' }),
  spacing: { md: 12 },
  MIN_TAP_TARGET: 44,
}))
vi.mock('../../hooks/useKeepScreenOn', () => ({
  useKeepScreenOn: () => ({ on: state.on, setOn: async (v: boolean) => void state.set.push(v) }),
}))
vi.mock('../../lib/pin-guard', () => ({
  requireAdminAccess: async (reason: string) => {
    state.asked.push(reason)
    return state.allowed
  },
}))

const { WallDisplaySection } = await import('./WallDisplaySection')

let m: ReturnType<typeof mount>
const toggle = () => m.host.querySelector<HTMLElement>('[role="switch"]')!
const press = async (el: HTMLElement) => {
  await m.act(async () => el.click())
}

beforeEach(() => {
  Object.assign(state, { on: false, allowed: true, set: [], asked: [], pushed: [], isPad: true, os: 'ios' })
})
afterEach(() => {
  m?.unmount()
  document.body.innerHTML = ''
})

describe('Wall display section', () => {
  it('has one switch, off, named "Keep the screen on"', () => {
    m = mount(createElement(WallDisplaySection))
    expect(m.host.querySelectorAll('[role="switch"]')).toHaveLength(1)
    expect(toggle().getAttribute('aria-label')).toBe('Keep the screen on')
    expect(toggle().getAttribute('aria-checked')).toBe('false')
  })

  it('asks for admin access, then saves', async () => {
    m = mount(createElement(WallDisplaySection))
    await press(toggle())
    expect(state.asked).toEqual(['Change wall display settings'])
    expect(state.set).toEqual([true])
  })

  it('changes nothing when the PIN is refused', async () => {
    state.allowed = false
    m = mount(createElement(WallDisplaySection))
    await press(toggle())
    expect(state.set).toEqual([])
  })

  it('opens the lock guide, named for the device; there is no guide off iOS', async () => {
    m = mount(createElement(WallDisplaySection))
    await press(m.host.querySelector<HTMLElement>('[aria-label="Lock this iPad to OpenSlate"]')!)
    expect(state.pushed).toEqual(['/settings/guided-access'])
    m.unmount()
    state.isPad = false
    m = mount(createElement(WallDisplaySection))
    expect(m.host.querySelector('[aria-label="Lock this iPhone to OpenSlate"]')).not.toBeNull()
    m.unmount()
    state.os = 'android'
    m = mount(createElement(WallDisplaySection))
    expect(m.host.querySelector('[aria-label^="Lock this"]')).toBeNull()
    expect(toggle()).not.toBeNull()
  })
})
