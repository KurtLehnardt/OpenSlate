import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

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
    expect(s).toMatch(/accessibilityRole="checkbox"/)
    expect(s).toMatch(/accessibilityState/)
    expect(s).toMatch(/accessibilityLabel/)
  })

  it('the settings screen is an admin area like the other device settings', () => {
    expect(src('app/settings/calendars.tsx')).toMatch(/useAdminGate/)
  })

  it('every calendar view names the source calendar in its VoiceOver label (R10.3)', () => {
    for (const view of ['DayView', 'WeekView', 'MonthView', 'ScheduleView']) {
      expect(src(`components/calendar/${view}.tsx`), view).toMatch(/sourceName/)
    }
  })

  it('More has a Calendars row that opens the screen', () => {
    expect(src('app/(tabs)/more/index.tsx')).toMatch(/\/settings\/calendars/)
  })

  it('any modal added for this feature goes through usePresented (R10.4)', () => {
    const files = [
      'app/settings/calendars.tsx',
      'components/events/EventForm.tsx',
      'app/event/[id].tsx',
      'app/(tabs)/calendar/index.tsx',
    ]
    for (const f of files) {
      const s = src(f)
      if (/<Modal\b/.test(s)) expect(s, f).toMatch(/usePresented/)
    }
    const dir = join(MOBILE, 'lib/external-calendar')
    for (const f of readdirSync(dir, { recursive: true }) as string[]) {
      if (/\.tsx$/.test(f)) {
        const s = readFileSync(join(dir, f), 'utf8')
        if (/<Modal\b/.test(s)) expect(s, f).toMatch(/usePresented/)
      }
    }
  })

  it('the event form has a Calendar field and the detail screen shows read only (R5.1, R6.2)', () => {
    expect(src('components/events/EventForm.tsx')).toMatch(/Calendar/)
    expect(src('components/events/EventForm.tsx')).toMatch(/calendar_id/)
    expect(src('app/event/[id].tsx')).toMatch(/Read only/)
  })

  it('the Calendar screen reads device events through the shared hook and never touches kv (R4.8)', () => {
    const s = src('app/(tabs)/calendar/index.tsx')
    expect(s).toMatch(/useExternalEvents/)
    expect(s).not.toMatch(/lib\/db\/kv|KV_KEYS/)
  })
})
