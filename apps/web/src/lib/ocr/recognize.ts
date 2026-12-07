/**
 * Run tesseract.js in the browser. The library is loaded with a dynamic import
 * only when a photo is picked, and everything (worker, engine, language data)
 * comes from this site, so the image never leaves the device.
 */
import { OCR_ENGINE_MODE, OCR_LANGUAGE, OCR_PATHS } from './config'
import { OcrError } from './errors'

export type OcrPhase = 'preparing' | 'engine' | 'language' | 'recognizing'

export interface OcrProgress {
  phase: OcrPhase
  /** Progress inside the current phase, 0..1. */
  phaseProgress: number
  /** Overall progress, 0..1, for one progress bar. */
  overall: number
  label: string
}

/** The slice of tesseract.js this module uses (also what tests mock). */
export interface TesseractWorkerLike {
  recognize(image: Blob): Promise<{ data: { text: string; confidence?: number } }>
  terminate(): Promise<unknown>
}
export interface TesseractLike {
  createWorker(
    langs: string,
    oem: number,
    options: Record<string, unknown>
  ): Promise<TesseractWorkerLike>
}

export interface RecognizeOptions {
  onProgress?: (p: OcrProgress) => void
  signal?: AbortSignal
  /** Test seam: replaces the dynamic import of tesseract.js. */
  loadTesseract?: () => Promise<TesseractLike>
}

export interface RecognizeResult {
  text: string
  confidence: number
}

const WEIGHTS = { engine: [0, 0.15], language: [0.15, 0.35], recognizing: [0.35, 1] } as const

/** Map a tesseract.js logger message to a phase and overall progress. Pure. */
export function mapOcrStatus(status: string, progress: number): OcrProgress | null {
  const p = Number.isFinite(progress) ? Math.min(1, Math.max(0, progress)) : 0
  const s = status.toLowerCase()
  let phase: 'engine' | 'language' | 'recognizing'
  let label: string
  if (s.includes('tesseract core') || s.includes('initializing tesseract')) {
    phase = 'engine'
    label = 'Starting the text reader'
  } else if (s.includes('language') || s.includes('traineddata') || s.includes('initializing api')) {
    phase = 'language'
    label = 'Loading language data'
  } else if (s.includes('recogniz')) {
    phase = 'recognizing'
    label = 'Reading the text'
  } else {
    return null
  }
  const [from, to] = WEIGHTS[phase]
  return { phase, phaseProgress: p, overall: from + (to - from) * p, label }
}

async function defaultLoader(): Promise<TesseractLike> {
  const mod = await import('tesseract.js')
  // CommonJS package: the API is on the default export or on the namespace itself.
  const api = (mod as { default?: unknown }).default ?? mod
  return api as unknown as TesseractLike
}

/**
 * Words that identify an OCR result as usable. Fewer than this many letters is
 * treated as "no text found" (a blank wall, a blurry shot).
 */
export const MIN_LETTERS = 15

export function assessOcrText(text: string): { ok: boolean; letters: number } {
  const letters = (text.match(/[A-Za-z]/g) ?? []).length
  return { ok: letters >= MIN_LETTERS, letters }
}

export async function recognizeText(image: Blob, options: RecognizeOptions = {}): Promise<RecognizeResult> {
  const { onProgress, signal, loadTesseract = defaultLoader } = options
  if (signal?.aborted) throw new OcrError('cancelled', 'Cancelled.')

  onProgress?.({ phase: 'engine', phaseProgress: 0, overall: 0, label: 'Starting the text reader' })

  let tesseract: TesseractLike
  try {
    tesseract = await loadTesseract()
  } catch {
    throw new OcrError('engine_failed', 'The text reader could not be loaded.')
  }
  if (signal?.aborted) throw new OcrError('cancelled', 'Cancelled.')

  let worker: TesseractWorkerLike | undefined
  let aborted = false
  let rejectAbort: ((e: OcrError) => void) | undefined
  const abortPromise = new Promise<never>((_, reject) => {
    rejectAbort = reject
  })
  // Avoid an unhandled rejection when the race below has already settled.
  abortPromise.catch(() => {})
  const onAbort = () => {
    aborted = true
    // Killing the worker stops recognition immediately; its pending promise never settles.
    void worker?.terminate().catch(() => {})
    rejectAbort?.(new OcrError('cancelled', 'Cancelled.'))
  }
  signal?.addEventListener('abort', onAbort, { once: true })

  try {
    const created = tesseract.createWorker(OCR_LANGUAGE, OCR_ENGINE_MODE, {
      workerPath: OCR_PATHS.workerPath,
      corePath: OCR_PATHS.corePath,
      langPath: OCR_PATHS.langPath,
      gzip: true,
      // Load the worker straight from our own origin instead of a blob wrapper.
      workerBlobURL: false,
      // Keep the downloaded language data in IndexedDB after the first run.
      cacheMethod: 'write',
      logger: (m: { status?: string; progress?: number }) => {
        if (aborted) return
        const mapped = mapOcrStatus(String(m?.status ?? ''), Number(m?.progress ?? 0))
        if (mapped) onProgress?.(mapped)
      },
    })
    // A worker that finishes starting after a cancel must not be left running.
    created.then(
      (w) => {
        if (aborted) void w.terminate().catch(() => {})
      },
      () => {}
    )
    worker = await Promise.race([created, abortPromise])
    if (aborted) throw new OcrError('cancelled', 'Cancelled.')

    const result = await Promise.race([worker.recognize(image), abortPromise])
    const text = (result.data.text ?? '').toString()
    onProgress?.({ phase: 'recognizing', phaseProgress: 1, overall: 1, label: 'Done' })
    return { text, confidence: Number(result.data.confidence ?? 0) }
  } catch (e) {
    if (e instanceof OcrError) throw e
    throw new OcrError('engine_failed', e instanceof Error ? e.message : 'OCR failed.')
  } finally {
    signal?.removeEventListener('abort', onAbort)
    if (!aborted) void worker?.terminate().catch(() => {})
  }
}
