import { useMutation, useQueryClient } from '@tanstack/react-query'
import { queueMutation } from '../../lib/offline-queue'
import { db } from '../../lib/supabase'
import { useHousehold } from '../../contexts/HouseholdContext'
import { generateId } from '../../lib/utils'
import { withUntil } from '../../lib/recurrence'

export function useCreateEvent() {
  const queryClient = useQueryClient()
  const { household } = useHousehold()

  return useMutation({
    mutationFn: async (event: {
      title: string
      start_time: string
      end_time?: string
      all_day?: boolean
      location?: string
      description?: string
      member_id?: string
      color_override?: string
      recurrence_rule?: string
      reminder_minutes?: number
    }) => {
      if (!household?.id) throw new Error('No household')
      const id = generateId()
      await queueMutation('events', 'insert', {
        id,
        household_id: household.id,
        ...event,
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      })
      return id
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['events', household?.id] })
    },
  })
}

/** Columns that exist on `events`; anything else in an update payload is UI state. */
const EVENT_COLUMNS = new Set([
  'title',
  'description',
  'start_time',
  'end_time',
  'all_day',
  'location',
  'color_override',
  'recurrence_rule',
  'recurrence_parent_id',
  'reminder_minutes',
  'member_id',
])

function pickEventColumns(updates: Record<string, unknown>): Record<string, unknown> {
  const picked: Record<string, unknown> = {}
  for (const [key, value] of Object.entries(updates)) {
    if (EVENT_COLUMNS.has(key)) picked[key] = value
  }
  return picked
}

async function fetchEvent(id: string) {
  const { data, error } = await db
    .from('events')
    .select('id, household_id, start_time, recurrence_rule, recurrence_parent_id')
    .eq('id', id)
    .single()
  if (error) throw error
  return data
}

export function useUpdateEvent() {
  const queryClient = useQueryClient()
  const { household } = useHousehold()

  return useMutation({
    mutationFn: async ({ id, editMode, ...rest }: {
      id: string
      editMode?: 'this' | 'thisAndFollowing' | 'all'
      [key: string]: unknown
    }) => {
      const updates = pickEventColumns(rest)

      // For 'all' mode or non-recurring: update the event directly
      if (!editMode || editMode === 'all') {
        await queueMutation('events', 'update', {
          id,
          ...updates,
          updated_at: new Date().toISOString(),
        })
        return
      }

      const parent = await fetchEvent(id)

      // 'this': detach a single occurrence into its own exception row.
      if (editMode === 'this') {
        await queueMutation('events', 'insert', {
          id: generateId(),
          // household_id is NOT NULL — omitting it made every "edit this
          // occurrence" insert fail with 23502.
          household_id: parent.household_id ?? household?.id,
          ...updates,
          recurrence_parent_id: parent.recurrence_parent_id ?? id,
          recurrence_rule: null,
          created_at: new Date().toISOString(),
          updated_at: new Date().toISOString(),
        })
        return
      }

      // 'thisAndFollowing': close the original series just before this
      // occurrence, then start a new series from it.
      const splitAt = (updates.start_time as string | undefined) ?? parent.start_time
      const truncated = withUntil(parent.recurrence_rule, splitAt)

      if (truncated === null) {
        // The split point is at/before the series start, so nothing of the
        // original remains — rewrite it in place instead of orphaning it.
        await queueMutation('events', 'update', {
          id,
          ...updates,
          updated_at: new Date().toISOString(),
        })
        return
      }

      await queueMutation('events', 'update', {
        id,
        recurrence_rule: truncated,
        updated_at: new Date().toISOString(),
      })

      await queueMutation('events', 'insert', {
        id: generateId(),
        household_id: parent.household_id ?? household?.id,
        ...updates,
        recurrence_rule: (updates.recurrence_rule as string | undefined) ?? parent.recurrence_rule,
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      })
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['events', household?.id] })
      queryClient.invalidateQueries({ queryKey: ['event'] })
    },
  })
}

export function useDeleteEvent() {
  const queryClient = useQueryClient()
  const { household } = useHousehold()

  return useMutation({
    mutationFn: async ({ id, editMode, occurrenceStart }: {
      id: string
      editMode?: 'this' | 'thisAndFollowing' | 'all'
      /** Start of the occurrence being removed; defaults to the row's own start. */
      occurrenceStart?: string
    }) => {
      if (!editMode || editMode === 'all') {
        await queueMutation('events', 'delete', { id })
        return
      }

      const event = await fetchEvent(id)

      // A detached exception row (or a plain event) is just a row delete.
      if (!event.recurrence_rule) {
        await queueMutation('events', 'delete', { id })
        return
      }

      if (editMode === 'thisAndFollowing') {
        const splitAt = occurrenceStart ?? event.start_time
        const truncated = withUntil(event.recurrence_rule, splitAt)
        if (truncated === null) {
          // Nothing would remain of the series.
          await queueMutation('events', 'delete', { id })
          return
        }
        await queueMutation('events', 'update', {
          id,
          recurrence_rule: truncated,
          updated_at: new Date().toISOString(),
        })
        return
      }

      /*
       * editMode === 'this' on a live series needs an occurrence exclusion.
       * There is nowhere to store one: `events` has no EXDATE/excluded-dates
       * column, and stuffing an `EXDATE:` line into `recurrence_rule` breaks
       * `packages/shared/src/utils/recurrence.ts`, which parses with
       * `RRule.fromString` and throws on any non-RRULE property (the web
       * calendar would then render the whole series as a single event).
       *
       * Both of those live outside this PR's scope, so this reports the
       * limitation instead of the previous behaviour — bumping `updated_at`
       * and returning success while deleting nothing.
       */
      throw new Error(
        'Deleting a single occurrence of a repeating event is not supported yet. ' +
          'Delete the whole series, or use "This and following".'
      )
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['events', household?.id] })
      queryClient.invalidateQueries({ queryKey: ['event'] })
    },
  })
}
