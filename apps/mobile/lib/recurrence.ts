/**
 * RRULE helpers for splitting recurring events.
 *
 * `packages/shared/src/utils/recurrence.ts` parses rules with
 * `RRule.fromString`, which accepts a single RRULE line only — so everything
 * here keeps the stored value as one `RRULE:...` line.
 */

/** Format a date as an RFC 5545 UTC timestamp, e.g. `20260914T095959Z`. */
export function toRRuleUtcStamp(date: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0')
  return (
    `${date.getUTCFullYear()}${pad(date.getUTCMonth() + 1)}${pad(date.getUTCDate())}` +
    `T${pad(date.getUTCHours())}${pad(date.getUTCMinutes())}${pad(date.getUTCSeconds())}Z`
  )
}

/**
 * Close a recurrence rule just before `splitAt`.
 *
 * `useUpdateEvent`'s `thisAndFollowing` branch previously wrote
 * `updates.originalRruleUntil`, which no caller ever supplied — so the rule was
 * always overwritten with `undefined` and the original series lost its
 * recurrence entirely.
 *
 * @returns the rewritten rule, or `null` when nothing of the series would
 *          remain (i.e. the split point is at or before the first occurrence).
 */
export function withUntil(rule: string | null | undefined, splitAt: string): string | null {
  if (!rule) return null

  const splitDate = new Date(splitAt)
  if (Number.isNaN(splitDate.getTime())) return rule

  // UNTIL is inclusive, so stop one second before the occurrence being split off.
  const until = new Date(splitDate.getTime() - 1000)

  const hasPrefix = /^RRULE:/i.test(rule)
  const body = rule.replace(/^RRULE:/i, '')

  const parts = body
    .split(';')
    .map((part) => part.trim())
    .filter(Boolean)
    // COUNT and UNTIL are mutually exclusive in RFC 5545.
    .filter((part) => !/^(UNTIL|COUNT)=/i.test(part))

  if (parts.length === 0) return null

  parts.push(`UNTIL=${toRRuleUtcStamp(until)}`)
  return `${hasPrefix ? 'RRULE:' : ''}${parts.join(';')}`
}
