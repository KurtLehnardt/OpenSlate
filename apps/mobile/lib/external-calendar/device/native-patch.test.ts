import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

/**
 * expo-calendar 15.0.8 has native bugs that corrupt device calendars (see
 * patches/expo-calendar@15.0.8.patch and docs/specs/eventkit-sync.md). This
 * guard fails if the patch, its registration or its content goes away, for
 * example when the dependency is bumped without porting the patch.
 */
const ROOT = join(import.meta.dirname, '..', '..', '..', '..', '..')
const read = (rel: string) => readFileSync(join(ROOT, rel), 'utf8')
const PATCH = 'patches/expo-calendar@15.0.8.patch'

describe('expo-calendar native patch', () => {
  it('is registered in the root package.json for the exact version in use', () => {
    const root = JSON.parse(read('package.json')) as { pnpm?: { patchedDependencies?: Record<string, string> } }
    expect(root.pnpm?.patchedDependencies?.['expo-calendar@15.0.8']).toBe(PATCH)
    const mobile = JSON.parse(read('apps/mobile/package.json')) as { dependencies: Record<string, string> }
    expect(mobile.dependencies['expo-calendar']).toMatch(/15\.0\.8$/)
  })

  it('exists and is recorded in the lockfile, so a frozen install applies it', () => {
    expect(existsSync(join(ROOT, PATCH))).toBe(true)
    expect(read('pnpm-lock.yaml')).toMatch(/patchedDependencies:\s+expo-calendar@15\.0\.8:\s+hash: \w+\s+path: patches\/expo-calendar@15\.0\.8\.patch/)
  })

  it('fixes the occurrence lookup, makes a missing event an error, and keeps alarms, availability and the repeat unless sent', () => {
    const patch = read(PATCH)
    // getEvent: search for the occurrence by id and exact start, never stop at the first other event.
    expect(patch).toContain('candidate.calendarItemIdentifier == id && candidate.startDate?.compare(startDate) == .orderedSame')
    expect(patch).not.toMatch(/^\+.*\bbreak\b/m)
    // delete and update reject instead of returning silently.
    expect(patch).toContain('+        throw EventNotFoundException(id)')
    // alarms and availability are optional, so an edit that omits them keeps them.
    expect(patch).toContain('+  var alarms: [Alarm]?')
    expect(patch).toContain('+  var availability: String?')
    // a repeat can be removed by an explicit flag (the record cannot tell null from absent).
    expect(patch).toContain('+  var clearRecurrenceRule: Bool?')
  })

  it('is applied to the installed module', () => {
    const swift = read('node_modules/expo-calendar/ios/CalendarModule.swift')
    expect(swift).toContain('Patched for OpenSlate')
    expect(swift).toContain('candidate.calendarItemIdentifier == id')
  })
})
