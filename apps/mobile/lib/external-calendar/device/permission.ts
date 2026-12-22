/**
 * Calendar access (R1). expo-calendar reports restricted access (Screen Time,
 * a managed iPad) the same way as a refusal, so there are three states.
 */
import * as Calendar from 'expo-calendar'

export type CalendarAccess = 'granted' | 'undetermined' | 'denied'

export interface PermissionResponseLike {
  status: string
  granted: boolean
  canAskAgain: boolean
}

export function accessFromResponse(response: PermissionResponseLike): CalendarAccess {
  if (response.granted || response.status === 'granted') return 'granted'
  if (response.status === 'undetermined') return 'undetermined'
  return 'denied'
}

/** The current state, without asking. Any failure of the system call reads as denied. */
export async function getCalendarAccess(): Promise<CalendarAccess> {
  try {
    return accessFromResponse(await Calendar.getCalendarPermissionsAsync())
  } catch {
    return 'denied'
  }
}

/** Show the system prompt (full access; the usage text comes from app.config.ts). */
export async function requestCalendarAccess(): Promise<CalendarAccess> {
  try {
    return accessFromResponse(await Calendar.requestCalendarPermissionsAsync())
  } catch {
    return 'denied'
  }
}

export interface AccessCopy {
  title: string
  body: string
  /** The button the screen shows, if any. */
  action: 'request' | 'open-settings' | null
  actionLabel: string | null
}

/** What the Calendars settings screen says for each state. */
export function describeAccess(access: CalendarAccess): AccessCopy {
  switch (access) {
    case 'granted':
      return {
        title: 'Calendar access is on',
        body: 'OpenSlate reads and writes the calendars you choose below, on this device only. Nothing is sent anywhere by OpenSlate.',
        action: null,
        actionLabel: null,
      }
    case 'undetermined':
      return {
        title: 'Show your device calendars',
        body:
          'OpenSlate can show events from the calendars on this device, such as iCloud, Google, Outlook and Exchange, ' +
          'and save new events to them. Events are read from and written to the device itself. Nothing is sent to OpenSlate ' +
          'or to anyone else by OpenSlate. You choose which calendars to show, and none are shown until you do.',
        action: 'request',
        actionLabel: 'Allow calendar access',
      }
    case 'denied':
      return {
        title: 'Calendar access is off',
        body:
          'OpenSlate cannot see the calendars on this device. It needs full access to show and change your events. ' +
          'To turn it on, open Settings, choose OpenSlate, then Calendars, and choose Full Calendar Access. ' +
          'If it says Add Events Only, that is not enough: OpenSlate cannot read events with it, so change it to Full Calendar Access. ' +
          'If the choice cannot be changed, it may be restricted, for example by Screen Time or by ' +
          'a device manager. OpenSlate works as usual without it.',
        action: 'open-settings',
        actionLabel: 'Open Settings',
      }
  }
}
