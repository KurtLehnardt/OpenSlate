import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useHousehold } from '../../contexts/HouseholdContext'
import { getRepos } from '../../lib/db/client'
import {
  EVENT_FIELDS,
  createEvent,
  deleteEvent,
  updateEvent,
  type EditMode,
  type EventFields,
} from '../../lib/event-series'

/** NOT NULL columns: an undefined value there means "unchanged", never null. */
const NOT_NULL = new Set<string>(['title', 'start_time', 'all_day'])

/**
 * Keep only event columns. A key that is present with value `undefined` (how
 * EventForm reports a cleared optional field) becomes null so the column is
 * really cleared; absent keys are left alone.
 */
function pickEventFields(values: Record<string, unknown>): EventFields {
  const picked: Record<string, unknown> = {}
  for (const key of EVENT_FIELDS) {
    if (!(key in values)) continue
    if (values[key] !== undefined) picked[key] = values[key]
    else if (!NOT_NULL.has(key)) picked[key] = null
  }
  return picked as EventFields
}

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
      return createEvent(await getRepos(), household.id, pickEventFields(event))
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['events', household?.id] })
    },
  })
}

/**
 * `id` is the id the calendar showed: a plain event id, an occurrence id
 * (`${seriesId}~${yyyymmddThhmmss}`), or an override row's id. Resolves the
 * id the edited entry has afterwards.
 */
export function useUpdateEvent() {
  const queryClient = useQueryClient()
  const { household } = useHousehold()

  return useMutation({
    mutationFn: async ({
      id,
      editMode,
      occurrenceStart,
      ...rest
    }: {
      id: string
      editMode?: EditMode
      /** Start of the occurrence being edited when `id` is a series id. */
      occurrenceStart?: string
      [key: string]: unknown
    }) => updateEvent(await getRepos(), { id, editMode, occurrenceStart, fields: pickEventFields(rest) }),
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
    mutationFn: async ({
      id,
      editMode,
      occurrenceStart,
    }: {
      id: string
      editMode?: EditMode
      /** Start of the occurrence being removed when `id` is a series id. */
      occurrenceStart?: string
    }) => deleteEvent(await getRepos(), { id, editMode, occurrenceStart }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['events', household?.id] })
      queryClient.invalidateQueries({ queryKey: ['event'] })
    },
  })
}
