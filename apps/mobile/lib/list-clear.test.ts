import { describe, expect, it } from 'vitest'
import {
  clearCheckedAccessibilityLabel,
  clearCheckedLabel,
  clearCheckedPrompt,
  clearedMessage,
  countChecked,
} from './list-clear'

describe('list clear checked copy', () => {
  it('counts checked items', () => {
    expect(countChecked([])).toBe(0)
    expect(countChecked([{ checked: false }, { checked: true }, { checked: true }])).toBe(2)
  })

  it('hides the label at zero and shows the count otherwise', () => {
    expect(clearCheckedLabel(0)).toBeNull()
    expect(clearCheckedLabel(3)).toBe('Clear checked (3)')
  })

  it('words the confirmation with the count', () => {
    expect(clearCheckedPrompt(3).message).toBe('Remove 3 checked items? This cannot be undone.')
    expect(clearCheckedPrompt(1).message).toBe('Remove 1 checked item? This cannot be undone.')
  })

  it('words the result and the accessibility label', () => {
    expect(clearedMessage(2)).toBe('Removed 2 items')
    expect(clearedMessage(1)).toBe('Removed 1 item')
    expect(clearedMessage(0)).toBe('No checked items to remove')
    expect(clearCheckedAccessibilityLabel(1)).toBe('Clear checked. Removes 1 item that is checked')
    expect(clearCheckedAccessibilityLabel(4)).toBe('Clear checked. Removes 4 items that are checked')
  })
})
