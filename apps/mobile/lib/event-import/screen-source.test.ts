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
  })

  it('uses 44 point targets (the title field too) and theme tokens, not literal colours', () => {
    expect(screen).toMatch(/MIN_TAP_TARGET/)
    expect(row).toMatch(/minHeight: MIN_TAP_TARGET,\n\s+fontSize: 17/)
    expect(screen + row).not.toMatch(/#[0-9a-fA-F]{3,8}\b/)
    expect(screen + row).not.toMatch(/rgba?\(/)
  })

  it('does not log what it read', () => {
    expect(screen).not.toMatch(/console\.|logError|logger/)
  })
})
