/** The read-only Guided Access call (#180): there when the build has it, null (no status line) when it does not. */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const native = vi.hoisted(() => ({ module: null as unknown, throws: false, asked: [] as string[] }))
vi.mock('expo', () => ({
  requireOptionalNativeModule: (name: string) => {
    native.asked.push(name)
    if (native.throws) throw new Error('no such module')
    return native.module
  },
}))

const { getGuidedAccess } = await import('./guided-access')

beforeEach(() => {
  native.module = null
  native.throws = false
  native.asked = []
})

const full = { isGuidedAccessEnabledAsync: async () => true, addListener: () => ({ remove: () => {} }) }

describe('getGuidedAccess', () => {
  it('is the native module when it has the call and can send the change', () => {
    native.module = full
    expect(getGuidedAccess()).toBe(full)
    expect(native.asked).toEqual(['OpenSlateTextRecognition'])
  })

  it('is null without the module, without the call (an older build), or when asking throws', () => {
    expect(getGuidedAccess()).toBeNull()
    native.module = { recognizeAsync: async () => null, addListener: () => ({ remove: () => {} }) }
    expect(getGuidedAccess()).toBeNull()
    native.module = { isGuidedAccessEnabledAsync: async () => true }
    expect(getGuidedAccess()).toBeNull()
    native.throws = true
    expect(getGuidedAccess()).toBeNull()
  })

  it('the Swift module has the function and the event that the JavaScript side names, and only reads', () => {
    const swift = readFileSync(join(import.meta.dirname, 'ios/OpenSlateTextRecognitionModule.swift'), 'utf8')
    expect(swift).toContain('AsyncFunction("isGuidedAccessEnabledAsync")')
    expect(swift).toContain('Events("onGuidedAccessChange")')
    expect(swift).toContain('UIAccessibility.guidedAccessStatusDidChangeNotification')
    expect(swift).not.toContain('requestGuidedAccessSession')
  })
})
