import { useCallback, useRef, useState } from 'react'
import { aiGuard } from '../components/ai/aiRuntime'
import { approvedPhoto, preparePhoto, type PhotoFile } from '../components/ai/preparePhoto'
import { AI_ERRORS } from '../lib/ai/errors'
import { photosFit } from '../lib/ai/payload'
import { giveAiConsent, readAiConsent, readAiModel, readAiReceiver } from '../lib/ai/settings'
import { consentState } from '../lib/ai/setup'
import type { PhotoAnswers, PhotoTask, PreparedPhoto, Receiver } from '../lib/ai/types'
import { deleteFileQuietly } from '../lib/backup/cache-files'
import { getDb } from '../lib/db/client'
import { logError } from '../lib/logger'
import { isSourceImageTooManyPixels, sourceImagePixelsMessage, type PickedPicture } from '../lib/media-limits'
import { writerWords } from '../lib/recipe-ideas/new-recipe-words'
import { useAiParent } from './useAiParent'

/** What a parent is asked, one after the other. */
export type PhotoQuestion = { ask: 'consent'; to: Receiver } | { ask: 'photos'; to: Receiver; task: PhotoTask; photos: readonly PhotoFile[] }

export type PhotosResult<K extends PhotoTask> =
  | { kind: 'read'; answer: PhotoAnswers[K]; by: Receiver }
  /** The sentence says why. */
  | { kind: 'failed'; text: string }
  /** Nobody agreed, or `signal` was aborted. There is nothing to say. */
  | { kind: 'stopped' }

export const PHOTO_UNREADABLE = 'This photo could not be made ready, so try another one.'
export const PREPARING_PHOTOS = 'Getting the photos ready.'
export const PHOTOS_TOO_LARGE = 'These photos are too large together, so use fewer photos.'
/** `agree`: there is no consent yet, and the PIN stands for it too. */
const pinTitle = (photos: number, agree: boolean) => `PIN to ${agree ? 'agree and ' : ''}send ${photos === 1 ? 'this photo' : 'these photos'}`
const STOPPED = { kind: 'stopped' } as const
const failed = (text: string) => ({ kind: 'failed', text }) as const

/**
 * The only way a photo leaves the device (lib/recipe-ideas/not-reachable.test.ts): photos in one request to the family's
 * AI service. In this order: the smaller copies are made, a parent agrees to the consent text when there is none for this
 * service, sees the copies and agrees to send them, enters the PIN, and one request goes out. Nothing of it is remembered
 * for the next photo. The copies are deleted on every way out, and at once when `signal` is aborted. The caller aborts `signal` on Cancel, when the app goes to
 * the background and when its screen closes; it keeps the originals or deletes them.
 */
export function useSendPhotos() {
  const parent = useAiParent()
  const [question, setQuestion] = useState<PhotoQuestion | null>(null)
  /** The smaller copies are being made. With several photos that takes a while on an old iPad. */
  const [preparing, setPreparing] = useState(false)
  /** Who has the photos now and has not answered yet. */
  const [asking, setAsking] = useState<Receiver | null>(null)
  const answering = useRef<((yes: boolean) => void) | null>(null)

  const ask = useCallback(
    (next: PhotoQuestion, signal: AbortSignal) =>
      new Promise<boolean>((resolve) => {
        const done = (yes: boolean) => {
          signal.removeEventListener('abort', no)
          answering.current = null
          setQuestion(null)
          resolve(yes && !signal.aborted)
        }
        const no = () => done(false)
        if (signal.aborted) return resolve(false)
        signal.addEventListener('abort', no)
        answering.current = done
        setQuestion(next)
      }),
    [],
  )

  const send = useCallback(
    async <K extends PhotoTask>(task: K, originals: readonly PickedPicture[], signal: AbortSignal): Promise<PhotosResult<K>> => {
      const files: PhotoFile[] = []
      const deleteCopies = () => {
        for (const { uri } of files) deleteFileQuietly(uri)
      }
      // Not only at the end: the PIN pad can stay up for as long as the app is in the background.
      signal.addEventListener('abort', deleteCopies)
      try {
        const d = await getDb()
        const to = await readAiReceiver(d)
        const model = to && (await readAiModel(d, to))
        if (!to || !model) return failed(AI_ERRORS.not_allowed)
        if (model.images === 'no') return failed(AI_ERRORS.no_images)
        const closed = await aiGuard.closedReason(to)
        // Nobody is asked for anything when no request could follow.
        if (closed && closed !== 'no_consent') return failed(closed === 'storage_not_ready' ? AI_ERRORS.storage_not_ready : AI_ERRORS.not_allowed)
        // Before the first one is decoded. A photo with an unknown size goes on, and one that cannot be read is said then.
        if (originals.some((p) => isSourceImageTooManyPixels(p.width, p.height))) return failed(sourceImagePixelsMessage())
        setPreparing(true)
        for (const { uri } of originals) {
          if (signal.aborted) return STOPPED
          try {
            files.push(await preparePhoto(uri))
          } catch (error) {
            logError('ai-photo', error, { op: 'prepare' })
            return signal.aborted ? STOPPED : failed(PHOTO_UNREADABLE)
          }
        }
        // Not after the PIN: nobody should agree to a request that cannot be made.
        if (!photosFit(files.map((f) => f.bytes))) return failed(files.length === 1 ? PHOTO_UNREADABLE : PHOTOS_TOO_LARGE)
        setPreparing(false)
        const given = consentState(await readAiConsent(d), to) === 'given'
        if (!given && !(await ask({ ask: 'consent', to }, signal))) return STOPPED
        if (!(await ask({ ask: 'photos', to, task, photos: files }, signal))) return STOPPED
        // One PIN for both. Only after it is the consent stored, and only for the text that was on the sheet.
        if (!(await parent.request(pinTitle(files.length, !given), { consents: !given })) || signal.aborted) return STOPPED
        if (!given) await giveAiConsent(d, to, new Date())
        const photos: PreparedPhoto[] = []
        for (const file of files) photos.push(await approvedPhoto(file))
        if (signal.aborted) return STOPPED
        setAsking(to)
        const writer = aiGuard.writer(to, model.id)
        const result = task === 'photo' ? await writer.readPhoto!(photos[0], signal) : await writer.readRecipe!(photos, signal)
        if (signal.aborted) return STOPPED
        if (result.ok) return { kind: 'read', answer: result.value as PhotoAnswers[K], by: to }
        // Nobody tapped Cancel: the consent was withdrawn, or the switch went off.
        return failed((result.code === 'cancelled' && writerWords(to).stopped) || result.message)
      } catch (error) {
        // The copies are gone then, so whatever needed one failed.
        if (signal.aborted) return STOPPED
        logError('ai-photo', error, { op: 'send' })
        return failed(AI_ERRORS.not_prepared)
      } finally {
        setPreparing(false)
        setAsking(null)
        signal.removeEventListener('abort', deleteCopies)
        // Again after an abort: a copy can have been finished since.
        deleteCopies()
      }
    },
    [ask, parent],
  )

  /** The answer of a sheet. It comes when the sheet is gone, so the PIN pad can appear. */
  const answer = useCallback((yes: boolean) => answering.current?.(yes), [])
  const hide = useCallback(() => setQuestion(null), [])
  return { question, preparing, asking, send, answer, hide }
}
