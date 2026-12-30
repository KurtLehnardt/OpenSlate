import { useCallback, useRef } from 'react'
import { Alert } from 'react-native'
import { useQueryClient } from '@tanstack/react-query'
import { useHousehold } from '../contexts/HouseholdContext'
import { LOCAL_TARGET } from '../lib/external-calendar/device/constants'
import { createDeviceEvent, type DeviceEventInput } from '../lib/external-calendar/device/write'
import { useCreateEvent } from './mutations/useEventMutations'

/**
 * Saves what the event form gives for a new event, into OpenSlate or a calendar of the device. Resolves false when it was
 * not saved: the form stays open then, so that nothing is lost. `before` runs first, and nothing is saved when it fails.
 */
export function useSaveNewEvent(): (values: Record<string, unknown>, before?: () => Promise<void>) => Promise<boolean> {
  const queryClient = useQueryClient()
  const { timezone } = useHousehold()
  const createEvent = useCreateEvent()
  // One save at a time: the form does not wait for onSave, so a double tap would create the event twice.
  const submittingRef = useRef(false)
  return useCallback(
    async (values, before) => {
      if (submittingRef.current) return false
      submittingRef.current = true
      const calendarId = typeof values.calendar_id === 'string' ? values.calendar_id : LOCAL_TARGET
      try {
        await before?.()
        if (calendarId !== LOCAL_TARGET) {
          // Saved to the iPad's own calendar through EventKit; the views read it back live.
          if (!timezone) throw new Error('The household time zone is not known yet.')
          await createDeviceEvent(calendarId, values as unknown as DeviceEventInput, timezone)
          await queryClient.invalidateQueries({ queryKey: ['external-events'] })
        } else {
          await createEvent.mutateAsync(values as Parameters<typeof createEvent.mutateAsync>[0])
        }
        return true
      } catch (err) {
        Alert.alert('Could not save event', err instanceof Error ? err.message : 'Please try again.')
        return false
      } finally {
        submittingRef.current = false
      }
    },
    [createEvent, timezone, queryClient]
  )
}
