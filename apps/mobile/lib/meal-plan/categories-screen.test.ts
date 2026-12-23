import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { findSettingsCategory } from '../settings/menu'

const MOBILE = join(import.meta.dirname, '..', '..')
const src = (rel: string) => readFileSync(join(MOBILE, rel), 'utf8')

describe('Meal categories settings screen (#307)', () => {
  const screen = src('app/settings/meal-categories.tsx')

  it('has its row under Tasks & meals and is registered in the layout', () => {
    const row = findSettingsCategory('tasks-meals')?.items.find((i) => i.route === '/settings/meal-categories')
    expect(row).toMatchObject({ label: 'Meal categories', subtitle: 'Names, colours and which ones show' })
    expect(src('app/_layout.tsx')).toContain('name="settings/meal-categories"')
  })

  it('is behind the admin gate, re-checked on every change', () => {
    expect(screen).toMatch(/useAdminGate\(/)
    expect(screen).toMatch(/showAdminControls\(currentMember, pinSet === true\)/)
    expect(screen).toMatch(/requireAdminAccess\(/)
  })

  it('draws the swatches as radio buttons named by their colour, with their selected state and a check mark', () => {
    expect(screen).toMatch(/accessibilityRole="radio"/)
    expect(screen).toMatch(/accessibilityLabel=\{SWATCH_LABELS\[swatch\]\}/)
    expect(screen).toMatch(/accessibilityState=\{\{ selected, checked: selected, disabled: locked \}\}/)
    expect(screen).toMatch(/accessibilityHint=\{`Colour for \$\{c\.name\}`\}/)
    expect(screen).toMatch(/readableOn\(fill\)/)
    expect(screen).toMatch(/name="checkmark"/)
    expect(screen).toMatch(/accessibilityRole="radiogroup"/)
  })

  it('every control is at least 44 points and labelled', () => {
    expect(screen).toMatch(/swatchButton: \{ width: MIN_TAP_TARGET, height: MIN_TAP_TARGET/)
    expect(screen).toMatch(/minHeight: MIN_TAP_TARGET/)
    for (const label of ['Show ${c.name} on the meal planner', 'Name for ${c.defaultName}', 'Reset names and colours']) expect(screen).toContain(label)
    expect(screen).toContain('Show on the meal planner')
    expect(screen).toContain('At least one meal stays shown.')
  })

  it('asks before hiding a category that has upcoming meals', () => {
    expect(screen).toMatch(/hideConfirmMessage\(/)
    expect(screen).toMatch(/listRange\(household\.id, householdTodayKey\(timezone\)/)
  })

  it('the grid, picker and Plan my week read the categories', () => {
    const grid = src('app/(tabs)/meals/index.tsx')
    expect(grid).toMatch(/shownCategories\(allCategories\)/)
    expect(grid).toMatch(/numberOfLines=\{1\}/)
    expect(grid).toMatch(/accessibilityLabel=\{c\.name\}/)
    expect(src('components/meals/PlanOptionsPanel.tsx')).toMatch(/shownCategories\(/)
    expect(src('lib/meal-plan/week-groceries.ts')).toMatch(/isHidden\(categories, m\.meal_type\)/)
  })
})
