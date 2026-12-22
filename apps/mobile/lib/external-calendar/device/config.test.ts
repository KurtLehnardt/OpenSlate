import { describe, expect, it, vi } from 'vitest'

vi.stubEnv('EXPO_PUBLIC_EAS_PROJECT_ID', '00000000-0000-4000-8000-000000000000')
const { default: makeConfig } = await import('../../../app.config')

type PluginEntry = string | [string, Record<string, unknown>]

describe('app config (R1.3, R9.3)', () => {
  const config = makeConfig({ config: {} } as never)
  const entry = (config.plugins as PluginEntry[]).find((p) => Array.isArray(p) && p[0] === 'expo-calendar') as
    | [string, Record<string, unknown>]
    | undefined

  it('adds the expo-calendar plugin with a calendar usage text that makes the on device promise', () => {
    expect(entry).toBeDefined()
    const text = String(entry![1].calendarPermission)
    expect(text.length).toBeGreaterThan(40)
    expect(text).toMatch(/this device/i)
    expect(text).toMatch(/never (sent|uploaded)|not (sent|uploaded)/i)
  })

  it('does not ask for reminders access, which OpenSlate does not use', () => {
    expect(entry![1].remindersPermission).toBe(false)
  })
})
