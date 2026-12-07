#!/usr/bin/env node
/**
 * Copy the self-hosted OCR assets into public/ocr so the browser never has to
 * reach a third-party CDN (tesseract.js defaults to cdn.jsdelivr.net).
 *
 * Source: the npm packages tesseract.js (worker), tesseract.js-core (WebAssembly
 * engine, three builds picked at runtime by CPU feature) and
 * @tesseract.js-data/eng (English language data, 4.0.0_best_int).
 *
 * Runs from `postinstall`, `dev` and `build`. Idempotent: files whose size
 * already matches are left alone. The output directory is git-ignored.
 *
 * Licenses: tesseract.js and tesseract.js-core are Apache-2.0; the traineddata
 * comes from tessdata_best (Apache-2.0), packaged by @tesseract.js-data/eng. The
 * license texts and a NOTICE are copied next to the assets.
 */
import { copyFileSync, existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const require = createRequire(import.meta.url)
const here = dirname(fileURLToPath(import.meta.url))
const outDir = join(here, '..', 'public', 'ocr')

function pkgDir(name) {
  return dirname(require.resolve(`${name}/package.json`))
}

const tess = pkgDir('tesseract.js')
const core = pkgDir('tesseract.js-core')
const data = pkgDir('@tesseract.js-data/eng')

const plan = [
  [join(tess, 'dist', 'worker.min.js'), 'worker.min.js'],
  [join(tess, 'dist', 'worker.min.js.LICENSE.txt'), 'worker.min.js.LICENSE.txt'],
  // Only the LSTM builds: the app runs the LSTM engine (createWorker OEM 1).
  [join(core, 'tesseract-core-relaxedsimd-lstm.wasm.js'), 'core/tesseract-core-relaxedsimd-lstm.wasm.js'],
  [join(core, 'tesseract-core-simd-lstm.wasm.js'), 'core/tesseract-core-simd-lstm.wasm.js'],
  [join(core, 'tesseract-core-lstm.wasm.js'), 'core/tesseract-core-lstm.wasm.js'],
  [join(data, '4.0.0_best_int', 'eng.traineddata.gz'), 'lang/eng.traineddata.gz'],
  [join(tess, 'LICENSE.md'), 'licenses/tesseract.js-LICENSE.md'],
  [join(core, 'LICENSE'), 'licenses/tesseract.js-core-LICENSE'],
]

let copied = 0
let bytes = 0
for (const [from, rel] of plan) {
  if (!existsSync(from)) {
    console.error(`[ocr-assets] missing source file: ${from}`)
    process.exit(1)
  }
  const to = join(outDir, rel)
  mkdirSync(dirname(to), { recursive: true })
  const size = statSync(from).size
  bytes += size
  if (existsSync(to) && statSync(to).size === size) continue
  copyFileSync(from, to)
  copied++
}

const version = JSON.parse(readFileSync(join(tess, 'package.json'), 'utf8')).version
const coreVersion = JSON.parse(readFileSync(join(core, 'package.json'), 'utf8')).version
writeFileSync(
  join(outDir, 'NOTICE.txt'),
  [
    'Self-hosted OCR assets (copied by apps/web/scripts/copy-ocr-assets.mjs).',
    '',
    `tesseract.js ${version} (Apache-2.0): worker.min.js`,
    `tesseract.js-core ${coreVersion} (Apache-2.0): core/*.wasm.js (WebAssembly build of Tesseract OCR)`,
    'tessdata_best eng.traineddata, via @tesseract.js-data/eng (Apache-2.0 data, MIT packaging): lang/eng.traineddata.gz',
    '',
    'License texts are in ./licenses and next to the worker.',
    '',
  ].join('\n')
)

console.log(`[ocr-assets] ${copied} file(s) copied, ${(bytes / 1024 / 1024).toFixed(1)} MB total in public/ocr`)
