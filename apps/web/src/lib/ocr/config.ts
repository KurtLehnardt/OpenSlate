import manifest from '../../../scripts/ocr-assets.json'

/**
 * Where the OCR engine, worker and language data are served from.
 *
 * All same-origin paths under /ocr/<tesseract.js version> (copied there from
 * node_modules by scripts/copy-ocr-assets.mjs; the version comes from the shared
 * scripts/ocr-assets.json so the copy script and these URLs cannot drift). They
 * are passed to tesseract.js explicitly: left unset it would fetch from a public
 * CDN, which would send a third-party request and break offline use.
 */
export const OCR_ASSET_VERSION: string = manifest.version
const BASE = `/ocr/${OCR_ASSET_VERSION}`

export const OCR_PATHS = {
  workerPath: `${BASE}/worker.min.js`,
  /** Directory: tesseract.js picks the right .wasm.js build (relaxed SIMD, SIMD, plain) inside it. */
  corePath: `${BASE}/core`,
  langPath: `${BASE}/lang`,
} as const

export const OCR_LANGUAGE = 'eng'
/** tesseract.js OEM.LSTM_ONLY */
export const OCR_ENGINE_MODE = 1
