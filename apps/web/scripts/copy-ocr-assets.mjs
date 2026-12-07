#!/usr/bin/env node
/**
 * Copy the self-hosted OCR assets into public/ocr/<tesseract.js version>/ so the
 * browser never has to reach a third-party CDN (tesseract.js defaults to
 * cdn.jsdelivr.net) and a new library version gets a new, cache-safe URL.
 *
 * Source: the npm packages tesseract.js (worker), tesseract.js-core (WebAssembly
 * engine, three builds picked at runtime by CPU feature) and
 * @tesseract.js-data/eng (English language data, 4.0.0_best_int).
 *
 * tesseract.js-core is resolved from tesseract.js's OWN package folder, so this
 * works with any node-linker (hoisted or isolated).
 *
 * Runs from `postinstall`, `prebuild`, `build`, `dev`, and from next.config.ts at
 * build time, followed by check-ocr-assets.mjs, so a deployment that skips any
 * one of them still gets the files or fails loudly. Idempotent. The output
 * directory is git-ignored.
 *
 * Licenses: tesseract.js and tesseract.js-core are Apache-2.0; the traineddata
 * comes from tessdata_best (Apache-2.0), packaged by @tesseract.js-data/eng. The
 * license texts and a NOTICE are copied next to the assets.
 */
import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))
const manifest = JSON.parse(readFileSync(join(here, 'ocr-assets.json'), 'utf8'))
const root = join(here, '..', 'public', 'ocr')
const outDir = join(root, manifest.version)

const fromHere = createRequire(import.meta.url)

function pkgDir(name, resolver) {
  try {
    return dirname(resolver.resolve(`${name}/package.json`))
  } catch {
    console.error(`[ocr-assets] cannot resolve ${name}. Run pnpm install.`)
    process.exit(1)
  }
}

const tess = pkgDir('tesseract.js', fromHere)
// Resolve the core relative to tesseract.js itself (its own dependency), not from here.
const core = pkgDir('tesseract.js-core', createRequire(join(tess, 'package.json')))
const data = pkgDir('@tesseract.js-data/eng', fromHere)

const installed = JSON.parse(readFileSync(join(tess, 'package.json'), 'utf8')).version
if (installed !== manifest.version) {
  console.error(
    `[ocr-assets] tesseract.js ${installed} is installed but scripts/ocr-assets.json says ${manifest.version}. ` +
      'Update the manifest (the asset URL version) together with the dependency.'
  )
  process.exit(1)
}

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

// Drop older layouts and other versions so stale files are never served.
if (existsSync(root)) {
  for (const entry of readdirSync(root)) {
    if (entry !== manifest.version) rmSync(join(root, entry), { recursive: true, force: true })
  }
}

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

const coreVersion = JSON.parse(readFileSync(join(core, 'package.json'), 'utf8')).version
writeFileSync(
  join(outDir, 'NOTICE.txt'),
  [
    'Self-hosted OCR assets (copied by apps/web/scripts/copy-ocr-assets.mjs).',
    '',
    `tesseract.js ${installed} (Apache-2.0): worker.min.js`,
    `tesseract.js-core ${coreVersion} (Apache-2.0): core/*.wasm.js (WebAssembly build of Tesseract OCR)`,
    'tessdata_best eng.traineddata, via @tesseract.js-data/eng (Apache-2.0 data, MIT packaging): lang/eng.traineddata.gz',
    '',
    'License texts are in ./licenses and next to the worker.',
    '',
  ].join('\n')
)

console.log(`[ocr-assets] ${copied} file(s) copied, ${(bytes / 1024 / 1024).toFixed(1)} MB total in public/ocr/${manifest.version}`)
