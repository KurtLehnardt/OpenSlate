/** What the event import says when the family's AI service reads the document (#183). Pure. */
import type { Receiver } from '../ai/types'
import { readerName } from '../recipe-import/service-words'

export const readTextLabel = (by: Receiver): string => `Read the text with ${readerName(by)}`
export const readPhotoLabel = (by: Receiver): string => `Read a photo with ${readerName(by)}`
export const SERVICE_HINT = 'This can also find chores and things to buy, and read schedules that the app reads poorly.'
export const readingDocumentText = (by: Receiver): string => `${readerName(by)} is reading. This can take up to a minute.`
/** After a shared text was searched without the service. `missing`: the service could find more, but is not there to be asked. */
export const noEventsText = (missing: boolean): string =>
  missing
    ? 'No events were found. Finding chores and list items needs AI, which a parent can set up in Settings.'
    : 'No events were found. Each one needs a date, and a time or a title on the same line.'
/** When there is nothing to review. `dropped`: how many were found, but were not valid. */
export const nothingFoundText = (by: Receiver, dropped: number): string =>
  dropped === 0
    ? `${readerName(by)} found no events, chores or list items in this.`
    : `${readerName(by)} found ${dropped === 1 ? '1 item, but it' : `${dropped} items, but they`} could not be read.`

/** Above the suggestions. `dropped`: how many could not be used. */
export function foundNotes(by: Receiver, { dropped, cut }: { dropped: number; cut: boolean }): string[] {
  return [
    `Read by ${readerName(by)}. It can make mistakes, so check each line against the document and tick what you want to add.`,
    ...(cut ? ['The text was long, so only its first part was read.'] : []),
    ...(dropped > 0 ? [`${dropped} more ${dropped === 1 ? 'suggestion' : 'suggestions'} could not be used.`] : []),
  ]
}
