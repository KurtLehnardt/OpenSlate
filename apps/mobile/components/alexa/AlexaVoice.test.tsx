// @vitest-environment jsdom
/** Settings > Alexa, the part for groceries, dinner and chores (issue #554): the code, turning it off, and what it says. */
import { createElement } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { hasUnsavedInput } from '../../hooks/useUnsavedInput'
import type { AlexaState, AlexaSync } from '../../lib/alexa/sync'
import { ALEXA_CODE_PHRASE, ALEXA_VOICE_PHRASES, voiceProblem } from '../../lib/settings/alexa'
import { mount } from '../testing/mount'

const state = vi.hoisted(() => ({ admin: true, alerts: [] as string[] }))
vi.mock('react-native', async () => ({
  ...(await import('../testing/rn-dom-mock')).reactNativeMock,
  Alert: { alert: (title: string, text: string) => state.alerts.push(`${title}: ${text}`) },
}))
vi.mock('../../theme', () => ({ MIN_TAP_TARGET: 44, useAppTheme: () => ({ colors: new Proxy({}, { get: (_t, k) => String(k) }), accent: 'accent' }) }))
vi.mock('../ui/Text', async () => {
  const { Text, TextInput } = (await import('../testing/rn-dom-mock')).reactNativeMock
  return { Text, TextInput }
})
vi.mock('../../lib/pin-guard', () => ({ requireAdminAccess: async () => state.admin }))
const { AlexaVoice } = await import('./AlexaVoice')

let now: AlexaState
let codes: string[]
let answer: Awaited<ReturnType<AlexaSync['connect']>>
let offWorks: boolean
const listeners = new Set<() => void>()
const show = (next: Partial<AlexaState>) => {
  now = { ...now, ...next }
  for (const listener of listeners) listener()
}
const sync = {
  async connect(code: string) {
    codes.push(code)
    if (answer === null) show({ connected: true, problem: null })
    return answer
  },
  async disconnect() {
    if (offWorks) show({ connected: false })
    return offWorks
  },
  state: {
    get: () => now,
    subscribe: (listener: () => void) => (listeners.add(listener), () => void listeners.delete(listener)),
  },
} as unknown as AlexaSync

beforeEach(() => {
  Object.assign(state, { admin: true, alerts: [] })
  now = { connected: false, problem: null, lastAt: null }
  codes = []
  answer = null
  offWorks = true
  document.body.innerHTML = ''
})

const open = () => mount(createElement(AlexaVoice, { sync, host: 'home.example' }))
const button = (host: HTMLElement, label: string) => host.querySelector<HTMLElement>(`[aria-label="${label}"]`)
async function type(screen: ReturnType<typeof open>, text: string) {
  const input = button(screen.host, 'Code from Alexa') as HTMLInputElement
  await screen.act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, text)
    input.dispatchEvent(new Event('input', { bubbles: true }))
  })
}
const tap = (screen: ReturnType<typeof open>, label: string) => screen.act(async () => button(screen.host, label)!.click())

describe('AlexaVoice', () => {
  it('says what goes out before the code is typed', () => {
    const { host } = open()
    expect(host.textContent).toContain(ALEXA_CODE_PHRASE)
    expect(host.textContent).toContain('go to your own server, home.example. Amazon hears each question and each answer.')
    expect(host.textContent).toContain('No PIN is asked.')
    expect(host.textContent).not.toContain(ALEXA_VOICE_PHRASES[0].phrase)
  })

  it('connects with a code of six digits, however it is typed, and then shows what to say', async () => {
    const screen = open()
    expect(hasUnsavedInput()).toBe(false)
    await type(screen, '12345')
    // So nothing that is shared to the app opens over it.
    expect(hasUnsavedInput()).toBe(true)
    await tap(screen, 'Connect Alexa')
    expect(codes).toEqual([])
    await type(screen, '123 456')
    await tap(screen, 'Connect Alexa')
    expect(codes).toEqual(['123456'])
    expect(screen.host.textContent).toContain('Alexa is connected')
    expect(hasUnsavedInput()).toBe(false)
    for (const { phrase } of ALEXA_VOICE_PHRASES) expect(screen.host.textContent).toContain(phrase)
  })

  it('asks for the PIN', async () => {
    state.admin = false
    const screen = open()
    await type(screen, '123456')
    await tap(screen, 'Connect Alexa')
    expect(codes).toEqual([])
  })

  it('says why it did not work', async () => {
    answer = 'refused'
    const screen = open()
    await type(screen, '123456')
    await tap(screen, 'Connect Alexa')
    expect(state.alerts).toEqual([`Not connected: ${voiceProblem('refused', 'connect')}`])
  })

  it('turns off only when the server has deleted what it has', async () => {
    now = { connected: true, problem: 'offline', lastAt: null }
    offWorks = false
    const screen = open()
    expect(screen.host.textContent).toContain(voiceProblem('offline', 'sync'))
    await tap(screen, 'Turn off Alexa')
    expect(state.alerts[0]).toMatch(/^Not turned off: /)
    expect(button(screen.host, 'Turn off Alexa')).not.toBeNull()
    offWorks = true
    await tap(screen, 'Turn off Alexa')
    expect(button(screen.host, 'Connect Alexa')).not.toBeNull()
  })

  it('shows nothing until the Keychain was read', () => {
    now = { connected: null, problem: null, lastAt: null }
    expect(open().host.textContent).toBe('')
  })
})
