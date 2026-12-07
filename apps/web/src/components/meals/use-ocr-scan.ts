'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { prepareImageForOcr } from '@/lib/ocr/preprocess'
import { assessOcrText, recognizeText, type OcrProgress } from '@/lib/ocr/recognize'
import { OcrError, ocrErrorMessage } from '@/lib/ocr/errors'

export type OcrScanState =
  | { kind: 'idle' }
  | { kind: 'running'; progress: OcrProgress }
  | { kind: 'done'; text: string }
  | { kind: 'error'; message: string; cancelled: boolean }

/**
 * Runs the on-device photo to text pipeline: prepare the image on a canvas, then
 * OCR it with tesseract.js (loaded only now). Cancel aborts at any stage.
 */
export function useOcrScan() {
  const [state, setState] = useState<OcrScanState>({ kind: 'idle' })
  const controller = useRef<AbortController | null>(null)

  const cancel = useCallback(() => {
    controller.current?.abort()
  }, [])

  const reset = useCallback(() => {
    controller.current?.abort()
    controller.current = null
    setState({ kind: 'idle' })
  }, [])

  // Leaving the screen stops the work.
  useEffect(() => () => controller.current?.abort(), [])

  const start = useCallback(async (file: File) => {
    controller.current?.abort()
    const ctl = new AbortController()
    controller.current = ctl
    const guarded = (next: OcrScanState) => {
      if (controller.current === ctl) setState(next)
    }

    guarded({
      kind: 'running',
      progress: { phase: 'preparing', phaseProgress: 0, overall: 0, label: 'Preparing the photo' },
    })
    try {
      const prepared = await prepareImageForOcr(file)
      if (ctl.signal.aborted) throw new OcrError('cancelled', 'Cancelled.')

      const { text } = await recognizeText(prepared.blob, {
        signal: ctl.signal,
        onProgress: (progress) => guarded({ kind: 'running', progress }),
      })
      if (!assessOcrText(text).ok) {
        throw new OcrError('no_text', 'No readable text.')
      }
      guarded({ kind: 'done', text })
    } catch (e) {
      const cancelled = e instanceof OcrError && e.code === 'cancelled'
      guarded({ kind: 'error', message: ocrErrorMessage(e), cancelled })
    }
  }, [])

  return { state, start, cancel, reset }
}
