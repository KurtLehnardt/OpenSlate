#!/usr/bin/env node
/**
 * Run ESLint across the workspace and ratchet on the problem count.
 *
 * apps/web carries a substantial backlog of pre-existing lint errors. Wiring a
 * plain `eslint` into CI would paint the pipeline red on its first run for
 * reasons no single change is responsible for, and a red-by-default pipeline
 * gets ignored -- which is how this repo ended up with no CI at all.
 *
 * So: record today's counts, then fail when they grow. New code is held to
 * zero new problems; the backlog can be paid down separately, and every
 * payment lowers the ceiling.
 *
 * Counts are per package, so an improvement in one cannot mask a regression in
 * another.
 *
 * Usage:
 *   node .github/scripts/check-lint-baseline.mjs           # check
 *   node .github/scripts/check-lint-baseline.mjs --update  # rewrite baseline
 */

import { execFileSync } from 'node:child_process'
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const REPO_ROOT = fileURLToPath(new URL('../..', import.meta.url))
const BASELINE_FILE = '.github/lint-baseline.json'

const PACKAGES = [
  { name: '@openslate/web', dir: 'apps/web' },
  { name: '@openslate/mobile', dir: 'apps/mobile' },
  { name: '@openslate/shared', dir: 'packages/shared' },
]

function lint(dir) {
  const cwd = join(REPO_ROOT, dir)
  let stdout

  try {
    stdout = execFileSync(
      'npx',
      ['--no-install', 'eslint', '.', '--format', 'json'],
      { cwd, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe'] }
    )
  } catch (err) {
    // ESLint exits non-zero when it finds errors; the JSON is still on stdout.
    stdout = err.stdout
    if (!stdout) {
      console.error(`eslint failed to run in ${dir}:`)
      console.error(err.stderr || err.message)
      process.exit(1)
    }
  }

  let results
  try {
    results = JSON.parse(stdout)
  } catch {
    console.error(`Could not parse eslint JSON output from ${dir}.`)
    console.error(stdout.slice(0, 2000))
    process.exit(1)
  }

  const errors = results.reduce((n, r) => n + r.errorCount, 0)
  const warnings = results.reduce((n, r) => n + r.warningCount, 0)
  return { errors, warnings, results }
}

const current = {}
const detail = {}

for (const { name, dir } of PACKAGES) {
  const { errors, warnings, results } = lint(dir)
  current[name] = { errors, warnings }
  detail[name] = results
  console.log(`${name.padEnd(18)} ${errors} error(s), ${warnings} warning(s)`)
}

const baselinePath = join(REPO_ROOT, BASELINE_FILE)

if (process.argv.includes('--update')) {
  writeFileSync(baselinePath, JSON.stringify(current, null, 2) + '\n')
  console.log('\nLint baseline updated.')
  process.exit(0)
}

let baseline
try {
  baseline = JSON.parse(readFileSync(baselinePath, 'utf8'))
} catch {
  console.error(`\nMissing or unreadable baseline at ${BASELINE_FILE}.`)
  console.error('Run: node .github/scripts/check-lint-baseline.mjs --update')
  process.exit(1)
}

let regressed = false
let improved = false

for (const { name } of PACKAGES) {
  const base = baseline[name] ?? { errors: 0, warnings: 0 }
  const now = current[name]

  for (const kind of ['errors', 'warnings']) {
    if (now[kind] > base[kind]) {
      regressed = true
      console.error(
        `\n${name}: ${kind} went from ${base[kind]} to ${now[kind]}.`
      )
      // Name the files carrying them, newest offenders first.
      const offenders = detail[name]
        .filter((r) => (kind === 'errors' ? r.errorCount : r.warningCount) > 0)
        .sort(
          (a, b) =>
            (kind === 'errors' ? b.errorCount : b.warningCount) -
            (kind === 'errors' ? a.errorCount : a.warningCount)
        )
        .slice(0, 15)
      for (const r of offenders) {
        const n = kind === 'errors' ? r.errorCount : r.warningCount
        console.error(`  ${n.toString().padStart(3)}  ${r.filePath.replace(REPO_ROOT, '')}`)
      }
    } else if (now[kind] < base[kind]) {
      improved = true
    }
  }
}

if (regressed) {
  console.error(
    '\nESLint found more problems than the recorded baseline.\n' +
      'Fix the new ones. If you deliberately traded one rule for another,\n' +
      're-run with --update and explain the swap in the pull request.'
  )
  process.exit(1)
}

if (improved) {
  console.log(
    '\nBelow the baseline -- re-run with --update to lock in the improvement.'
  )
}

console.log('\nLint baseline check passed.')
