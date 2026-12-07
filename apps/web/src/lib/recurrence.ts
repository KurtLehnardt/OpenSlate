/**
 * Recurrence helpers.
 *
 * The implementation lives in `@openslate/shared` so that web and mobile expand
 * the same RRULEs the same way. This module used to hold a byte-identical
 * second copy; it is now a re-export shim kept only so the existing
 * `@/lib/recurrence` import sites keep working.
 *
 * @deprecated Import from `@openslate/shared` directly. Once every call site has
 * moved, delete this file.
 */
export {
  expandRecurringEvents,
  buildRRule,
  describeRecurrence,
} from '@openslate/shared'

/** @deprecated Use `RecurrenceEventInstance` from `@openslate/shared`. */
export type { RecurrenceEventInstance as EventInstance } from '@openslate/shared'
