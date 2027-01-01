import { useCallback, useState } from 'react'
import { aiGuard } from '../components/ai/aiRuntime'
import { AI_ERRORS } from '../lib/ai/errors'
import { buildDocumentPayload } from '../lib/ai/payload'
import { giveAiConsent, readAiConsent, readAiModel, readAiReceiver } from '../lib/ai/settings'
import { consentState } from '../lib/ai/setup'
import type { DocumentItems, Receiver } from '../lib/ai/types'
import { getDb } from '../lib/db/client'
import { logError } from '../lib/logger'
import type { PickedPicture } from '../lib/media-limits'
import { writerWords } from '../lib/recipe-ideas/new-recipe-words'
import { useAiParent } from './useAiParent'
import { useQuestion } from './useQuestion'
import { useSendPhotos } from './useSendPhotos'

export type DocumentResult =
  /** `cut`: only the first part of the text was sent. */
  | { kind: 'read'; answer: DocumentItems; by: Receiver; cut: boolean }
  /** The sentence says why. */
  | { kind: 'failed'; text: string }
  /** Nobody agreed, or `signal` was aborted. There is nothing to say. */
  | { kind: 'stopped' }

const STOPPED = { kind: 'stopped' } as const
const failed = (text: string) => ({ kind: 'failed', text }) as const

/**
 * The only way a document leaves the device (#183): its text, or one photo of it through useSendPhotos. For a text, in this
 * order: a parent agrees to the consent text about documents when there is none for this service, sees this text and agrees
 * to send it, enters the PIN, and one request goes out. Nothing is remembered for the next document. The caller aborts
 * `signal` on Cancel, when the app goes to the background and when its screen closes.
 */
export function useSendDocument() {
  const parent = useAiParent()
  const photos = useSendPhotos()
  const text = useQuestion()
  const { ask } = text
  /** Who has the text now and has not answered yet. */
  const [asking, setAsking] = useState<Receiver | null>(null)

  const sendText = useCallback(
    async (written: string, signal: AbortSignal): Promise<DocumentResult> => {
      try {
        const d = await getDb()
        const to = await readAiReceiver(d)
        const model = to && (await readAiModel(d, to))
        if (!to || !model) return failed(AI_ERRORS.not_allowed)
        const closed = await aiGuard.closedReason(to, 'documents')
        // Nobody is asked for anything when no request could follow.
        if (closed && closed !== 'no_consent') return failed(closed === 'storage_not_ready' ? AI_ERRORS.storage_not_ready : AI_ERRORS.not_allowed)
        const { payload, cut } = buildDocumentPayload(written)
        if (payload.text === '') return failed(AI_ERRORS.not_prepared)
        const given = consentState(await readAiConsent(d), to, 'documents') === 'given'
        if (!given && !(await ask({ ask: 'consent', to, kind: 'documents' }, signal))) return STOPPED
        if (!(await ask({ ask: 'text', to, payload, cut }, signal))) return STOPPED
        // One PIN for both. Only after it is the consent stored, and only for the text that was on the sheet.
        if (!(await parent.request(`PIN to ${given ? '' : 'agree and '}send this text`, { consents: !given })) || signal.aborted) return STOPPED
        if (!given) await giveAiConsent(d, to, new Date(), 'documents')
        if (signal.aborted) return STOPPED
        setAsking(to)
        const result = await aiGuard.writer(to, model.id).generateJson('document', payload, signal)
        if (signal.aborted) return STOPPED
        if (result.ok) return { kind: 'read', answer: result.value, by: to, cut }
        // Nobody tapped Cancel: the consent was withdrawn, or the switch went off.
        return failed((result.code === 'cancelled' && writerWords(to).stopped) || result.message)
      } catch (error) {
        if (signal.aborted) return STOPPED
        logError('ai-document', error, { op: 'send' })
        return failed(AI_ERRORS.not_prepared)
      } finally {
        setAsking(null)
      }
    },
    [ask, parent],
  )

  const { send } = photos
  const sendPhoto = useCallback(
    async (photo: PickedPicture, signal: AbortSignal): Promise<DocumentResult> => {
      const result = await send('document_photo', [photo], signal)
      return result.kind === 'read' ? { ...result, cut: false } : result
    },
    [send],
  )

  // Only one of the two asks at a time, and the other one has no question to answer.
  const answer = (yes: boolean) => {
    text.answer(yes)
    photos.answer(yes)
  }
  const hide = () => {
    text.hide()
    photos.hide()
  }
  return { question: text.question ?? photos.question, preparing: photos.preparing, asking: asking ?? photos.asking, sendText, sendPhoto, answer, hide }
}
