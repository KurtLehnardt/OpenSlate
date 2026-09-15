#!/usr/bin/env node
/**
 * Ratchet on unguarded `createAdminClient()` call sites.
 *
 * `createAdminClient()` returns a service-role Supabase client. Service-role
 * keys bypass row-level security entirely, so every call site is responsible
 * for proving, in application code, that the caller belongs to the household
 * whose rows it is about to touch. Forget that and the endpoint will happily
 * read or write another household's data.
 *
 * There is a large existing population of call sites with no visible guard,
 * and clearing it is not this check's job. What this check does is stop the
 * population from growing: it counts today's unguarded sites, compares against
 * a committed baseline, and fails when the count goes up.
 *
 * Lower the baseline as you fix them. Never raise it without saying why in the
 * pull request.
 *
 * Heuristic -- a call site counts as guarded when, within WINDOW lines either
 * side, the file contains either:
 *   - a `members` table lookup keyed on `user_id` (the caller-membership
 *     check), or
 *   - a machine-to-machine gate: CRON_SECRET, a bearer token, or a provider
 *     webhook signature.
 *
 * This is a grep, not a proof. It cannot tell a real check from one that
 * ignores its own result. It is a tripwire for the obvious omission, not an
 * authorisation audit -- treat a pass as "nothing blatant", not "safe".
 *
 * KNOWN GAPS -- read before trusting a green run. All three cause this check to
 * report FEWER problems than exist; none of them can invent a problem that is
 * not there. That is why it still works as a ratchet, and why the CI step is
 * named "advisory". Fixing them is deliberately left to a follow-up change, so
 * that the baseline churn is separate from the introduction of the check.
 *
 *   1. `export` lines are skipped entirely. The filter that drops the import of
 *      `createAdminClient` also drops any line beginning with `export`, so a
 *      module-level `export const admin = createAdminClient()` is never counted,
 *      guarded or not. Anything reached through that export is invisible here.
 *
 *   2. The pass/fail gate is the GLOBAL total, not the per-file baseline it
 *      prints. A new unguarded site in one file is cancelled out by a fixed one
 *      anywhere else and the run stays green -- the per-file "files that grew"
 *      breakdown is only rendered once the total has already risen. Per-file
 *      enforcement would catch the swap; the total does not.
 *
 *   3. `isGuarded()` matches raw source text, comments included. The +/-WINDOW
 *      line slice is joined and regex-tested as-is, with no attempt to strip
 *      comments or string literals, so a comment that merely mentions
 *      CRON_SECRET -- or a commented-out members lookup -- is enough to mark a
 *      genuinely unguarded call site as guarded.
 *
 * The baseline records per-file counts rather than line numbers, so ordinary
 * edits do not churn it.
 *
 * Usage:
 *   node .github/scripts/check-admin-client-guards.mjs           # check
 *   node .github/scripts/check-admin-client-guards.mjs --list    # file:line list
 *   node .github/scripts/check-admin-client-guards.mjs --update  # rewrite baseline
 */

import { readFileSync, writeFileSync, readdirSync, statSync } from 'node:fs'
import { join, relative, sep } from 'node:path'
import { fileURLToPath } from 'node:url'

const REPO_ROOT = fileURLToPath(new URL('../..', import.meta.url))
const SCAN_ROOTS = ['apps/web/src']
const BASELINE_FILE = '.github/admin-client-guard-baseline.json'

/** How many lines either side of the call may hold the guard. */
const WINDOW = 15

