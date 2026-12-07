/**
 * Where the OCR engine, worker and language data are served from.
 *
 * All same-origin paths under /ocr (copied there from node_modules by
 * scripts/copy-ocr-assets.mjs). They are passed to tesseract.js explicitly:
 * left unset it would fetch from a public CDN, which would send a third-party
 * request and break offline use.
 */
export const OCR_PATHS = {
  workerPath: '/ocr/worker.min.js',
  /** Directory: tesseract.js picks the right .wasm.js build (relaxed SIMD, SIMD, plain) inside it. */
  corePath: '/ocr/core',
  langPath: '/ocr/lang',
} as const

export const OCR_LANGUAGE = 'eng'
/** tesseract.js OEM.LSTM_ONLY */
export const OCR_ENGINE_MODE = 1
