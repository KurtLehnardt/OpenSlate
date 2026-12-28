// @vitest-environment jsdom
/**
 * When the microphone may go on: only while the screen is in front, the app is active, and nothing covers it. Each of the
 * three alone keeps it off. The listening itself is lib/recipe-ideas/listening.test.ts, the screen is
 * integration/journeys/recipe-ideas-speak.
 */
import { act, createElement } from 'react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { FakeSpeech } from '../components/testing/fake-speech'
import { mount } from '../components/testing/mount'

const h = vi.hoisted(() => ({ appState: 'active', focused: true, sheet: false, overlay: false, speech: null as unknown }))
vi.mock('react-native', () => ({
  AccessibilityInfo: { isScreenReaderEnabled: async () => false },
  AppState: {
    get currentState() {
      return h.appState
    },
    addEventListener: () => ({ remove: () => undefined }),
  },
  Platform: { OS: 'ios' },
}))
vi.mock('expo-router', async () => {
  const { useEffect } = await import('react')
  return { useFocusEffect: (effect: () => () => void) => useEffect(() => (h.focused ? effect() : undefined), [effect]) }
})
vi.mock('../lib/logger', () => ({ logError: () => undefined }))
vi.mock('../lib/screensaver/presented', () => ({
  presentation: { isBlocked: () => h.sheet, isOverlayUp: () => h.overlay, subscribe: () => () => undefined, subscribeOverlayUp: () => () => undefined },
}))
vi.mock('../modules/openslate-speech', () => ({ getSpeech: () => h.speech }))
const { useListening } = await import('./useListening')

let speech: FakeSpeech
beforeEach(() => {
  vi.useFakeTimers()
  speech = new FakeSpeech()
  Object.assign(h, { appState: 'active', focused: true, sheet: false, overlay: false, speech })
})
afterEach(() => vi.useRealTimers())

const noHints = () => []
async function tapSpeak() {
  let used!: ReturnType<typeof useListening>
  function Probe() {
    used = useListening(noHints)
    return null
  }
  const mounted = mount(createElement(Probe))
  await act(async () => used.start())
  await act(async () => void (await vi.advanceTimersByTimeAsync(2000)))
  const { state } = used
  mounted.unmount()
  return state
}

it('goes on when nothing is in the way', async () => {
  expect(await tapSpeak()).toEqual({ at: 'listening', text: '' })
  expect(speech.calls).toContain('start')
})

it.each([
  ['the app is not active', { appState: 'inactive' }],
  ['another screen is in front', { focused: false }],
  ['a sheet covers the screen', { sheet: true }],
  ['the screensaver covers the screen', { overlay: true }],
])('stays off when %s, and says so', async (_, now) => {
  Object.assign(h, now)
  expect(await tapSpeak()).toEqual({ at: 'failed', why: 'covered' })
  expect(speech.calls).toEqual(['ask'])
})