const CALL_PATTERN = /createAdminClient\s*\(/

/** The caller-membership check: a `members` lookup keyed on the user. */
const MEMBERS_TABLE = /\.from\(\s*['"`]members['"`]\s*\)/
const KEYED_ON_USER = /\.eq\(\s*['"`]user_id['"`]/

/** Named helpers, in case one is introduced later. */
const NAMED_GUARD =
  /\b(requireMembership|requireMember|assertMembership|assertMember|verifyMembership|getCallerMember|checkHouseholdAccess)\b/

/** Machine-to-machine routes authenticate with a secret or signature instead. */
const M2M_GATE = [
  /\bCRON_SECRET\b/,
  /\bauthorization\b[\s\S]{0,80}\bBearer\b/i,
  /\b(verifySignature|x-goog-channel-token|validationToken)\b/,
]

function walk(dir, out = []) {
  for (const entry of readdirSync(dir)) {
    if (entry === 'node_modules' || entry.startsWith('.')) continue
    const full = join(dir, entry)
    if (statSync(full).isDirectory()) walk(full, out)
    else if (/\.(ts|tsx)$/.test(full)) out.push(full)
  }
  return out
}

function isGuarded(window) {
  if (MEMBERS_TABLE.test(window) && KEYED_ON_USER.test(window)) return true
  if (NAMED_GUARD.test(window)) return true
  return M2M_GATE.some((p) => p.test(window))
}

function findUnguarded() {
  const sites = []

  for (const root of SCAN_ROOTS) {
    for (const file of walk(join(REPO_ROOT, root))) {
      const lines = readFileSync(file, 'utf8').split('\n')

      lines.forEach((line, i) => {
        if (!CALL_PATTERN.test(line)) return
        // Skip the import and the definition itself.
        if (/^\s*(import|export)\b/.test(line)) return
        if (/function\s+createAdminClient/.test(line)) return

        const window = lines
          .slice(Math.max(0, i - WINDOW), i + WINDOW + 1)
          .join('\n')
        if (isGuarded(window)) return

        sites.push({
          file: relative(REPO_ROOT, file).split(sep).join('/'),
          line: i + 1,
        })
      })
    }
  }

  return sites.sort((a, b) =>
    a.file === b.file ? a.line - b.line : a.file.localeCompare(b.file)
  )
}

function countByFile(sites) {
  const byFile = {}
  for (const { file } of sites) byFile[file] = (byFile[file] ?? 0) + 1
  return Object.fromEntries(Object.entries(byFile).sort())
}

const sites = findUnguarded()
const byFile = countByFile(sites)
const baselinePath = join(REPO_ROOT, BASELINE_FILE)

if (process.argv.includes('--list')) {
  for (const { file, line } of sites) console.log(`${file}:${line}`)
  process.exit(0)
}

if (process.argv.includes('--update')) {
  writeFileSync(
    baselinePath,
    JSON.stringify({ total: sites.length, byFile }, null, 2) + '\n'
  )
  console.log(`Baseline updated: ${sites.length} unguarded call sites.`)
  process.exit(0)
}

let baseline
try {
  baseline = JSON.parse(readFileSync(baselinePath, 'utf8'))
} catch {
  console.error(`Missing or unreadable baseline at ${BASELINE_FILE}.`)
  console.error('Run: node .github/scripts/check-admin-client-guards.mjs --update')
  process.exit(1)
}

console.log(
  `createAdminClient() call sites without an adjacent membership guard: ` +
    `${sites.length} (baseline ${baseline.total})`
)

if (sites.length <= baseline.total) {
  if (sites.length < baseline.total) {
    console.log(
      `\nDown ${baseline.total - sites.length} from the baseline. ` +
        'Re-run with --update to lock in the improvement.'
    )
  }
  process.exit(0)
}

const grew = Object.entries(byFile).filter(
  ([file, count]) => count > (baseline.byFile?.[file] ?? 0)
)

console.error('\nThis is more than the baseline. Files that grew:')
for (const [file, count] of grew) {
  console.error(`  ${file}: ${baseline.byFile?.[file] ?? 0} -> ${count}`)
}
console.error(
  '\ncreateAdminClient() bypasses row-level security. Every call site must\n' +
    'verify the caller belongs to the household it is about to touch --\n' +
    "typically an admin.from('members') lookup on user_id + household_id,\n" +
    'followed by a bail-out when no row comes back.\n\n' +
    'If the call site is genuinely machine-to-machine, gate it on CRON_SECRET\n' +
    'or a provider signature instead.\n\n' +
    'Run with --list to see every unguarded site.'
)
process.exit(1)
