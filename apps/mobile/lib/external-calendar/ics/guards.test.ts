/**
 * R8: a subscription address may be a secret (Google's "secret address in
 * iCal format" gives read access to anyone who has it). These guards scan the
 * source of the feature and fail when it logs, or when something other than
 * the feed fetcher reaches the network. Like lib/no-cloud-code.test.ts the
 * scanner is a pure function over a map of path to text, so mutation tests
 * can prove that it fails.
 */
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

const ROOT = resolve(import.meta.dirname, '../../..')
const SKIPPED_DIRS = new Set(['node_modules', 'ios', 'android', 'dist', 'fixtures'])
const SOURCE_FILE = /\.(ts|tsx)$/

/** Where the feature lives. */
const FEATURE_PATH =
  /^(lib\/external-calendar\/|app\/settings\/calendar|components\/external-calendar\/|hooks\/useExternal|hooks\/useIcs|app\/event\/external\.tsx$|app\/\(tabs\)\/calendar\/index\.tsx$|lib\/db\/repos\/ics-subscriptions\.ts$|lib\/db\/backup\.ts$)/

/** The only files allowed to make a network request: the fetcher itself and the component file that binds expo's fetch. */
const NETWORK_ALLOWED = new Set(['lib/external-calendar/ics/fetch-feed.ts', 'components/external-calendar/icsFetch.ts'])

// Built from parts so lib/no-cloud-code.test.ts does not read this file as an import of the package.
const SUPABASE = ['@supabase', 'supabase-js'].join('/')
const REMOVED_PACKAGES = [SUPABASE, 'expo-apple-authentication', 'posthog-react-native', '@react-native-community/netinfo']

type Files = Record<string, string>

function loadFeature(): Files {
  const out: Files = {}
  for (const name of readdirSync(ROOT, { recursive: true })) {
    const rel = String(name).split('\\').join('/')
    if (rel.split('/').some((p) => SKIPPED_DIRS.has(p))) continue
    if (!SOURCE_FILE.test(rel) || /\.test\.(ts|tsx)$/.test(rel) || !FEATURE_PATH.test(rel)) continue
    const abs = join(ROOT, rel)
    if (statSync(abs).isFile()) out[rel] = readFileSync(abs, 'utf8')
  }
  return out
}

/** Strip comments, so a sentence that mentions console or fetch is not a call. */
const code = (text: string) => text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1')

export function scanFeature(files: Files): string[] {
  const problems: string[] = []
  for (const [file, raw] of Object.entries(files)) {
    const text = code(raw)
    if (/\bconsole\s*\./.test(text)) problems.push(`${file} calls console`)
    for (const m of text.matchAll(/\blogError\s*\(([^;]*?)\)\s*(?:$|\n|;)/g)) {
      if (/\b(url|uri|address|href)\b/i.test(m[1]) || /\.url\b/.test(m[1])) problems.push(`${file} passes an address to logError`)
    }
    for (const pkg of REMOVED_PACKAGES) if (text.includes(`'${pkg}`) || text.includes(`"${pkg}`)) problems.push(`${file} imports ${pkg}`)
    if (!NETWORK_ALLOWED.has(file) && /\bfetch\s*\(/.test(text.replace(/\.fetch\b/g, ''))) problems.push(`${file} makes a network request`)
    if (!NETWORK_ALLOWED.has(file) && /from\s+['"]expo\/fetch['"]/.test(text)) problems.push(`${file} imports expo/fetch`)
    if (/\bXMLHttpRequest\b|\bWebSocket\b|\bsendBeacon\b/.test(text)) problems.push(`${file} uses another network API`)
    // An address in a query key or a route parameter would leave it in caches, logs and navigation state.
    if (/queryKey:\s*\[[^\]]*\b(url|\.url)\b/.test(text)) problems.push(`${file} puts an address in a query key`)
    if (/(?:pathname|params)[^\n]*\burl\b/.test(text) && /router\.(push|replace)/.test(text)) problems.push(`${file} puts an address in a route`)
  }
  return problems
}

describe('R8.1 the feature never logs or leaks an address', () => {
  const tree = loadFeature()

  it('scans the feature, including the fetcher', () => {
    const names = Object.keys(tree)
    expect(names).toContain('lib/external-calendar/ics/fetch-feed.ts')
    expect(names).toContain('lib/external-calendar/providers.ts')
    // Every file that holds, shows or opens an address is in scope, not only the feature's own folders.
    for (const f of ['app/event/external.tsx', 'app/(tabs)/calendar/index.tsx', 'lib/db/repos/ics-subscriptions.ts', 'lib/db/backup.ts', 'app/settings/calendar-subscription.tsx', 'app/settings/calendar-subscriptions.tsx']) {
      expect(names, f).toContain(f)
    }
    expect(names.length).toBeGreaterThan(10)
  })

  it('finds no problem in the feature', () => {
    expect(scanFeature(tree)).toEqual([])
  })

  it('only the fetcher (and the file that binds expo fetch) reaches the network', () => {
    const importers = Object.entries(tree).filter(([, t]) => /from\s+['"]expo\/fetch['"]/.test(t)).map(([f]) => f)
    expect(importers.filter((f) => !NETWORK_ALLOWED.has(f))).toEqual([])
  })
})

describe('the scanner catches what it must (mutation tests)', () => {
  const clean = loadFeature()
  const withFile = (path: string, text: string): Files => ({ ...clean, [path]: text })

  it.each([
    ['lib/external-calendar/ics/x.ts', "console.log('subscribing', sub.url)"],
    ['lib/external-calendar/ics/x.ts', "console.error(err)"],
    ['lib/external-calendar/ics/x.ts', "logError('ics', err, { url })"],
    ['lib/external-calendar/ics/x.ts', "logError('ics', sub.url)"],
    ['app/settings/calendar-subscriptions.tsx', `import { createClient } from '${SUPABASE}'`],
    ['lib/external-calendar/ics/y.ts', "const r = await fetch('https://example.com')"],
    ['lib/external-calendar/ics/y.ts', "import { fetch } from 'expo/fetch'"],
    ['lib/db/backup.ts', "console.log(row.url)"],
    ['app/(tabs)/calendar/index.tsx', "console.warn('x')"],
    ['hooks/useIcsThing.ts', "const ws = new WebSocket('wss://example.com')"],
    ['lib/external-calendar/ics/z.ts', "useQuery({ queryKey: ['feed', sub.url], queryFn })"],
  ])('fails for %s: %s', (path, text) => {
    expect(scanFeature(withFile(path, text)).join('\n')).toContain(path)
  })

  it('does not flag a comment that mentions console or fetch, or a clean log call', () => {
    const text = "// never call console.log with the address, or fetch it here\nlogError('ics', err, { subscriptionId: sub.id })"
    expect(scanFeature(withFile('lib/external-calendar/ics/ok.ts', text))).toEqual([])
  })
})
