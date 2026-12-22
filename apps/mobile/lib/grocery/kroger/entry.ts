/** Whether a list shows the "Send to Kroger" button, and what tapping it does. Shopping lists only, and only with Labs on. */
import { isShoppingList } from '../../list-types'

export type EntryDecision = 'hidden' | 'open' | 'setup'

/** Whether a list shows the button at all: Labs on and a shopping list. Whether the user is connected only decides what the tap does. */
export function entryVisible(input: { labsOn: boolean; listType: string | null | undefined }): boolean {
  return input.labsOn && isShoppingList({ list_type: input.listType })
}

export function decideEntry(input: { labsOn: boolean; listType: string | null | undefined; connected: boolean; storeChosen: boolean }): EntryDecision {
  if (!entryVisible(input)) return 'hidden'
  return input.connected && input.storeChosen ? 'open' : 'setup'
}

export function setupMessage(connected: boolean, storeChosen: boolean): string {
  if (!connected) return 'Connect your Kroger account first, in More > Tasks & meals > Grocery store.'
  if (!storeChosen) return 'Choose your Kroger store first, in More > Tasks & meals > Grocery store.'
  return ''
}
