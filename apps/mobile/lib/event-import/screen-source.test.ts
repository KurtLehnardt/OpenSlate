import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

/**
 * There is no React renderer in this repo, so the parts of the screen that only exist as JSX are guarded by reading
 * the source (as calendar-screen-a11y does). Everything that can run without a screen is tested by behaviour in
 * add-batch.test.ts, review.test.ts, existing.test.ts and parse.test.ts; this file keeps only what cannot be.
 */
const read = (...p: string[]) => readFileSync(join(import.meta.dirname, '..', '..', ...p), 'utf8')
const screen = read('app', 'event', 'import.tsx')
const row = read('components', 'event-import', 'ReviewRow.tsx')
const extraRow = read('components', 'event-import', 'ExtraRow.tsx')
const calendar = read('app', '(tabs)', 'calendar', 'index.tsx')

describe('import events screen (static guards)', () => {
  it('is reached from the Calendar plus menu, which still offers New event', () => {
    expect(calendar).toMatch(/text: 'New event'/)
    expect(calendar).toMatch(/text: 'Import events'[^\n]*\/event\/import/)
  })

  it('gates its sheet with usePresented', () => {
    expect(screen).toMatch(/usePresented\(editingId !== null\)/)
    expect(screen).toMatch(/<Modal visible=\{editorVisible\}/)
  })

  it('cannot be left while a read or an add runs', () => {
    expect(screen).toMatch(/gestureEnabled: !busy/)
    expect(screen).toMatch(/headerBackVisible: !busy/)
  })

  it('lists the review rows in a FlatList, not a ScrollView of every row', () => {
    expect(screen).toMatch(/<FlatList/)
    expect(screen).not.toMatch(/items\.map\(/)
  })

  it('labels every button, checkbox and field, and shows times through the time setting', () => {
    const buttons = screen.split('<TouchableOpacity').slice(1).map((s) => s.slice(0, s.indexOf('</TouchableOpacity>')))
    expect(buttons.length).toBeGreaterThan(5)
    for (const b of buttons) expect(b, b.slice(0, 80)).toMatch(/accessibilityLabel=/)
    expect(row).toMatch(/accessibilityRole="checkbox"/)
    expect(row).toMatch(/accessibilityState=\{\{ checked: item\.checked \}\}/)
    expect(row).toMatch(/formatHHmm/)
    expect(extraRow).toMatch(/accessibilityRole="checkbox"/)
    expect(extraRow).toMatch(/accessibilityState=\{\{ checked: item\.checked \}\}/)
  })

  it('uses 44 point targets (the title field too) and theme tokens, not literal colours', () => {
    expect(screen).toMatch(/MIN_TAP_TARGET/)
    expect(row).toMatch(/minHeight: MIN_TAP_TARGET,\n\s+fontSize: 17/)
    expect(screen + row + extraRow).not.toMatch(/#[0-9a-fA-F]{3,8}\b/)
    expect(screen + row + extraRow).not.toMatch(/rgba?\(/)
  })

  it('does not log what it read', () => {
    expect(screen).not.toMatch(/console\.|logError|logger/)
  })

  it('cannot leave with Done while an Undo runs', () => {
    const done = screen.slice(screen.indexOf('onPress={() => router.back()}'))
    expect(done.slice(0, 300)).toMatch(/disabled=\{busy\}/)
  })

  it('asks the AI service only through the hook that shows a parent what is sent, and only when there is one', () => {
    expect(screen).not.toMatch(/aiGuard|aiRuntime|generateJson/)
    expect(screen.match(/\bsend(?:Text|Photo)\(/g)).toHaveLength(2)
    expect(screen).toMatch(/\{provider\.photo \? \(/)
    expect(screen).toMatch(/\{provider\.text \? \(/)
    // The picker's copy of the photo is deleted on every way out.
    expect(screen).toMatch(/return await sendPhoto\(picked\.photo, signal\)\s*\} finally \{\s*if \(own\) discardPagePhotos\(\[picked\.photo\]\)/)
    expect(screen).toContain("const own = typeof source === 'string'")
    // Shared pictures are deleted when the screen closes, in the background, and when there is no service.
    expect(screen).toMatch(/service\.current\?\.abort\(\)\s*pages\.close\(\)/)
    expect(screen).toMatch(/if \(next !== 'background'\) return\s*pages\.discardRead\(\)/)
    expect(screen).toContain('if (!photoProvider) pages.discardRead()')
  })

  it('waits for the Settings reminder before Add, and re-reads the days after a date edit', () => {
    expect(screen).toMatch(/isPending: reminderPending/)
    expect(screen).toMatch(/canAddNow\(\{ selected: selectedCount, busy, checking, reminderPending \}\)/)
    expect(screen).toMatch(/setDays\(\(prev\) => daysWithEdited\(prev, saved\)\)/)
  })

  it('tells the event form which calendar it saves to, so the Color row hides for a device calendar', () => {
    expect(screen).toMatch(/defaultCalendarId=\{chosenCalendar\}/)
    expect(screen).toMatch(/fixedCalendar=\{deviceTarget && chosenTarget/)
  })

  it('shows the PDF page-limit note on the review screen too', () => {
    expect(screen).toMatch(/setSourceNote\(r\.note\)/)
    expect(screen).toContain('const findEvents = () => find(text, sourceNote)')
    expect(screen).toMatch(/setNotes\(pageNote \? \[\.\.\.parsed\.notes, pageNote\] : parsed\.notes\)/)
  })

  it('gives every row today, so a day outside the next 12 months shows its year', () => {
    expect(screen).toMatch(/<ReviewRow item=\{item\} today=\{todayKey\}/)
    expect(row).toMatch(/dayLabel\(when\.date, today\)/)
  })
})
