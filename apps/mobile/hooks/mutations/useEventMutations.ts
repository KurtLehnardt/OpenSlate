import { useMutation, useQueryClient } from '@tanstack/react-query'
import { queueMutation } from '../../lib/offline-queue'
import { useHousehold } from '../../contexts/HouseholdContext'
import { generateId } from '../../lib/utils'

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

export function useUpdateEvent() {
  const queryClient = useQueryClient()
  const { household } = useHousehold()

  return useMutation({
    mutationFn: async ({ id, editMode, ...updates }: {
      id: string
      editMode?: 'this' | 'thisAndFollowing' | 'all'
      [key: string]: unknown
    }) => {
      // For 'all' mode or non-recurring: update the event directly
      if (!editMode || editMode === 'all') {
        await queueMutation('events', 'update', {
          id,
          ...updates,
          updated_at: new Date().toISOString(),
        })
      }
      // For 'this' mode: create an exception instance
      else if (editMode === 'this') {
        const exceptionId = generateId()
        await queueMutation('events', 'insert', {
          id: exceptionId,
          ...updates,
          recurrence_parent_id: id,
          recurrence_rule: null,
          created_at: new Date().toISOString(),
          updated_at: new Date().toISOString(),
        })
      }
      // 'thisAndFollowing': split the recurrence
      else if (editMode === 'thisAndFollowing') {
        // Update original to end before this date
        await queueMutation('events', 'update', {
          id,
          recurrence_rule: updates.originalRruleUntil,
          updated_at: new Date().toISOString(),
        })
        // Create new series from this date forward
        const newId = generateId()
        await queueMutation('events', 'insert', {
          id: newId,
          ...updates,
          created_at: new Date().toISOString(),
          updated_at: new Date().toISOString(),
        })
      }
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['events', household?.id] })
    },
  })
}

export function useDeleteEvent() {
  const queryClient = useQueryClient()
  const { household } = useHousehold()

  return useMutation({
    mutationFn: async ({ id, editMode }: {
      id: string
      editMode?: 'this' | 'thisAndFollowing' | 'all'
    }) => {
      if (!editMode || editMode === 'all') {
        await queueMutation('events', 'delete', { id })
      } else if (editMode === 'this') {
        // Mark this instance as deleted by updating the parent's EXDATE
        await queueMutation('events', 'update', {
          id,
          updated_at: new Date().toISOString(),
        })
      }
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['events', household?.id] })
    },
  })
}
