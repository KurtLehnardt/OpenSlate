// @vitest-environment jsdom
/** The app can come to the foreground after the first render and before the hooks subscribe (a start for a Siri command, #556). */
import { act, createElement, useLayoutEffect } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { mount } from '../components/testing/mount'
import { SCREENSAVER_DEFAULTS } from '../lib/screensaver/settings'

const app = vi.hoisted(() => ({ state: 'background', listeners: new Set<(state: string) => void>(), awake: false }))

vi.mock('react-native', async () => {
  const { reactNativeMock } = await import('../components/testing/rn-dom-mock')
  return {
    ...reactNativeMock,
    AppState: {
      get currentState() {
        return app.state
      },
      addEventListener: (_type: string, listener: (state: string) => void) => {
        app.listeners.add(listener)
        return { remove: () => void app.listeners.delete(listener) }
      },
    },
    Dimensions: { get: () => ({ width: 820, height: 1180 }) },
    Keyboard: { addListener: () => ({ remove: () => {} }) },
  }
})
vi.mock('expo-keep-awake', () => ({
  activateKeepAwakeAsync: async () => void (app.awake = true),
  deactivateKeepAwake: async () => void (app.awake = false),
}))
vi.mock('../lib/logger', () => ({ logError: () => {} }))

const { useAppActive } = await import('./useAppActive')
const { useIdle } = await import('./useIdle')

let active: boolean
/** `missed`: the state that iOS reports after the render and before the effects, when nobody listens yet. */
function Probe({ missed }: { missed: string }) {
  active = useAppActive()
  useIdle(SCREENSAVER_DEFAULTS, 'UTC', false, true)
  useLayoutEffect(() => {
    app.state = missed
  }, [missed])
  return null
}

beforeEach(() => {
  app.state = 'background'
  app.awake = false
  app.listeners.clear()
})

describe('the app state at the first render', () => {
  it('a change before the hooks listen is not lost: the app is active and the screen is kept on', async () => {
    await act(async () => void mount(createElement(Probe, { missed: 'active' })))
    expect(active).toBe(true)
    expect(app.awake).toBe(true)
  })

  it('an app that stays in the background is not active and keeps no screen on, until it comes to the front', async () => {
    await act(async () => void mount(createElement(Probe, { missed: 'background' })))
    expect(active).toBe(false)
    expect(app.awake).toBe(false)
    await act(async () => {
      app.state = 'active'
      app.listeners.forEach((listener) => listener('active'))
    })
    expect(active).toBe(true)
    expect(app.awake).toBe(true)
  })
})
