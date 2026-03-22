// Re-export recurrence utilities from the shared package.
// This is the single source of truth — do NOT duplicate logic here.
export { expandRecurringEvents, buildRRule, describeRecurrence } from '@skylite/shared/src/utils/recurrence'
export type { RecurrenceEventInstance } from '@skylite/shared/src/utils/recurrence'

// Re-export the EventInstance type that the web app uses (alias of RecurrenceEventInstance)
import type { RecurrenceEventInstance } from '@skylite/shared/src/utils/recurrence'
export type EventInstance = RecurrenceEventInstance
