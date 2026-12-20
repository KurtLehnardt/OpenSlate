import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

// There is no React renderer in this repo, so these read the screen source (as calendar-screen-a11y does).
const read = (...p: string[]) => readFileSync(join(import.meta.dirname, '..', '..', ...p), 'utf8')
const screen = read('app', 'event', 'import.tsx')
const row = read('components', 'event-import', 'ReviewRow.tsx')
const calendar = read('app', '(tabs)', 'calendar', 'index.tsx')

describe('import events screen', () => {
  it('is reached from the Calendar plus menu, which still offers New event', () => {
    expect(calendar).toMatch(/text: 'New event'/)
    expect(calendar).toMatch(/text: 'Import events'[^\n]*\/event\/import/)
  })

  it('gates its sheet with usePresented', () => {
    expect(screen).toMatch(/usePresented\(editingId !== null\)/)
    expect(screen).toMatch(/<Modal visible=\{editorVisible\}/)
  })

  it('saves only inside the Add handler, never while parsing or reviewing', () => {
    const writes = [...screen.matchAll(/createEvent\(|createDeviceEvent\(/g)]
    expect(writes).toHaveLength(2)
    // Both writers sit in the deps object that only addBatch calls.
    expect(screen.indexOf('createLocal:')).toBeGreaterThan(screen.indexOf('const deps'))
    expect(screen).toMatch(/addBatch\(items,/)
    const find = screen.slice(screen.indexOf('const findEvents'), screen.indexOf('// ---- Reviewing'))
    expect(find).not.toMatch(/createEvent|createDeviceEvent|addBatch/)
  })

  it('labels every button, checkbox and field, and shows times through the time setting', () => {
    const buttons = screen.split('<TouchableOpacity').slice(1).map((s) => s.slice(0, s.indexOf('</TouchableOpacity>')))
    expect(buttons.length).toBeGreaterThan(5)
    for (const b of buttons) expect(b, b.slice(0, 80)).toMatch(/accessibilityLabel=/)
    expect(row).toMatch(/accessibilityRole="checkbox"/)
    expect(row).toMatch(/accessibilityState=\{\{ checked: item\.checked \}\}/)
    expect(row).toMatch(/formatHHmm/)
  })

  it('uses 44 point targets and theme tokens, not literal colours', () => {
    expect(screen).toMatch(/MIN_TAP_TARGET/)
    expect(row).toMatch(/MIN_TAP_TARGET/)
    expect(screen + row).not.toMatch(/#[0-9a-fA-F]{3,8}\b/)
    expect(screen + row).not.toMatch(/rgba?\(/)
  })

  it('does not log what it read', () => {
    expect(screen).not.toMatch(/console\.|logError|logger/)
  })
})
