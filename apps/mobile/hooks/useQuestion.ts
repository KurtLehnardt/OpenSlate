import { useCallback, useRef, useState } from 'react'
import type { PhotoFile } from '../components/ai/preparePhoto'
import type { ConsentKind, DocumentPayload, PhotoTask, Receiver } from '../lib/ai/types'

/** What a parent is asked before something goes to an AI service, one after the other (components/ai/SendPhotoSheets.tsx). */
export type SendQuestion =
  | { ask: 'consent'; to: Receiver; kind: ConsentKind }
  | { ask: 'photos'; to: Receiver; task: PhotoTask; photos: readonly PhotoFile[] }
  /** `cut`: the text was too long, and `payload` has its first part. */
  | { ask: 'text'; to: Receiver; payload: DocumentPayload; cut: boolean }

/** One question at a time. It is answered with no when `signal` is aborted. */
export function useQuestion() {
  const [question, setQuestion] = useState<SendQuestion | null>(null)
  const answering = useRef<((yes: boolean) => void) | null>(null)

  const ask = useCallback(
    (next: SendQuestion, signal: AbortSignal) =>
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
  /** The answer of a sheet. It comes when the sheet is gone, so the PIN pad can appear. */
  const answer = useCallback((yes: boolean) => answering.current?.(yes), [])
  const hide = useCallback(() => setQuestion(null), [])
  return { question, ask, answer, hide }
}
