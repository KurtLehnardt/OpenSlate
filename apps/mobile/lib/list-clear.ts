/** Pure copy and counting for the "Clear checked" action on a list. */

const items = (n: number) => `${n} ${n === 1 ? 'item' : 'items'}`

/** How many of a list's items are checked. */
export function countChecked(list: readonly { checked: boolean }[]): number {
  let n = 0
  for (const item of list) if (item.checked) n += 1
  return n
}

/** The action's label, or null when there is nothing to clear (the action stays hidden). */
export function clearCheckedLabel(n: number): string | null {
  return n > 0 ? `Clear checked (${n})` : null
}

export function clearCheckedAccessibilityLabel(n: number): string {
  return `Clear checked. Removes ${items(n)} that ${n === 1 ? 'is' : 'are'} checked`
}

/** Title and message of the confirmation Alert. */
export function clearCheckedPrompt(n: number): { title: string; message: string } {
  return {
    title: 'Clear checked',
    message: `Remove ${n} checked ${n === 1 ? 'item' : 'items'}? This cannot be undone.`,
  }
}

/** Short confirmation shown after the items are gone; says so when the count changed under the user and nothing was left to remove. */
export function clearedMessage(removed: number): string {
  if (removed === 0) return 'No checked items to remove'
  return `Removed ${items(removed)}`
}
