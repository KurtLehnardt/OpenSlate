/**
 * The "which events does this apply to" prompt of the event form for a
 * repeating event (R6.4): its options, which button cancels and which choice
 * each button means. Pure, so it is tested without the form.
 *
 * An event in the iPad's calendars has two choices (EventKit spans this event
 * or this and all later ones); an OpenSlate event has three.
 */
import type { EditMode } from '@skylite/shared'

export interface EditPrompt {
  modes: EditMode[]
  /** The action sheet's button labels, one per mode. */
  labels: string[]
  /** The same choices as an Alert's button labels. */
  alertLabels: string[]
  /** The index of the Cancel button (after the choices). */
  cancelIndex: number
  /** The index shown as destructive, for a delete. */
  destructiveIndex: number | undefined
}

export function editPrompt(action: 'save' | 'delete', deviceEvent: boolean): EditPrompt {
  const verb = action === 'save' ? 'Edit' : 'Delete'
  const modes: EditMode[] = deviceEvent ? ['this', 'thisAndFollowing'] : ['this', 'thisAndFollowing', 'all']
  const labels = deviceEvent
    ? [`${verb} this event only`, 'All future events']
    : [`${verb} this event only`, 'This and following events', 'All events']
  return {
    modes,
    labels,
    alertLabels: labels.map((label, i) => (i === 0 ? 'This event only' : label)),
    cancelIndex: labels.length,
    destructiveIndex: action === 'delete' ? 0 : undefined,
  }
}

/** The choice a pressed button means, or null for Cancel, which must do nothing. */
export function modeForButton(prompt: EditPrompt, index: number): EditMode | null {
  return Number.isInteger(index) && index >= 0 && index < prompt.modes.length ? prompt.modes[index] : null
}
