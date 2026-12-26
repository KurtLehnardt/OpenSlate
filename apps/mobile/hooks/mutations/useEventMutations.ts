import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useHousehold } from '../../contexts/HouseholdContext'
import { getRepos } from '../../lib/db/client'
import {
  createEvent,
  deleteEvent,
  eventFieldsFromForm,
  updateEvent,
  type EditMode,
} from '../../lib/event-series'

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
      /** Every member (schema v4), primary first. */
      memberIds?: string[]
      color_override?: string
      recurrence_rule?: string
      reminder_minutes?: number
      /** Show the days left to it (#248). */
      countdown?: boolean
    }) => {
      if (!household?.id) throw new Error('No household')
      return createEvent(await getRepos(), household.id, eventFieldsFromForm(event))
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
    }) => updateEvent(await getRepos(), { id, editMode, occurrenceStart, fields: eventFieldsFromForm(rest) }),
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
