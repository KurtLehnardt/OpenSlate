#!/usr/bin/env node
/**
 * Keep `E2E_TEST_MODE` out of anything that is not a throwaway preview.
 *
 * When `E2E_TEST_MODE=true`, three separate layers stop doing their jobs:
 *   - lib/supabase/middleware.ts skips the auth check on every route,
 *   - lib/supabase/server.ts returns a stubbed client,
 *   - lib/supabase/admin.ts returns a mock service-role client.
 *
 * That is fine for a disposable test server and catastrophic anywhere a real
 * user can reach. The flag is a single string away from turning production
 * into an open door, so it gets a check rather than a convention.
 *
 * Two things are verified:
 *
 * 1. The build environment. If `E2E_TEST_MODE` is set to a truthy value, the
 *    deployment context must be a preview -- `VERCEL_ENV=preview`, or the
 *    explicit `ALLOW_E2E_TEST_MODE=true` escape hatch for a local run.
 *
 * 2. Committed files. `E2E_TEST_MODE=true` hardcoded into a config, env
 *    template, or deploy manifest would set the flag for everyone, so those
 *    are rejected outright. Test tooling and prose may mention it freely.
 */

import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join, relative, sep } from 'node:path'
import { fileURLToPath } from 'node:url'

const REPO_ROOT = fileURLToPath(new URL('../..', import.meta.url))

const TRUTHY = new Set(['true', '1', 'yes', 'on'])

/**
 * Paths allowed to set the flag: the Playwright runner that spawns its own
 * throwaway dev server, and the guard scripts and prose that discuss it.
 */
const ALLOWED_PREFIXES = [
  'apps/web/playwright.config.ts',
  'apps/web/e2e/',
  'apps/web/src/lib/e2e-helpers.ts',
  '.github/scripts/',
  'docs/',
]

const SKIP_DIRS = new Set([
  'node_modules',
  '.git',
  '.next',
  '.turbo',
  '.expo',
  'dist',
  'build',
  'android',
  'ios',
  'test-results',
  'playwright-report',
])

const TEXT_FILE = /\.(ts|tsx|js|jsx|mjs|cjs|json|ya?ml|sh|env|example|toml|Dockerfile)$/i
const EXTRA_FILES = new Set(['Dockerfile', 'Procfile', '.env.example'])

/** Assigns the flag a truthy value, as opposed to merely reading it. */
const ASSIGNMENT =
  /E2E_TEST_MODE\s*[:=]\s*["'`]?\s*(true|1|yes|on)\b/i

let failures = 0

function fail(message) {
  failures++
  console.error(`FAIL  ${message}`)
}

// ---------------------------------------------------------------------------
// 1. Build environment
// ---------------------------------------------------------------------------

const flag = (process.env.E2E_TEST_MODE ?? '').trim().toLowerCase()

if (TRUTHY.has(flag)) {
  const vercelEnv = (process.env.VERCEL_ENV ?? '').trim().toLowerCase()
  const escapeHatch = TRUTHY.has(
    (process.env.ALLOW_E2E_TEST_MODE ?? '').trim().toLowerCase()
  )

  if (vercelEnv === 'preview' || escapeHatch) {
    console.log(
      `E2E_TEST_MODE is set, and the context permits it ` +
        `(VERCEL_ENV=${vercelEnv || 'unset'}, ALLOW_E2E_TEST_MODE=${escapeHatch}).`
    )
  } else {
    fail(
      `E2E_TEST_MODE=${process.env.E2E_TEST_MODE} in a non-preview environment ` +
        `(VERCEL_ENV=${vercelEnv || 'unset'}).\n` +
        '      It disables the auth middleware and stubs out both Supabase\n' +
        '      clients. Unset it, or set ALLOW_E2E_TEST_MODE=true if this really\n' +
        '      is a throwaway environment.'
    )
  }
} else {
  console.log('E2E_TEST_MODE is not set in this environment.')
}

// ---------------------------------------------------------------------------
// 2. Committed files
// ---------------------------------------------------------------------------

function walk(dir, out = []) {
  for (const entry of readdirSync(dir)) {
    if (SKIP_DIRS.has(entry)) continue
    const full = join(dir, entry)
    if (statSync(full).isDirectory()) walk(full, out)
    else if (TEXT_FILE.test(entry) || EXTRA_FILES.has(entry)) out.push(full)
  }
  return out
}

let scanned = 0

for (const file of walk(REPO_ROOT)) {
  const rel = relative(REPO_ROOT, file).split(sep).join('/')
  if (ALLOWED_PREFIXES.some((p) => rel === p || rel.startsWith(p))) continue

  scanned++
  const lines = readFileSync(file, 'utf8').split('\n')
  lines.forEach((line, i) => {
    if (ASSIGNMENT.test(line)) {
      fail(
        `${rel}:${i + 1} hardcodes E2E_TEST_MODE to a truthy value.\n` +
          `      ${line.trim()}\n` +
          '      Only the Playwright runner may turn the auth bypass on, and\n' +
          '      only for the dev server it spawns itself.'
      )
    }
  })
}

console.log(`Scanned ${scanned} files for hardcoded E2E_TEST_MODE assignments.`)

if (failures > 0) {
  console.error(`\n${failures} E2E_TEST_MODE violation(s).`)
  process.exit(1)
}

console.log('E2E_TEST_MODE guard passed.')
