import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { SETTINGS_CATEGORIES } from '../settings/menu'

// There is no React renderer in this repo, so these read the source, as lib/calendar-screen-a11y.test.ts does.
const MOBILE = join(import.meta.dirname, '..', '..')
const src = (rel: string) => readFileSync(join(MOBILE, rel), 'utf8')

describe('device calendar accessibility and design (R10)', () => {
  it('the Calendars settings screen exists and every control is at least 44 points tall (R10.2)', () => {
    expect(existsSync(join(MOBILE, 'app/settings/calendars.tsx'))).toBe(true)
    const s = src('app/settings/calendars.tsx')
    expect(s).toMatch(/minHeight:\s*44/)
    expect(s).not.toMatch(/minHeight:\s*(?:[0-9]|[1-3][0-9]|4[0-3])\b/)
  })

  it('switches and chips expose a role, a label and a state (R10.5)', () => {
    const s = src('app/settings/calendars.tsx')
    expect(s).toMatch(/accessibilityRole="switch"|<Switch/)
    expect(s).toMatch(/'checkbox'/)
    expect(s).toMatch(/accessibilityState/)
    expect(s).toMatch(/accessibilityLabel/)
  })

  it('the settings screen is an admin area like the other device settings', () => {
    expect(src('app/settings/calendars.tsx')).toMatch(/useAdminGate/)
  })

  it('every calendar view puts the source calendar name inside its VoiceOver label (R10.3)', () => {
    for (const view of ['DayView', 'WeekView', 'MonthView', 'ScheduleView']) {
      // The name must be part of an accessibilityLabel template, not only declared in a type.
      expect(src(`components/calendar/${view}.tsx`), view).toMatch(/accessibilityLabel=\{`.*\.sourceName/)
    }
  })

  it('the More row for Calendars links to a route that exists', () => {
    const rows = SETTINGS_CATEGORIES.flatMap((c) => c.items).filter((i) => i.label === 'Calendars')
    expect(rows.map((r) => r.route)).toEqual(['/settings/calendars'])
    expect(existsSync(join(MOBILE, 'app', 'settings', 'calendars.tsx'))).toBe(true)
  })

  it('every modal of this feature is shown from a usePresented value, so the screensaver gate holds (R10.4)', () => {
    const files = [
      'app/settings/calendars.tsx',
      'components/events/EventForm.tsx',
      'app/event/[id].tsx',
      'app/(tabs)/calendar/index.tsx',
    ]
    for (const f of files) {
      const s = src(f)
      for (const modal of s.matchAll(/<Modal\s+visible=\{(\w+)\}/g)) {
        expect(s, `${f}: <Modal visible={${modal[1]}}>`).toMatch(new RegExp(`const ${modal[1]} = usePresented\\(`))
      }
    }
    // Both screens that gained a modal for this feature really have one.
    expect(src('app/event/[id].tsx')).toMatch(/<Modal\s+visible=\{editFormVisible\}/)
    expect(src('app/(tabs)/calendar/index.tsx')).toMatch(/<Modal\s+visible=\{eventFormVisible\}/)
  })

  it('the Calendar screen reads events through the shared hook, opens them through their provider and never touches kv (R4.8)', () => {
    const s = src('app/(tabs)/calendar/index.tsx')
    const hook = src('hooks/useCalendarEvents.ts')
    expect(s).toMatch(/useCalendarEvents\(/)
    expect(hook).toMatch(/useExternalEvents\(/)
    expect(s).toMatch(/routeForExternalEvent/)
    for (const code of [s, hook]) {
      expect(code).not.toMatch(/encodeEventRef/)
      expect(code).not.toMatch(/lib\/db\/kv|KV_KEYS/)
    }
  })
})
