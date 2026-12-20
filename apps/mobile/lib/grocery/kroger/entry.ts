/** Whether a list shows the "Send to Kroger" button, and what tapping it does. Shopping lists only, and only with Labs on. */
import { isShoppingList } from '../../list-types'

export type EntryDecision = 'hidden' | 'open' | 'setup'

export function decideEntry(input: { labsOn: boolean; listType: string | null | undefined; connected: boolean; storeChosen: boolean }): EntryDecision {
  if (!input.labsOn) return 'hidden'
  if (!isShoppingList({ list_type: input.listType })) return 'hidden'
  return input.connected && input.storeChosen ? 'open' : 'setup'
}

export function setupMessage(connected: boolean, storeChosen: boolean): string {
  if (!connected) return 'Connect your Kroger account first, in Settings, Grocery store.'
  if (!storeChosen) return 'Choose your Kroger store first, in Settings, Grocery store.'
  return ''
}
