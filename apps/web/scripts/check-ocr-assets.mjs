#!/usr/bin/env node
/**
 * Fail (exit 1) when any of the runtime OCR files is missing or empty. Run before
 * `next build` so a deployment can never ship a recipe scanner that 404s on its
 * engine. The list lives in ocr-assets.json next to the copy script.
 */
import { existsSync, readFileSync, statSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))
const manifest = JSON.parse(readFileSync(join(here, 'ocr-assets.json'), 'utf8'))
const dir = join(here, '..', 'public', 'ocr', manifest.version)

const problems = manifest.runtimeFiles.filter((rel) => {
  const path = join(dir, rel)
  return !existsSync(path) || statSync(path).size === 0
})

if (problems.length > 0) {
  console.error(
    `[ocr-assets] missing runtime OCR files in public/ocr/${manifest.version}:\n  ` +
      problems.join('\n  ') +
      '\nRun: node apps/web/scripts/copy-ocr-assets.mjs (after pnpm install).'
  )
  process.exit(1)
}
console.log(`[ocr-assets] ${manifest.runtimeFiles.length} runtime files present in public/ocr/${manifest.version}`)
