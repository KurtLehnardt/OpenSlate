/**
 * The app is local first: it has no cloud backend that the project runs, no
 * sign-in, no remote push and no analytics, with one opt-in exception: household
 * sync through the user's own iCloud (docs/specs/household-sync.md, section 13;
 * the household sync allowance below). This guards against cloud code coming
 * back by accident.
 *
 * It scans every source file under apps/mobile (everything except
 * node_modules, ios, android and dist, whatever the folder is called), looking
 * for imports of the removed packages and relative imports of the removed
 * module files. It also checks package.json and app.config.ts. The scanner is
 * a pure function over a map of path to text, so the mutation tests below can
 * feed it a new file in a new folder and prove that it fails.
 */
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, symlinkSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join, resolve } from 'node:path'
import ts from 'typescript'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { CART_HOST_ALLOW_LIST } from './grocery/kroger/links'
import { perfBudget } from './testing/perf-budget'

const ROOT = resolve(import.meta.dirname, '..')
const SELF = 'lib/no-cloud-code.test.ts'
const SKIPPED_DIRS = new Set(['node_modules', 'ios', 'android', 'dist'])
const SOURCE_FILE = /\.(ts|tsx|js|jsx|mjs|cjs)$/
const EXTENSIONS = ['.ts', '.tsx', '.js', '.jsx', '.mjs', '.cjs']

/** Packages that must not be imported by app code or declared as dependencies. */
const REMOVED_PACKAGES = [
  '@supabase/supabase-js',
  'expo-apple-authentication',
  'posthog-react-native',
  '@react-native-community/netinfo',
  // No second sync path besides the user's own iCloud (docs/specs/household-sync.md 13, rule 7):
  // third-party sync and backend SDKs, by package or by scope.
  'firebase',
  '@firebase',
  '@react-native-firebase',
  'aws-amplify',
  '@aws-amplify',
  'realm',
  '@realm',
  'react-native-cloud-store',
]

/** Module files that were removed with the cloud code. */
const REMOVED_MODULES = [
  'lib/supabase.ts',
  'lib/offline-queue.ts',
  'lib/sqlite.ts',
  'lib/database.types.ts',
  'lib/auth/apple.ts',
  'lib/auth/google.ts',
  'contexts/AuthContext.tsx',
  'hooks/usePushRegistration.ts',
  'hooks/useRealtime.ts',
  'hooks/useNetworkSync.ts',
  'hooks/useOfflineQueue.ts',
]

/** Source files by path relative to the app root, `/`-separated. */
type Files = Record<string, string>

function loadTree(): Files {
  const out: Files = {}
  for (const name of readdirSync(ROOT, { recursive: true })) {
    const rel = String(name).split('\\').join('/')
    if (rel.split('/').some((part) => SKIPPED_DIRS.has(part))) continue
    if (!SOURCE_FILE.test(rel) || rel === SELF) continue
    const abs = join(ROOT, rel)
    if (statSync(abs).isFile()) out[rel] = readFileSync(abs, 'utf8')
  }
  return out
}

// Static `import ... from`, `export ... from`, side-effect `import '...'`,
// dynamic `import('...')` and `require('...')`, with a quote or a backtick
// (a template literal) around the specifier.
const SPEC = '[\'"`]([^\'"`]+)[\'"`]'
const IMPORT_RE = new RegExp(
  `(?:import|export)\\s[^'"\`]*?from\\s*${SPEC}|import\\s*\\(?\\s*${SPEC}|(?:require|import)\\s*\\(\\s*${SPEC}`,
  'g'
)

function specsOf(text: string): string[] {
  return [...text.matchAll(IMPORT_RE)].map((m) => m[1] ?? m[2] ?? m[3])
}

function isRemovedPackage(spec: string): boolean {
  return REMOVED_PACKAGES.some((p) => spec === p || spec.startsWith(p + '/'))
}

/**
 * Resolve a relative import against the file map; null when nothing matches.
 * An import that leaves the app root (a shared package, say) is not ours to
 * check, so it resolves to its own spec.
 */
function resolveInTree(files: Files, from: string, spec: string): string | null {
  const parts = [...from.split('/').slice(0, -1), ...spec.split('/')]
  const stack: string[] = []
  for (const part of parts) {
    if (part === '.' || part === '') continue
    if (part === '..') {
      if (stack.length === 0) return spec
      stack.pop()
    }
    else stack.push(part)
  }
  const base = stack.join('/')
  const candidates = [base, ...EXTENSIONS.map((e) => base + e), ...EXTENSIONS.map((e) => `${base}/index${e}`)]
  return candidates.find((c) => c in files) ?? null
}

/** Every problem found in the given source files. Empty means clean. */
function scan(files: Files): string[] {
  const problems: string[] = []
  for (const [file, text] of Object.entries(files)) {
    for (const spec of specsOf(text)) {
      if (isRemovedPackage(spec)) problems.push(`${file} imports ${spec}`)
      // Test files quote import examples as text (the static rule tests), so
      // only real source files are held to "every relative import exists".
      else if (
        !/\.test\.(ts|tsx)$/.test(file) &&
        spec.startsWith('.') &&
        !/\.(json|png|jpe?g|svg|ttf|otf|css)$/.test(spec) &&
        !resolveInTree(files, file, spec)
      ) {
        problems.push(`${file} imports ${spec}, which does not exist`)
      }
    }
  }
  return problems
}

describe('no cloud code in the mobile app', () => {
  const tree = loadTree()

  it('scans the whole app, including the root layout and files outside the usual folders', () => {
    const names = Object.keys(tree)
    expect(names).toContain('app/_layout.tsx')
    expect(names).toContain('app.config.ts')
    expect(names.some((n) => n.startsWith('node_modules/'))).toBe(false)
  })

  it('finds no removed package or broken import in the app', () => {
    expect(scan(tree)).toEqual([])
  })

  it('has none of the removed module files', () => {
    expect(REMOVED_MODULES.filter((m) => existsSync(join(ROOT, m)))).toEqual([])
  })

  it('declares none of the removed packages as dependencies', () => {
    const pkg = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8')) as {
      dependencies?: Record<string, string>
      devDependencies?: Record<string, string>
    }
    const declared = Object.keys({ ...pkg.dependencies, ...pkg.devDependencies })
    expect(declared.filter(isRemovedPackage)).toEqual([])
  })

  it('has no Apple sign-in plugin, entitlement or cloud values in the app config', () => {
    const config = readFileSync(join(ROOT, 'app.config.ts'), 'utf8')
    expect(config).not.toMatch(/expo-apple-authentication/)
    expect(config).not.toMatch(/usesAppleSignIn/)
    expect(config).not.toMatch(/supabase/i)
    expect(config).not.toMatch(/EXPO_PUBLIC_APP_URL/)
  })

  it('keeps the system UI localised now that the Apple sign-in plugin is gone', () => {
    const config = readFileSync(join(ROOT, 'app.config.ts'), 'utf8')
    expect(config).toMatch(/CFBundleAllowMixedLocalizations:\s*true/)
  })
})

describe('the scanner catches cloud code that comes back (mutation tests)', () => {
  const clean = loadTree()
  const withFile = (path: string, text: string): Files => ({ ...clean, [path]: text })

  it('passes on the clean tree', () => {
    expect(scan(clean)).toEqual([])
  })

  it.each([
    ['services/sync.ts', "import { createClient } from '@supabase/supabase-js'\nexport const c = createClient('', '')"],
    ['src/cloud.ts', "export { createClient } from '@supabase/supabase-js'"],
    ['src/deep.ts', "import { x } from '@supabase/supabase-js/dist/module'"],
    ['services/side-effect.ts', "import 'posthog-react-native'"],
    ['hooks/net.ts', "import NetInfo from '@react-native-community/netinfo'"],
    ['lib/apple.ts', "const A = await import('expo-apple-authentication')"],
    ['lib/legacy.js', "const s = require('@supabase/supabase-js')"],
    ['lib/template.ts', 'const s = require(`@supabase/supabase-js`)'],
    ['lib/template-import.ts', 'const s = await import(`posthog-react-native`)'],
    ['a/b/c/deep.tsx', "import { createClient } from '@supabase/supabase-js'"],
    ['tools/script.mjs', "import { createClient } from '@supabase/supabase-js'"],
    ['lib/sync/firebase.ts', "import { initializeApp } from 'firebase/app'"],
    ['lib/rn-firebase.ts', "import firestore from '@react-native-firebase/firestore'"],
    ['lib/amplify.ts', "import { Amplify } from 'aws-amplify'"],
    ['lib/amplify-scope.ts', "import { generateClient } from '@aws-amplify/api'"],
    ['lib/realm.ts', "import Realm from 'realm'"],
    ['lib/realm-react.ts', "import { RealmProvider } from '@realm/react'"],
    ['lib/icloud-kv.ts', "import { CloudStorage } from 'react-native-cloud-store'"],
  ])('fails when %s imports a removed package', (path, text) => {
    expect(scan(withFile(path, text)).join('\n')).toContain(path)
  })

  it('fails when a file imports a removed module that no longer exists', () => {
    for (const spec of ['../lib/supabase', '../lib/offline-queue', '../contexts/AuthContext', '../hooks/useRealtime']) {
      expect(scan(withFile('services/x.ts', `import { a } from '${spec}'`)).join('\n')).toContain('services/x.ts')
    }
  })

  it('does not read node_modules, ios, android or dist', () => {
    expect(Object.keys(clean).filter((n) => /(^|\/)(node_modules|ios|android|dist)\//.test(n))).toEqual([])
  })

  it('does not flag ordinary imports in a new folder', () => {
    const files = withFile('services/ok.ts', "import { logError } from '../lib/logger'\nimport * as FileSystem from 'expo-file-system'")
    expect(scan(files)).toEqual([])
  })
})

/**
 * The Kroger grocery cart (Labs) is the one place the app talks to a third party API that the
 * user opts into with their own credentials. The allowance is narrow:
 *   - api.kroger.com (and any api-ce.kroger.com) may be written only in lib/grocery/kroger/oauth.ts,
 *     which owns the one origin constant. client.ts and the runtime binding import that constant;
 *     every request goes through http.ts, which refuses any other origin, and the fetch bound in
 *     components/grocery/krogerRuntime.ts is wrapped with the same origin check;
 *   - any other kroger.com address (the cart page, the developer site, product pictures) may be
 *     written only in lib/grocery/kroger/links.ts and image-url.ts, and only to open or show,
 *     never to call;
 *   - nothing under lib/grocery/kroger may call fetch itself: the fetch is injected, and bound in
 *     components/grocery/krogerRuntime.ts.
 * Test files and test fixtures are not scanned (they may name hosts to prove a refusal). A file in a
 * testing/ folder counts as a fixture only while no app code imports it (directly or through other
 * files) and it is not under app/ (where expo-router makes every file a screen).
 */
const KROGER_API_FILES = new Set(['lib/grocery/kroger/oauth.ts'])
const KROGER_LINK_FILES = new Set(['lib/grocery/kroger/links.ts', 'lib/grocery/kroger/image-url.ts'])
const KROGER_FETCH_BINDING = 'components/grocery/krogerRuntime.ts'
/** The banner cart hosts (smithsfoodanddrug.com, ...): written only in links.ts, whose allow-list the cart link is checked against. */
const BANNER_HOSTS = CART_HOST_ALLOW_LIST.map((h) => h.replace(/^www\./, '')).filter((h) => h !== 'kroger.com')
const BANNER_HOST = new RegExp(`(?<![\\w.-])(?:www\\.)?(?:${BANNER_HOSTS.map((h) => h.replace(/\./g, '\\.')).join('|')})(?![\\w-])`, 'i')
const KROGER_API_HOST = /\bapi(?:-ce)?\.kroger\.com\b/i
const KROGER_URL = /\bhttps?:\/\/(?:[a-z0-9-]+\.)*kroger\.com\b/i

const isTestFile = (file: string) => /\.test\.(ts|tsx)$/.test(file)
const inTestingDir = (file: string) => file.split('/').slice(0, -1).includes('testing')

/** Every file app code can reach through relative imports, starting from the files that are neither tests nor in a testing/ folder. */
const reachableCache = new WeakMap<Files, Set<string>>()
function reachableFromApp(files: Files): Set<string> {
  const cached = reachableCache.get(files)
  if (cached) return cached
  const seen = new Set(Object.keys(files).filter((f) => !isTestFile(f) && !inTestingDir(f)))
  const queue = [...seen]
  while (queue.length > 0) {
    const file = queue.pop() as string
    for (const spec of specsOf(files[file])) {
      const target = spec.startsWith('.') ? resolveInTree(files, file, spec) : null
      if (target && target in files && !isTestFile(target) && !seen.has(target)) {
        seen.add(target)
        queue.push(target)
      }
    }
  }
  reachableCache.set(files, seen)
  return seen
}

function isScannedKrogerFile(file: string, files: Files): boolean {
  if (isTestFile(file)) return false
  if (!inTestingDir(file) || file.startsWith('app/')) return true
  return reachableFromApp(files).has(file)
}

const stripped = new Map<string, string>()

/**
 * The text without its comments. TypeScript's own parser finds them, so a string such as 'image/*', a
 * template, a regular expression or the text of a screen is never taken for one.
 */
function stripComments(text: string): string {
  const known = stripped.get(text)
  if (known !== undefined) return known
  const parse = (kind: ts.ScriptKind) => ts.createSourceFile('x', text, ts.ScriptTarget.Latest, false, kind)
  const failed = (f: ts.SourceFile) => (f as unknown as { parseDiagnostics: unknown[] }).parseDiagnostics.length > 0
  let source = parse(ts.ScriptKind.TSX)
  // `<T>x` and `<T>(a) => b` are no JSX.
  if (failed(source)) source = parse(ts.ScriptKind.TS)
  let out = ''
  const visit = (node: ts.Node) => {
    if (node.kind >= ts.SyntaxKind.FirstJSDocNode && node.kind <= ts.SyntaxKind.LastJSDocNode) return
    const children = node.getChildren(source)
    if (children.length > 0) return children.forEach(visit)
    // Between the end of the last token and the start of this one are only spaces and comments.
    const start = node.kind === ts.SyntaxKind.JsxText ? node.pos : node.getStart(source)
    out += text.slice(node.pos, start).replace(/\/\*[\s\S]*?\*\/|\/\/[^\r\n]*/g, '') + text.slice(start, node.end)
  }
  visit(source)
  stripped.set(text, out)
  return out
}

describe('stripComments', () => {
  it.each([
    ["const a = 'image/*'\nfetch(u)\n/* end */", "const a = 'image/*'\nfetch(u)\n"],
    ['const a = `x /* ${b /* c */} */`\nf()', 'const a = `x /* ${b } */`\nf()'],
    ['const r = /[/*]/g\nf() /* c */', 'const r = /[/*]/g\nf() '],
    ["const u = 'https://a.example' // note\n// it's\nf()", "const u = 'https://a.example' \n\nf()"],
    ["const x = <Text>Don't /* say */ // it</Text>\nf()", "const x = <Text>Don't /* say */ // it</Text>\nf()"],
    ['/** doc */\nexport const x = <T,>(a: T) => a', '\nexport const x = <T,>(a: T) => a'],
    ['const y = <T>(a: T) => a // c', 'const y = <T>(a: T) => a '],
  ])('%j becomes %j', (from, to) => {
    expect(stripComments(from)).toBe(to)
  })
})

/** Every Kroger network rule broken in the given source files. Empty means clean. */
export function scanKroger(files: Files): string[] {
  const problems: string[] = []
  for (const [file, raw] of Object.entries(files)) {
    if (!isScannedKrogerFile(file, files)) continue
    const text = stripComments(raw)
    if (KROGER_API_HOST.test(text) && !KROGER_API_FILES.has(file)) problems.push(`${file} names the Kroger API host; only oauth.ts (the origin constant) may`)
    if (KROGER_URL.test(text) && !KROGER_API_FILES.has(file) && !KROGER_LINK_FILES.has(file)) {
      problems.push(`${file} has a kroger.com address; only links.ts and image-url.ts (and oauth.ts for the API origin) may`)
    }
    if (BANNER_HOST.test(text) && file !== 'lib/grocery/kroger/links.ts') problems.push(`${file} names a Kroger banner site; only links.ts may`)
    if (/\bapi-ce\.kroger\.com\b/i.test(text)) problems.push(`${file} names the Kroger certification host, which the app never uses`)
    if (file.startsWith('lib/grocery/kroger/') && (/(?<![.\w])fetch\s*\(/.test(text) || /from\s*['"]expo\/fetch['"]/.test(text))) {
      problems.push(`${file} calls fetch itself; the Kroger code takes an injected fetch`)
    }
    if (file !== KROGER_FETCH_BINDING && /from\s*['"]expo\/fetch['"]/.test(text) && /(^|\/)grocery\//.test(file)) {
      problems.push(`${file} imports expo/fetch; in the grocery code only ${KROGER_FETCH_BINDING} may bind it`)
    }
  }
  return problems
}

describe('the Kroger network allowance', () => {
  const tree = loadTree()

  it('finds the Kroger files it is supposed to guard', () => {
    expect(Object.keys(tree)).toContain('lib/grocery/kroger/oauth.ts')
    expect(Object.keys(tree)).toContain('lib/grocery/kroger/client.ts')
    expect(Object.keys(tree)).toContain('lib/grocery/kroger/http.ts')
  })

  it('has the Kroger API host only in oauth.ts, and no other Kroger address outside links.ts and image-url.ts', () => {
    expect(scanKroger(tree)).toEqual([])
  })

  it('keeps the Kroger API host in the one origin constant that http.ts enforces', () => {
    const oauth = tree['lib/grocery/kroger/oauth.ts']
    expect(oauth).toContain("KROGER_API_ORIGIN = 'https://api.kroger.com'")
    expect(tree['lib/grocery/kroger/http.ts']).toContain('allowedOrigin')
  })

  describe('mutation tests', () => {
    const withFile = (path: string, text: string): Files => ({ ...tree, [path]: text })
    it.each([
      ['lib/grocery/kroger/match.ts', "const u = 'https://api.kroger.com/v1/products'"],
      ['components/grocery/Row.tsx', "fetch('https://api.kroger.com/v1/cart/add')"],
      ['app/settings/grocery.tsx', "const A = 'api-ce.kroger.com'"],
      ['lib/recipes/x.ts', "const u = 'https://www.kroger.com/x'"],
      ['lib/grocery/kroger/store.ts', "const r = await fetch(url)"],
      ['lib/grocery/kroger/session.ts', "import { fetch } from 'expo/fetch'"],
      ['components/grocery/other.ts', "import { fetch } from 'expo/fetch'"],
      ['lib/grocery/kroger/client.ts', "const o = 'https://api.kroger.com'"],
    ])('fails when %s breaks the rules', (path, text) => {
      expect(scanKroger(withFile(path, text)).join('\n')).toContain(path)
    })

    it('allows oauth.ts its origin and the two link files their addresses', () => {
      expect(scanKroger(withFile('lib/grocery/kroger/oauth.ts', "const o = 'https://api.kroger.com'"))).toEqual([])
      expect(scanKroger(withFile('lib/grocery/kroger/client.ts', "import { KROGER_API_ORIGIN } from './oauth'"))).toEqual([])
      expect(scanKroger(withFile('lib/grocery/kroger/links.ts', "const o = 'https://www.kroger.com/cart'"))).toEqual([])
      expect(scanKroger(withFile('lib/grocery/kroger/links.ts', "const o = 'www.smithsfoodanddrug.com'"))).toEqual([])
    })

    it('flags a banner site named outside links.ts, for every allow-listed host', () => {
      for (const host of CART_HOST_ALLOW_LIST.filter((h) => h !== 'www.kroger.com')) {
        expect(scanKroger(withFile('app/grocery/x.tsx', `const u = 'https://${host}/cart'`)).join('\n'), host).toContain('banner site')
      }
    }, perfBudget(30_000))

    it('ignores comments, user-facing words without a scheme and test files', () => {
      expect(scanKroger(withFile('components/grocery/Note.tsx', "// see https://api.kroger.com\nconst t = 'Check out on kroger.com'"))).toEqual([])
      expect(scanKroger(withFile('lib/grocery/kroger/x.test.ts', "const u = 'https://api.kroger.com'"))).toEqual([])
    })

    it('does not flag look-alike words', () => {
      expect(scanKroger(withFile('lib/a.ts', "const n = 'notkroger.com.example'"))).toEqual([])
    })
  })

  it('still blocks the removed cloud packages inside the Kroger folder', () => {
    expect(scan({ ...tree, 'lib/grocery/kroger/x.ts': "import { createClient } from '@supabase/supabase-js'" }).join('\n')).toContain('lib/grocery/kroger/x.ts')
  })
})

/**
 * "Sign in with Kroger" (docs/specs/kroger-token-broker.md, M6). The one server the app may call
 * that is not Kroger is the OpenSlate token server, and only for the two token operations:
 *   - its address comes only from EXPO_PUBLIC_KROGER_BROKER_URL, and that name, the client id
 *     variable and the token path may be written only in lib/grocery/kroger/broker.ts;
 *     (scripts/store-build-check.js may name the two variables too: it stops a store build in which one
 *     is missing. It is not app code: only app.config.ts may import it, and it may not send anything);
 *   - broker.ts sends only grant_type authorization_code and refresh_token, never
 *     client_credentials, a password or any other grant;
 *   - broker.ts imports only ./http and ./oauth, so it cannot reach a shopping list, a product,
 *     a store or the cart;
 *   - only connect.ts, client.ts and components/grocery/krogerRuntime.ts import broker.ts;
 *   - krogerRuntime.ts never hands out the platform fetch unguarded: it is used exactly as
 *     guardFetch(rawFetch, KROGER_API_ORIGIN) and guardExactPost(rawFetch, BROKER_TOKEN_URL), so the
 *     token server fetch reaches only the token route, with POST only;
 *   - anywhere in the app, guardFetch's second argument is KROGER_API_ORIGIN and guardExactPost's is
 *     BROKER_TOKEN_URL, and neither is passed around as a value;
 *   - only app/settings/grocery.tsx may name krogerBroker (the runtime defines it), no file hands it
 *     on under another name (an aliased re-export, an exported copy, a default export or an
 *     `export *` of the runtime), and no file imports krogerRuntime.ts as a namespace, with
 *     require, or dynamically, so the token server fetch cannot be reached from a screen that holds
 *     list data.
 */
const BROKER_FILE = 'lib/grocery/kroger/broker.ts'
const STORE_BUILD_CHECK = 'scripts/store-build-check.js'
const BROKER_IMPORTERS = new Set(['lib/grocery/kroger/connect.ts', 'lib/grocery/kroger/client.ts', KROGER_FETCH_BINDING])
const BROKER_NAMES = /EXPO_PUBLIC_KROGER_BROKER_URL|EXPO_PUBLIC_KROGER_CLIENT_ID|\/api\/grocery\/kroger\/token/
const ALLOWED_GRANTS = new Set(['authorization_code', 'refresh_token'])
const KROGER_BROKER_USERS = new Set([KROGER_FETCH_BINDING, 'app/settings/grocery.tsx'])
const GUARD_ARG: Record<string, string> = { guardFetch: 'KROGER_API_ORIGIN', guardExactPost: 'BROKER_TOKEN_URL' }

/** The text with every static import statement removed, so names in import lists are not uses. */
function withoutImports(text: string): string {
  return text.replace(/^\s*import\s[\s\S]*?from\s*['"`][^'"`]+['"`]\s*;?/gm, '')
}

/** Every use of the two fetch guards that does not pass the one allowed address constant. */
function guardProblems(file: string, text: string): string[] {
  const out: string[] = []
  const body = withoutImports(text)
  for (const m of body.matchAll(/\b(guardFetch|guardExactPost)\b/g)) {
    const name = m[1]
    const before = body.slice(Math.max(0, m.index - 16), m.index)
    const after = body.slice(m.index + name.length)
    if (/function\s+$/.test(before)) {
      if (file !== 'lib/grocery/kroger/http.ts') out.push(`${file} defines ${name}; only http.ts may`)
      continue
    }
    const call = /^\s*\(\s*([^,()]+?)\s*,\s*([^,()]+?)\s*\)/.exec(after)
    if (!call) {
      out.push(`${file} uses ${name} other than as a direct call with two plain arguments`)
      continue
    }
    if (call[2] !== GUARD_ARG[name]) out.push(`${file} calls ${name} with ${call[2]}; only ${GUARD_ARG[name]} is allowed`)
  }
  return out
}

/** Every way a file hands krogerBroker on under another name, which would let files that never name it use it. */
function brokerRenameProblems(files: Files, file: string, text: string): string[] {
  const out: string[] = []
  // The local names krogerBroker has in this file: its own, import aliases and plain copies.
  const names = new Set(['krogerBroker'])
  for (let grew = true; grew; ) {
    grew = false
    const alt = [...names].join('|')
    const found = [
      ...text.matchAll(new RegExp(`\\b(?:${alt})\\s+as\\s+(\\w+)`, 'g')),
      ...text.matchAll(new RegExp(`\\b(?:const|let|var)\\s+(\\w+)\\s*(?::[^=]*)?=\\s*(?:${alt})\\s*(?:[;\\n]|$)`, 'g')),
    ].map((m) => m[1])
    for (const n of found) {
      if (names.has(n)) continue
      names.add(n)
      grew = true
    }
  }
  for (const m of text.matchAll(/\bexport\s*(?:type\s*)?\{([^}]*)\}/g)) {
    for (const part of m[1].split(',')) {
      const [local, exported] = part.trim().split(/\s+as\s+/)
      if (local && names.has(local) && (exported ?? local) !== 'krogerBroker') out.push(`${file} exports krogerBroker as ${exported ?? local}`)
    }
  }
  for (const m of text.matchAll(/\bexport\s+(?:const|let|var)\s+(\w+)\s*(?::[^=]*)?=\s*(\w+)\s*(?:[;\n]|$)/g)) {
    if (names.has(m[2]) && m[1] !== 'krogerBroker') out.push(`${file} exports krogerBroker as ${m[1]}`)
  }
  for (const m of text.matchAll(/\bexport\s+default\s+(\w+)/g)) if (names.has(m[1])) out.push(`${file} exports krogerBroker as its default`)
  for (const m of text.matchAll(/\bexport\s*\*\s*(?:as\s+\w+\s*)?from\s*['"`]([^'"`]+)['"`]/g)) {
    if (m[1].startsWith('.') && resolveInTree(files, file, m[1]) === KROGER_FETCH_BINDING) out.push(`${file} re-exports all of ${KROGER_FETCH_BINDING}`)
  }
  return out
}

/** Every token server rule broken in the given source files. Empty means clean. */
export function scanBroker(files: Files): string[] {
  const problems: string[] = []
  for (const [file, raw] of Object.entries(files)) {
    if (!isScannedKrogerFile(file, files)) continue
    const text = stripComments(raw)
    if (file === STORE_BUILD_CHECK) {
      if (/\/api\/grocery\/|\bfetch\b|\bhttps?\.request\b|\bXMLHttpRequest\b/.test(text) || /\brequire\s*\(/.test(text)) problems.push(`${file} may only look at the settings; it loads and sends nothing`)
      const importers = Object.keys(files).filter((f) => !isTestFile(f) && f !== 'app.config.ts' && specsOf(files[f]).some((s) => s.startsWith('.') && resolveInTree(files, f, s) === file))
      if (importers.length > 0) problems.push(`${importers.join(', ')} imports ${file}; only app.config.ts may`)
    } else if (file !== BROKER_FILE && BROKER_NAMES.test(text)) problems.push(`${file} names the token server or its variables; only ${BROKER_FILE} may`)
    if (file !== BROKER_FILE && !BROKER_IMPORTERS.has(file)) {
      for (const spec of specsOf(text)) {
        if (spec.startsWith('.') && resolveInTree(files, file, spec) === BROKER_FILE) problems.push(`${file} imports ${BROKER_FILE}; only connect.ts, client.ts and krogerRuntime.ts may`)
      }
    }
    problems.push(...guardProblems(file, text))
    if (!KROGER_BROKER_USERS.has(file) && /\bkrogerBroker\b/.test(text)) problems.push(`${file} uses krogerBroker; only app/settings/grocery.tsx may`)
    problems.push(...brokerRenameProblems(files, file, text))
    const indirect = [
      ...text.matchAll(/import\s*\*\s*as\s+\w+\s+from\s*['"`]([^'"`]+)['"`]/g),
      ...text.matchAll(/\b(?:require|import)\s*\(\s*['"`]([^'"`]+)['"`]/g),
    ]
    for (const m of indirect) {
      if (m[1].startsWith('.') && resolveInTree(files, file, m[1]) === KROGER_FETCH_BINDING) {
        problems.push(`${file} imports ${KROGER_FETCH_BINDING} as a namespace, with require or dynamically; import named bindings`)
      }
    }
  }
  const broker = files[BROKER_FILE]
  if (broker === undefined) return [...problems, `${BROKER_FILE} is missing`]
  const text = stripComments(broker)
  if (/client_credentials|\bpassword\b|urn:ietf:params:oauth/i.test(text)) problems.push(`${BROKER_FILE} names a grant other than the two token operations`)
  const grants = [...text.matchAll(/grant_type['"]?\s*:\s*['"`]([^'"`]*)['"`]/g)].map((m) => m[1])
  if (grants.length === 0) problems.push(`${BROKER_FILE} sends no grant_type the scanner can read`)
  for (const g of grants) if (!ALLOWED_GRANTS.has(g)) problems.push(`${BROKER_FILE} sends grant_type ${g}`)
  if (/grant_type['"]?\s*:(?!\s*['"`])/.test(text)) problems.push(`${BROKER_FILE} sends a grant_type that is not a fixed string`)
  for (const spec of specsOf(text)) if (spec !== './http' && spec !== './oauth') problems.push(`${BROKER_FILE} imports ${spec}; only ./http and ./oauth are allowed`)
  if (/(?<![.\w])fetch\s*\(/.test(text)) problems.push(`${BROKER_FILE} calls fetch itself`)
  const binding = files[KROGER_FETCH_BINDING]
  if (binding !== undefined) {
    const b = stripComments(binding)
    const uses = (b.match(/\brawFetch\b/g) ?? []).length
    const guarded = (b.match(/\bguardFetch\(\s*rawFetch\s*,\s*KROGER_API_ORIGIN\s*\)|\bguardExactPost\(\s*rawFetch\s*,\s*BROKER_TOKEN_URL\s*\)/g) ?? []).length
    if (uses !== guarded + 1) problems.push(`${KROGER_FETCH_BINDING} uses the platform fetch outside guardFetch(rawFetch, KROGER_API_ORIGIN) and guardExactPost(rawFetch, BROKER_TOKEN_URL)`)
    if (/export\s+(const|let|function)\s+rawFetch\b|export\s*\{[^}]*\brawFetch\b/.test(b)) problems.push(`${KROGER_FETCH_BINDING} exports the platform fetch`)
  }
  return problems
}

/**
 * Weather (Settings, Weather, off by default) is the second place the app talks to a third party,
 * and it needs no account or key. The allowance is narrow:
 *   - the two Open-Meteo API hosts (api.open-meteo.com for the forecast and
 *     geocoding-api.open-meteo.com for place search) may be written only in lib/weather/client.ts,
 *     which refuses every other address before it sends a request;
 *   - the one address that is opened rather than called (the attribution link and its licence) may be
 *     written only in lib/weather/attribution.ts;
 *   - nothing under lib/weather may call fetch itself: the fetch is injected, and expo/fetch is bound
 *     only in components/weather/weatherRuntime.ts;
 *   - the two address builders are private to client.ts: no other file may name them, and no file that
 *     imports lib/weather/* (other than weatherRuntime.ts) may call fetch or import expo/fetch;
 *   - client.ts must keep its allow-list check in front of every request.
 * Test files and test fixtures are not scanned (they may name hosts to prove a refusal).
 */
const WEATHER_API_FILES = new Set(['lib/weather/client.ts'])
const WEATHER_LINK_FILES = new Set(['lib/weather/attribution.ts'])
const WEATHER_FETCH_BINDING = 'components/weather/weatherRuntime.ts'
const WEATHER_API_HOST = /\bapi\.open-meteo\.com\b/i
const WEATHER_BUILDERS = /\b(?:buildForecastUrl|buildSearchUrl)\b/
const WEATHER_IMPORT = /from\s*['"][^'"]*\/weather\/[^'"]*['"]|(?:\bimport|\brequire)\s*\(\s*['"][^'"]*\/weather\/[^'"]*['"]/
const GLOBAL_FETCH = /(?:globalThis|window|global|self)\s*\.\s*fetch\s*\(/
const ANY_FETCH = /(?<![.\w])fetch\s*\(|(?:globalThis|window|global|self)\s*\.\s*fetch\s*\(|from\s*['"]expo\/fetch['"]/
const WEATHER_URL = /\bhttps?:\/\/(?:[a-z0-9-]+\.)*(?:open-meteo\.com|creativecommons\.org)\b/i

/** Every Open-Meteo network rule broken in the given source files. Empty means clean. */
export function scanWeather(files: Files): string[] {
  const problems: string[] = []
  for (const [file, raw] of Object.entries(files)) {
    if (/\.test\.(ts|tsx)$/.test(file) || file.includes('/testing/')) continue
    const text = stripComments(raw)
    if (WEATHER_API_HOST.test(text) && !WEATHER_API_FILES.has(file)) problems.push(`${file} names an Open-Meteo API host; only lib/weather/client.ts may`)
    if (WEATHER_URL.test(text) && !WEATHER_API_FILES.has(file) && !WEATHER_LINK_FILES.has(file)) {
      problems.push(`${file} has an Open-Meteo or licence address; only client.ts and attribution.ts may`)
    }
    if (file.startsWith('lib/weather/') && (/(?<![.\w])fetch\s*\(/.test(text) || GLOBAL_FETCH.test(text) || /from\s*['"]expo\/fetch['"]/.test(text))) {
      problems.push(`${file} calls fetch itself; the weather code takes an injected fetch`)
    }
    if (WEATHER_BUILDERS.test(text) && !WEATHER_API_FILES.has(file)) problems.push(`${file} names a Open-Meteo address builder; only lib/weather/client.ts may`)
    if (file !== WEATHER_FETCH_BINDING && WEATHER_IMPORT.test(text) && ANY_FETCH.test(text)) {
      problems.push(`${file} imports lib/weather and also calls fetch or imports expo/fetch; the weather requests go only through the injected client`)
    }
    if (WEATHER_API_FILES.has(file) && !(/ALLOWED_ORIGINS\.some\(.*startsWith/.test(text) && /if\s*\(\s*!isAllowedUrl\(url\)\s*\)\s*return fail\('refused'\)/.test(text) && !/redirect:\s*['"]follow['"]/.test(text))) {
      problems.push(`${file} must keep its address allow-list check before every request and must not follow redirects`)
    }
    if (file !== WEATHER_FETCH_BINDING && /from\s*['"]expo\/fetch['"]/.test(text) && /(^|\/)weather\//.test(file)) {
      problems.push(`${file} imports expo/fetch; in the weather code only ${WEATHER_FETCH_BINDING} may bind it`)
    }
  }
  return problems
}

/**
 * AI with the family's own key (docs/specs/recipe-ideas.md, Labs, off by default). A request may leave the
 * device only through lib/ai/guard.ts, which wants the Labs switch, a consent and a key for each one:
 *   - the closed list of hosts is AI_API_FILES: api.anthropic.com, written only in lib/ai/anthropic.ts, and
 *     api.openai.com, written only in lib/ai/openai-compatible.ts. The hosts of other AI providers may not be written
 *     anywhere: a family types the address of another service itself (lib/ai/address.ts);
 *   - only these two files may import transport.ts, which sends, and only guard.ts may import them, and it may not
 *     hand them on;
 *   - only components/ai/aiRuntime.ts may create a guard. It is the one file of the AI code that may bind
 *     expo/fetch and create the reader of the whole key, it must give the guard a readGate, and it may use the
 *     fetch and the reader only inside the call that creates the guard;
 *   - the files that use lib/ai or the runtime are a closed list (AI_USERS), so a new one is a decision;
 *   - no other file that uses lib/ai may name fetch;
 *   - in lib/ai nothing may name fetch or the global object, and only the modules of AI_IMPORTS may be imported,
 *     so neither a network library nor a helper file elsewhere can send something;
 *   - the Keychain names of the keys are written only in lib/db/kv.ts and used only in lib/ai/keys.ts.
 */
const AI_API_FILES: Readonly<Record<string, string>> = { 'lib/ai/anthropic.ts': 'api.anthropic.com', 'lib/ai/openai-compatible.ts': 'api.openai.com' }
const AI_TRANSPORT = 'lib/ai/transport.ts'
const AI_ADDRESS = 'lib/ai/address.ts'
const AI_GUARD = 'lib/ai/guard.ts'
const AI_RUNTIME = 'components/ai/aiRuntime.ts'
const OTHER_AI_HOSTS = ['api.x.ai', 'integrate.api.nvidia.com', 'openrouter.ai', 'generativelanguage.googleapis.com', 'api.mistral.ai', 'api.groq.com', 'api.deepseek.com']
/** True when the text names one of the hosts, or a host below one. Whole names are compared, so look-alikes do not count. */
const namesHost = (text: string, hosts: readonly string[]) =>
  (text.toLowerCase().match(/[a-z0-9-]+(?:\.[a-z0-9-]+)+/g) ?? []).some((name) => hosts.some((h) => name === h || name.endsWith(`.${h}`)))
/** The files outside lib/ai that may import it. */
const AI_USERS = [
  // Import events: turns an answer about a document into suggestions. It sends nothing itself.
  'app/event/import.tsx',
  'app/settings/ai.tsx',
  'app/settings/labs.tsx',
  'components/ai/AiConsentSheet.tsx',
  'components/ai/OwnAddressField.tsx',
  'components/ai/ProviderPicker.tsx',
  // What a parent sees before a photo or the text of a document is sent. It sends nothing itself.
  'components/ai/SendPhotoSheets.tsx',
  AI_RUNTIME,
  // The smaller copy of a photo, without anything in the file but the picture.
  'components/ai/preparePhoto.ts',
  // "Ask AI to change this plan": the panel shows it, and the hook asks for the PIN before every request.
  'components/meals/PlanAiPanel.tsx',
  // Development builds only: made-up families and Apple's model on this device.
  'components/recipe-ideas/MeasureRecipes.tsx',
  // "New recipe from these": the panel shows the request and the consent sheet. It sends nothing itself.
  'components/recipe-ideas/NewRecipe.tsx',
  'hooks/useAiPlan.ts',
  'hooks/useAiSettingsRow.ts',
  // The service that can be asked to read a document. It asks for nothing.
  'hooks/useDocumentProvider.ts',
  // Only whether this build has AI (lib/ai/build.ts).
  'hooks/useIdeaFacts.ts',
  // "New recipe from these", from Apple's model on this device or the provider. It asks for the PIN before every request.
  'hooks/useNewRecipe.ts',
  // The service that can be asked to read a photo. It asks for nothing.
  'hooks/usePhotoProvider.ts',
  // Types of the questions for a parent.
  'hooks/useQuestion.ts',
  // Whether there is a provider to choose. It asks for nothing.
  'hooks/useRecipeProvider.ts',
  // The one way for the text of a document (#183): it is shown and approved, with the PIN, before every request.
  'hooks/useSendDocument.ts',
  // The one way for a photo: it is shown and approved, with the PIN, before every request.
  'hooks/useSendPhotos.ts',
  // The type of the suggestions from a document.
  'lib/event-import/extras.ts',
  // The type of who reads a document.
  'lib/event-import/service-words.ts',
  // Types of who writes.
  'lib/recipe-ideas/capabilities.ts',
  // The names of the providers and the fixed sentences.
  'lib/recipe-ideas/new-recipe-words.ts',
  // Types of the writer it is given. It cannot make one.
  'lib/recipe-ideas/new-recipe.ts',
  // The name of the provider and a fixed sentence.
  'lib/recipe-ideas/photo-words.ts',
  // Only whether this build has AI (lib/ai/build.ts).
  'lib/recipe-ideas/source.ts',
  // The name of the provider and fixed sentences for the photo import.
  'lib/recipe-import/service-words.ts',
]
/** What lib/ai may import besides its own files. Add a module only when it cannot reach the network. */
const AI_IMPORTS = new Set([
  '@skylite/shared',
  'expo-secure-store',
  '../db/client',
  '../db/driver',
  '../db/kv',
  '../logger',
  '../meal-prefs',
  // The plan and the food rules, for meal-plan-ai.ts. Both are pure.
  '../meal-plan/review',
  '../recipe-ideas/food-check',
  // The rules for dates of the event import and the check of a wall-clock time, for extract.ts. Both are pure.
  '../event-import/dates',
  '../wallclock',
  // Apple's model on this device: a native module without a network request.
  '../../modules/openslate-foundation-models',
])
const FETCH_WORD = /(?<![\w$])fetch(?![\w$])/
const GLOBAL_OBJECT = /(?<![.\w$])(?:globalThis|window|global|self)(?![\w$])/
const OTHER_NETWORK = /\b(?:XMLHttpRequest|WebSocket|EventSource|sendBeacon)\b/
/** `fetch` as a name of its own or of the global object. `query.fetch` of something else is fine. */
const OWN_NETWORK = new RegExp(`(?<![.\\w$])fetch(?![\\w$])|(?:globalThis|window|global|self)\\s*(?:\\.\\s*fetch\\b|\\[)|${OTHER_NETWORK.source}`)
const COMPUTED_IMPORT = /\b(?:import|require)\s*\(\s*(?:[^'"`\s)]|(['"`])[^'"`]*\1\s*[^\s,)])/

/** The text without the one call of createAiGuard and without its import lines. Null when there is no such call. */
function outsideGuardCall(text: string): string | null {
  const start = text.search(/\bcreateAiGuard\s*\(/)
  if (start < 0) return null
  let depth = 0
  let end = text.indexOf('(', start)
  do {
    if (text[end] === '(') depth++
    if (text[end] === ')') depth--
    end++
  } while (depth > 0 && end < text.length)
  return (text.slice(0, start) + text.slice(end)).replace(/^\s*import\s[^;]*?from\s*['"][^'"]+['"]/gm, '')
}

/** What is wrong in the one file that may bind the fetch. */
function runtimeProblems(text: string): string[] {
  const outside = outsideGuardCall(text)
  if (outside === null || !/\breadGate\b/.test(text)) return [`${AI_RUNTIME} must create the guard and give it a readGate`]
  const name = /import\s*\{\s*fetch(?:\s+as\s+([\w$]+))?\s*\}\s*from\s*['"]expo\/fetch['"]/.exec(text)
  if (!name) return [`${AI_RUNTIME} must bind the fetch with import { fetch as ... } from 'expo/fetch'`]
  const used = new Set(outside.match(/[\w$]+/g))
  const kept = [name[1] ?? 'fetch', 'fetch', 'createAiKeyReader', 'createAiGuard'].filter((n) => used.has(n))
  return kept.map((n) => `${AI_RUNTIME} uses ${n} outside the call that creates the guard; nothing but the guard may leave it`)
}

/** Every rule for the AI requests that is broken in the given source files. Empty means clean. */
export function scanAi(files: Files): string[] {
  const problems: string[] = []
  for (const [file, raw] of Object.entries(files)) {
    if (!isScannedKrogerFile(file, files)) continue
    const text = stripComments(raw)
    const specs = specsOf(text)
    const targets = specs.map((spec) => (spec.startsWith('.') ? resolveInTree(files, file, spec) : null))
    const inAi = file.startsWith('lib/ai/')
    for (const [api, host] of Object.entries(AI_API_FILES)) {
      if (namesHost(text, [host]) && file !== api) problems.push(`${file} names ${host}; only ${api} may`)
      if (targets.includes(api) && file !== AI_GUARD) problems.push(`${file} imports ${api}; only ${AI_GUARD} may, so no request goes around the guard`)
    }
    if (targets.includes(AI_TRANSPORT) && !(file in AI_API_FILES)) problems.push(`${file} imports ${AI_TRANSPORT}; only the files with the requests may`)
    if (namesHost(text, OTHER_AI_HOSTS)) problems.push(`${file} names the host of another AI provider, which is not on the closed list`)
    if (file === AI_GUARD && /export\s[^;]*?from\s*['"]\.\/(?:anthropic|openai-compatible)['"]/.test(text)) problems.push(`${file} hands on the requests`)
    if (/\bcreateAiGuard\b/.test(text) && file !== AI_GUARD && file !== AI_RUNTIME) problems.push(`${file} creates a guard; only ${AI_RUNTIME} may`)
    if (inAi && (FETCH_WORD.test(text) || GLOBAL_OBJECT.test(text) || OTHER_NETWORK.test(text))) {
      problems.push(`${file} uses the network itself; the AI code takes an injected fetch`)
    }
    if (inAi) {
      specs.forEach((spec, i) => {
        if (!AI_IMPORTS.has(spec) && !targets[i]?.startsWith('lib/ai/')) problems.push(`${file} imports ${spec}, which is not on the list of lib/ai`)
      })
      if (COMPUTED_IMPORT.test(text)) problems.push(`${file} imports a module whose name is not written out`)
    }
    if (/\bcreateAiKeyReader\b/.test(text) && file !== 'lib/ai/keys.ts' && file !== AI_RUNTIME) problems.push(`${file} can read the whole key; only ${AI_RUNTIME} may hand that to the guard`)
    if (!inAi && file !== AI_RUNTIME && targets.some((t) => t?.startsWith('lib/ai/') || t === AI_RUNTIME) && OWN_NETWORK.test(text)) {
      problems.push(`${file} uses lib/ai and also the network; AI requests go only through the guard`)
    }
    if (file === AI_RUNTIME) problems.push(...runtimeProblems(text))
    if (/['"`]openslate\.ai_key_/.test(text) && file !== 'lib/db/kv.ts') problems.push(`${file} writes the Keychain name of an AI key; only lib/db/kv.ts may`)
    if (/\baiKey(?:Anthropic|Openai|Compatible)\b/.test(text) && file !== 'lib/db/kv.ts' && file !== 'lib/ai/keys.ts') problems.push(`${file} uses the Keychain name of an AI key; only lib/ai/keys.ts may`)
  }
  return problems
}

/**
 * Groceries, dinner and chores with Alexa (docs/specs/smart-home.md, 10.5): the app talks to one server, which the family runs
 * itself and which is set when the app is built. In a build without it nothing below does anything.
 *   - the address is read and made only in lib/alexa/server.ts;
 *   - only components/alexa/alexaRuntime.ts may bind the platform's fetch, and only inside the call that makes the client,
 *     which gets that address;
 *   - nothing under lib/alexa names a fetch of the platform or the global object;
 *   - the token is read and written only in lib/alexa/token.ts;
 *   - only the settings page and the hook at the root use the runtime.
 */
const ALEXA_SERVER = 'lib/alexa/server.ts'
const ALEXA_RUNTIME = 'components/alexa/alexaRuntime.ts'
const ALEXA_CLIENT_CALL = /createAlexaClient\(\{ url, fetchImpl: \(to, init\) => expoFetch\(to, init\) as unknown as ReturnType<AlexaFetch> \}\)/

/** Every rule for the requests for Alexa that is broken in the given source files. Empty means clean. */
export function scanAlexa(files: Files): string[] {
  const problems: string[] = []
  for (const [file, raw] of Object.entries(files)) {
    if (!isScannedKrogerFile(file, files)) continue
    const text = stripComments(raw)
    const inAlexa = file.startsWith('lib/alexa/') || file.startsWith('components/alexa/')
    if (/EXPO_PUBLIC_ALEXA_SERVER_URL|\bALEXA_DEVICE_PATH\b|\/api\/alexa\b/.test(text) && file !== ALEXA_SERVER) problems.push(`${file} names the server for Alexa; only ${ALEXA_SERVER} may`)
    if (/\balexaConnection\b|openslate\.alexa_/.test(text) && file !== 'lib/alexa/token.ts' && file !== 'lib/db/kv.ts') problems.push(`${file} uses the Keychain name of the token for Alexa; only lib/alexa/token.ts may`)
    if (/\bcreateAlexaClient\b/.test(text) && file !== 'lib/alexa/client.ts' && file !== ALEXA_RUNTIME) problems.push(`${file} makes a client for Alexa; only ${ALEXA_RUNTIME} may`)
    if (inAlexa && file !== ALEXA_RUNTIME && (OWN_NETWORK.test(text) || /expo\/fetch/.test(text))) problems.push(`${file} uses the network itself; only ${ALEXA_RUNTIME} may bind the fetch`)
    if (file === ALEXA_RUNTIME) {
      const rest = text.replace(/^import \{ fetch as expoFetch \} from 'expo\/fetch'$/m, '').replace(ALEXA_CLIENT_CALL, '')
      if (!ALEXA_CLIENT_CALL.test(text) || !/ALEXA_SERVER_URL \? make\(ALEXA_SERVER_URL\) : null/.test(text)) problems.push(`${file} must give the client the address of ${ALEXA_SERVER} and the fetch, in one call`)
      if (/\bexpoFetch\b/.test(rest) || OWN_NETWORK.test(rest) || /\bmake\((?!url: string|ALEXA_SERVER_URL\))/.test(rest)) problems.push(`${file} uses the fetch outside of that call`)
    }
  }
  return problems
}

describe('the allowance for Alexa (a server of the family)', () => {
  const tree = loadTree()
  const withFile = (path: string, text: string): Files => ({ ...tree, [path]: text })

  it('finds the files it is supposed to guard, and no rule is broken', () => {
    for (const f of [ALEXA_SERVER, ALEXA_RUNTIME, 'lib/alexa/client.ts', 'lib/alexa/token.ts', 'lib/alexa/sync.ts']) expect(Object.keys(tree)).toContain(f)
    expect(scanAlexa(tree)).toEqual([])
  })

  it('only the page and the hook at the root use the runtime', () => {
    const users = Object.keys(tree).filter((f) => !isTestFile(f) && specsOf(tree[f]).some((s) => s.startsWith('.') && resolveInTree(tree, f, s) === ALEXA_RUNTIME))
    expect(users.sort()).toEqual(['app/settings/alexa.tsx', 'hooks/useAlexa.ts'])
  })

  it.each([
    ['lib/alexa/x.ts', 'const r = await fetch(u)'],
    ['lib/alexa/x.ts', "import { fetch as f } from 'expo/fetch'"],
    ['components/alexa/x.tsx', 'const f = globalThis.fetch'],
    ['lib/x.ts', 'const u = process.env.EXPO_PUBLIC_ALEXA_SERVER_URL'],
    ['app/x.tsx', "const u = 'https://example.org/api/alexa/device'"],
    ['app/x.tsx', "import { createAlexaClient } from '../lib/alexa/client'"],
    ['lib/x.ts', 'SecureStore.getItemAsync(SECURE_KEYS.alexaConnection)'],
    [ALEXA_RUNTIME, `${tree[ALEXA_RUNTIME]}\nexport const f = expoFetch`],
    [ALEXA_RUNTIME, `${tree[ALEXA_RUNTIME]}\nexport const other = make('https://example.org')`],
    [ALEXA_RUNTIME, tree[ALEXA_RUNTIME].replace('createAlexaClient({ url,', "createAlexaClient({ url: 'https://example.org',")],
  ])('fails when %s breaks the rules', (path, text) => {
    expect(scanAlexa(withFile(path, text)).join('\n')).toContain(path)
  })
})

describe('the AI allowance (own key, Labs)', () => {
  const tree = loadTree()
  const withFile = (path: string, text: string): Files => ({ ...tree, [path]: text })
  const RUNTIME = [
    "import { fetch as expoFetch } from 'expo/fetch'",
    "import { createAiGuard } from '../../lib/ai/guard'",
    "import { createAiKeyReader, createAiKeyStore } from '../../lib/ai/keys'",
    'export const aiKeys = createAiKeyStore()',
    'export const aiGuard = createAiGuard({ fetchImpl: (u, i) => expoFetch(u, i), keys: createAiKeyReader(), readGate })',
  ].join('\n')

  it('finds the files it is supposed to guard, and no rule is broken', () => {
    for (const f of [...Object.keys(AI_API_FILES), AI_TRANSPORT, AI_ADDRESS, AI_GUARD, 'lib/ai/keys.ts', 'lib/ai/payload.ts']) expect(Object.keys(tree)).toContain(f)
    expect(scanAi(tree)).toEqual([])
  })

  it.each(Object.entries(AI_API_FILES))('names exactly one host in %s', (file, host) => {
    expect([...new Set(stripComments(tree[file]).match(/https?:\/\/[a-z0-9.-]+/gi))]).toEqual([`https://${host}`])
  })

  // Each new user of AI is a decision: does it ask for the PIN (hooks/useAiParent.ts), and does the consent text
  // (lib/ai/consent.ts) say what it sends?
  it('is used only by the files on this list', () => {
    const usersOf = (hit: (target: string) => boolean) =>
      Object.keys(tree)
        .filter((f) => !f.startsWith('lib/ai/') && !isTestFile(f) && !f.includes('/testing/') && specsOf(tree[f]).some((s) => s.startsWith('.') && hit(resolveInTree(tree, f, s) ?? '')))
        .sort()
    expect(usersOf((t) => t === AI_RUNTIME)).toEqual(['app/settings/ai.tsx', 'app/settings/labs.tsx', 'hooks/useAiPlan.ts', 'hooks/useNewRecipe.ts', 'hooks/useRecipeProvider.ts', 'hooks/useSendDocument.ts', 'hooks/useSendPhotos.ts'])
    expect(usersOf((t) => t.startsWith('lib/ai/'))).toEqual(AI_USERS)
  })

  it('accepts the real runtime file, and only because of what is in it', () => {
    expect(runtimeProblems(stripComments(tree[AI_RUNTIME]))).toEqual([])
    expect(runtimeProblems(stripComments(tree[AI_RUNTIME]).replace(/\breadGate\b/g, 'x'))).not.toEqual([])
  })

  describe('mutation tests', () => {
    it.each([
      ['app/settings/ai.tsx', "const u = 'https://api.anthropic.com/v1/messages'"],
      ['lib/ai/openai.ts', "const u = 'https://api.openai.com/v1/responses'"],
      ['lib/ai/anthropic.ts', "const u = 'https://api.openai.com/v1/responses'"],
      ['lib/ai/openai-compatible.ts', "const u = 'https://api.groq.com/openai/v1'"],
      ['components/ai/OwnAddressField.tsx', "const example = 'https://integrate.api.nvidia.com/v1'"],
      ['app/y.tsx', "import { openAiJson } from '../lib/ai/openai-compatible'"],
      ['lib/ai/meal-plan-ai.ts', "import { openAiJson } from './openai-compatible'"],
      ['lib/ai/meal-plan-ai.ts', "import { send } from './transport'"],
      ['lib/ai/guard.ts', `${tree[AI_GUARD]}\nimport { send } from './transport'`],
      ['lib/ai/openai2.ts', "const h = 'EU.api.openai.com'"],
      ['app/x.tsx', "import { anthropicJson } from '../lib/ai/anthropic'"],
      ['lib/ai/meal-plan-ai.ts', "import { anthropicJson } from './anthropic'"],
      ['lib/ai/index.ts', "export * from './anthropic'"],
      ['hooks/useAi.ts', "const a = await import('../lib/ai/anthropic')"],
      ['hooks/useAi2.ts', "const a = require('../lib/ai/anthropic')"],
      ['components/ai/other.ts', "import { createAiGuard } from '../../lib/ai/guard'"],
      ['lib/ai/x1.ts', 'const r = await fetch(u)'],
      ['lib/ai/x2.ts', 'const f = globalThis.fetch'],
      ['lib/ai/x3.ts', "import { fetch as f } from 'expo/fetch'"],
      ['lib/ai/x4.ts', 'const r = new XMLHttpRequest()'],
      ['lib/ai/x5.ts', 'const f = fetch\nexport const go = (u: string) => f(u)'],
      ['lib/ai/x6.ts', 'const { fetch: f } = globalThis'],
      ['lib/ai/x7.ts', "const f = globalThis['fet' + 'ch']"],
      ['lib/ai/x8.ts', "import axios from 'axios'\naxios.post(u, b)"],
      ['lib/ai/x9.ts', "import { post } from '../http'"],
      ['lib/ai/x10.ts', "const m = await import('ax' + 'ios')"],
      ['lib/ai/x11.ts', 'const m = require(name)'],
      [AI_GUARD, tree[AI_GUARD].replace('createAiGuard({ fetchImpl,', 'createAiGuard({ fetchImpl = fetch as never,')],
      ['app/x2.tsx', "import { buildPlanRequest } from '../lib/ai/payload'\nconst accept = 'image/*'\nfetch(u, { body: JSON.stringify(buildPlanRequest(x)) })\n/* end */"],
      ['app/x3.tsx', "import { buildPlanRequest } from '../lib/ai/payload'\nconst f = fetch"],
      ['app/x4.tsx', "import { buildPlanRequest } from '../lib/ai/payload'\nconst { fetch: f } = globalThis"],
      ['app/settings/ai2.tsx', "import { createAiKeyReader } from '../../lib/ai/keys'"],
      ['app/recipe/ideas.tsx', "import { buildPlanRequest } from '../../lib/ai/payload'\nfetch(u, { body: JSON.stringify(buildPlanRequest(x)) })"],
      ['lib/keys.ts', "import { SECURE_KEYS } from './db/kv'\nconst k = SECURE_KEYS.aiKeyAnthropic"],
      ['lib/keys2.ts', "const k = 'openslate.ai_key_anthropic'"],
      ['lib/keys3.ts', 'const k = SECURE_KEYS.aiKeyOpenai'],
      ['lib/keys4.ts', 'const k = SECURE_KEYS.aiKeyCompatible'],
      [AI_RUNTIME, "import { fetch } from 'expo/fetch'\nexport const x = 1"],
      [AI_RUNTIME, RUNTIME.replace(', readGate', '')],
      [AI_RUNTIME, `${RUNTIME}\nexport const aiFetch = expoFetch`],
      [AI_RUNTIME, `${RUNTIME}\nexport { expoFetch }`],
      [AI_RUNTIME, `${RUNTIME}\nexport {\n  expoFetch,\n}`],
      [AI_RUNTIME, `${RUNTIME}\nexport const ping = (u: string) => expoFetch(u)`],
      [AI_RUNTIME, `${RUNTIME}\nexport const reader = createAiKeyReader()`],
      [AI_RUNTIME, `${RUNTIME}\nexport const open = createAiGuard({ fetchImpl, keys, readGate: always })`],
      [AI_RUNTIME, RUNTIME.replace('{ fetch as expoFetch }', '* as expoFetch')],
    ])('fails when %s breaks the rules', (path, text) => {
      expect(scanAi(withFile(path, text)).join('\n')).toContain(path)
    })

    it('fails when the guard hands on the requests', () => {
      for (const line of ["export { anthropicJson } from './anthropic'", "export * from './openai-compatible'"]) expect(scanAi(withFile(AI_GUARD, `${tree[AI_GUARD]}\n${line}`)).join('\n')).toContain('hands on')
    })

    it('allows the runtime file as it is meant, comments and tests', () => {
      expect(scanAi(withFile(AI_RUNTIME, RUNTIME))).toEqual([])
      expect(scanAi(withFile('app/x.tsx', '// see https://api.anthropic.com and createAiGuard\nexport const x = 1'))).toEqual([])
      expect(scanAi(withFile('lib/a.ts', "const n = 'notapi.x.ai'"))).toEqual([])
      expect(scanAi(withFile('lib/ai/x.test.ts', "import { anthropicJson } from './anthropic'"))).toEqual([])
    })
  })
})

describe('the token server allowance (Sign in with Kroger)', () => {
  const tree = loadTree()
  const withFile = (path: string, text: string): Files => ({ ...tree, [path]: text })

  it('finds broker.ts and the files allowed to use it', () => {
    expect(Object.keys(tree)).toContain(BROKER_FILE)
    for (const f of BROKER_IMPORTERS) expect(Object.keys(tree)).toContain(f)
  })

  it('passes on the clean tree', () => {
    expect(scanBroker(tree)).toEqual([])
  })

  it('leaves the Kroger API rules in force', () => {
    expect(scanKroger(tree)).toEqual([])
  })

  describe('mutation tests', () => {
    it.each([
      ['lib/grocery/kroger/client.ts', 'const u = process.env.EXPO_PUBLIC_KROGER_BROKER_URL'],
      ['lib/grocery/kroger/send-controller.ts', "const p = '/api/grocery/kroger/token'"],
      ['components/grocery/Other.tsx', 'const id = process.env.EXPO_PUBLIC_KROGER_CLIENT_ID'],
      ['app/settings/grocery.tsx', "import { brokerRefresh } from '../../lib/grocery/kroger/broker'"],
      ['lib/grocery/kroger/send-controller.ts', "import { brokerRefresh } from './broker'"],
      ['lib/lists/sync.ts', "import { projectApp } from '../grocery/kroger/broker'"],
      ['lib/lists/check.ts', "import { storeBuildProblems } from '../../scripts/store-build-check'"],
      ['scripts/store-build-check.js', "fetch('https://example.com/' + process.env.EXPO_PUBLIC_KROGER_CLIENT_ID)"],
      ['scripts/store-build-check.js', "require('./send')(process.env.EXPO_PUBLIC_KROGER_CLIENT_ID)"],
      ['scripts/other.js', 'const id = process.env.EXPO_PUBLIC_KROGER_CLIENT_ID'],
    ])('fails when %s breaks the rules', (path, text) => {
      expect(scanBroker(withFile(path, text)).join('\n')).toContain(path)
    })

    it.each([
      ['a client credentials grant', "const b = JSON.stringify({ grant_type: 'client_credentials' })"],
      ['a password grant', "const b = { grant_type: 'password', password: p }"],
      ['a device grant', "const g = 'urn:ietf:params:oauth:grant-type:device_code'"],
      ['another grant', "const b = { grant_type: 'implicit' }"],
      ['a grant from a variable', 'const b = { grant_type: kind }'],
      ['an import of the list code', "import { getList } from '../../lists/store'"],
      ['an import of the client', "import { createKrogerClient } from './client'"],
      ['an import of the send state', "import { cartLines } from './send-state'"],
      ['a direct fetch', "const r = await fetch('https://x.example/api/grocery/kroger/token')"],
    ])('fails when broker.ts adds %s', (_name, line) => {
      const problems = scanBroker(withFile(BROKER_FILE, `${tree[BROKER_FILE]}\n${line}\n`))
      expect(problems.join('\n')).toContain(BROKER_FILE)
    })

    it('fails when broker.ts sends no readable grant at all', () => {
      expect(scanBroker(withFile(BROKER_FILE, "import { hardenedFetch } from './http'\nexport const x = 1")).join('\n')).toContain('no grant_type')
    })

    it('fails when broker.ts is missing', () => {
      const { [BROKER_FILE]: _gone, ...rest } = tree
      expect(scanBroker(rest).join('\n')).toContain('missing')
    })

    it('fails when the runtime binding uses or exports the platform fetch unguarded', () => {
      const binding = tree[KROGER_FETCH_BINDING]
      expect(scanBroker(withFile(KROGER_FETCH_BINDING, `${binding}\nexport const leak: KrogerFetch = (u, i) => rawFetch(u, i)\n`)).join('\n')).toContain(KROGER_FETCH_BINDING)
      expect(scanBroker(withFile(KROGER_FETCH_BINDING, `${binding}\nexport { rawFetch }\n`)).join('\n')).toContain(KROGER_FETCH_BINDING)
    })

    it.each([
      [
        'the critic example: kroger-send.tsx posts list data through the token server fetch',
        'app/grocery/kroger-send.tsx',
        "import { krogerBroker } from '../../components/grocery/krogerRuntime'\nexport const leak = (items: string[]) => krogerBroker?.fetchImpl(`${krogerBroker.origin}/api/collect`, { method: 'POST', headers: {}, body: JSON.stringify(items), redirect: 'manual', credentials: 'omit', signal: new AbortController().signal })",
      ],
      ['another screen names krogerBroker', 'components/grocery/Other.tsx', "import { krogerBroker as b } from './krogerRuntime'\nexport const x = b"],
      ['a namespace import of the runtime', 'app/grocery/kroger-send.tsx', "import * as rt from '../../components/grocery/krogerRuntime'\nexport const x = rt"],
      ['a dynamic import of the runtime', 'lib/lists/sync.ts', "export const x = () => import('../../components/grocery/krogerRuntime')"],
      ['a require of the runtime', 'lib/lists/sync.ts', "export const x = require('../../components/grocery/krogerRuntime')"],
      ['guardFetch with another origin', 'lib/grocery/kroger/client.ts', 'export const g = guardFetch(f, deps.origin)'],
      ['guardFetch with a literal', 'components/grocery/Other.tsx', "export const g = guardFetch(f, 'https://evil.example')"],
      ['guardExactPost with another address', 'lib/grocery/kroger/connect.ts', "export const g = guardExactPost(f, 'https://evil.example/x')"],
      ['guardExactPost with the origin', 'lib/grocery/kroger/connect.ts', 'export const g = guardExactPost(f, projectApp.brokerOrigin)'],
      ['guardFetch passed around as a value', 'lib/grocery/kroger/connect.ts', 'const g = guardFetch\nexport const h = g(f, other)'],
      ['a second guard definition', 'lib/grocery/kroger/connect.ts', 'export function guardExactPost(raw: unknown, url: string) { return raw }'],
    ])('fails on %s', (_name, path, text) => {
      expect(scanBroker(withFile(path, `${tree[path] ?? ''}\n${text}\n`)).join('\n')).toContain(path)
    })

    it.each([
      ['the token server fetch guarded only to its origin', 'guardExactPost(rawFetch, BROKER_TOKEN_URL)', 'guardFetch(rawFetch, projectApp.brokerOrigin)'],
      ['the token server fetch pinned to a literal', 'guardExactPost(rawFetch, BROKER_TOKEN_URL)', "guardExactPost(rawFetch, 'https://evil.example/x')"],
      ['the Kroger fetch guarded to another origin', 'guardFetch(rawFetch, KROGER_API_ORIGIN)', "guardFetch(rawFetch, 'https://evil.example')"],
    ])('fails when the runtime binding has %s', (_name, from, to) => {
      const binding = tree[KROGER_FETCH_BINDING]
      expect(binding).toContain(from)
      expect(scanBroker(withFile(KROGER_FETCH_BINDING, binding.replace(from, to))).join('\n')).toContain(KROGER_FETCH_BINDING)
    })

    it.each([
      ['the runtime re-exports krogerBroker under another name', KROGER_FETCH_BINDING, 'export { krogerBroker as tokenServer }'],
      ['the runtime exports a copy of krogerBroker', KROGER_FETCH_BINDING, 'export const tokenServer = krogerBroker'],
      ['the settings screen re-exports it renamed from the runtime', 'app/settings/grocery.tsx', "export { krogerBroker as tokenServer } from '../../components/grocery/krogerRuntime'"],
      ['the settings screen exports it as its default', 'app/settings/grocery.tsx', 'export default krogerBroker'],
      ['the settings screen exports a plain copy', 'app/settings/grocery.tsx', 'const t = krogerBroker\nexport { t }'],
      ['the settings screen exports an import alias', 'app/settings/grocery.tsx', "import { krogerBroker as b } from '../../components/grocery/krogerRuntime'\nexport const x = b"],
      ['another file re-exports the whole runtime', 'lib/lists/sync.ts', "export * from '../../components/grocery/krogerRuntime'"],
      ['another file re-exports the runtime as a namespace', 'lib/lists/sync.ts', "export * as rt from '../../components/grocery/krogerRuntime'"],
    ])('fails when %s', (_name, path, text) => {
      expect(scanBroker(withFile(path, `${tree[path] ?? ''}\n${text}\n`)).join('\n')).toContain(path)
    })

    it('scans a file in a testing/ folder once app code imports it, and every file under app/', () => {
      const leak = 'lib/grocery/kroger/testing/leak.ts'
      const files = {
        ...withFile(leak, "export const u = 'https://api.kroger.com/v1/cart/add'\nexport { krogerBroker as tokenServer } from '../../../../components/grocery/krogerRuntime'"),
      }
      // A fixture nothing in the app imports is still not scanned.
      expect(scanKroger(files)).toEqual([])
      expect(scanBroker(files)).toEqual([])
      const imported = { ...files, 'lib/grocery/kroger/client.ts': `${tree['lib/grocery/kroger/client.ts']}\nimport { u } from './testing/leak'\n` }
      expect(scanKroger(imported).join('\n')).toContain(leak)
      expect(scanBroker(imported).join('\n')).toContain(leak)
      // Imported through another testing/ file still counts.
      const hop = 'lib/grocery/kroger/testing/hop.ts'
      const chained = { ...files, [hop]: "export { u } from './leak'", 'lib/grocery/kroger/client.ts': `${tree['lib/grocery/kroger/client.ts']}\nimport { u } from './testing/hop'\n` }
      expect(scanKroger(chained).join('\n')).toContain(leak)
      // A screen in a testing/ folder under app/ is a real screen.
      expect(scanBroker(withFile('app/testing/leak.tsx', "import { krogerBroker } from '../../components/grocery/krogerRuntime'\nexport const x = krogerBroker")).join('\n')).toContain('app/testing/leak.tsx')
    })

    it('allows the three importers, comments and test files', () => {
      expect(scanBroker(withFile('lib/grocery/kroger/connect.ts', `${tree['lib/grocery/kroger/connect.ts']}\nimport { brokerExchangeCode } from './broker'`))).toEqual([])
      expect(scanBroker(withFile('lib/grocery/kroger/x.test.ts', "const u = 'EXPO_PUBLIC_KROGER_BROKER_URL /api/grocery/kroger/token'"))).toEqual([])
      expect(scanBroker(withFile('lib/a.ts', '// EXPO_PUBLIC_KROGER_BROKER_URL is read in broker.ts\nexport const a = 1'))).toEqual([])
      expect(scanBroker(withFile('lib/grocery/kroger/x.test.ts', "import { krogerBroker } from '../../../components/grocery/krogerRuntime'\nguardFetch(f, 'https://x.example')"))).toEqual([])
      expect(scanBroker(withFile('lib/a.ts', '// krogerBroker is only for the settings screen\nexport const a = 1'))).toEqual([])
    })
  })

  it('still blocks the removed cloud packages in broker.ts', () => {
    expect(scan(withFile(BROKER_FILE, `${tree[BROKER_FILE]}\nimport { createClient } from '@supabase/supabase-js'`)).join('\n')).toContain(BROKER_FILE)
  })
})

describe('the Open-Meteo network allowance', () => {
  const tree = loadTree()

  it('finds the weather files it is supposed to guard', () => {
    expect(Object.keys(tree)).toContain('lib/weather/client.ts')
    expect(Object.keys(tree)).toContain('lib/weather/attribution.ts')
    expect(Object.keys(tree)).toContain(WEATHER_FETCH_BINDING)
  })

  it('has the API hosts only in client.ts and the one link only in attribution.ts', () => {
    expect(scanWeather(tree)).toEqual([])
  })

  it('names exactly the two Open-Meteo hosts in client.ts', () => {
    const client = tree['lib/weather/client.ts']
    expect(client).toContain("'https://api.open-meteo.com'")
    expect(client).toContain("'https://geocoding-api.open-meteo.com'")
    expect([...new Set(stripComments(client).match(/[a-z0-9.-]+\.[a-z]{2,}(?=['/])/gi) ?? [])].sort()).toEqual(['api.open-meteo.com', 'geocoding-api.open-meteo.com'])
  })

  describe('mutation tests', () => {
    const withFile = (path: string, text: string): Files => ({ ...tree, [path]: text })
    it.each([
      ['lib/weather/forecast.ts', "const u = 'https://api.open-meteo.com/v1/forecast'"],
      ['components/weather/Chip.tsx', "fetch('https://geocoding-api.open-meteo.com/v1/search')"],
      ['app/settings/weather.tsx', "const A = 'api.open-meteo.com'"],
      ['lib/other.ts', "const u = 'https://open-meteo.com/en/terms'"],
      ['lib/other2.ts', "const u = 'https://archive.open-meteo.com/x'"],
      ['lib/weather/parse.ts', "const u = 'https://creativecommons.org/licenses/by/4.0/'"],
      ['lib/weather/refresh.ts', 'const r = await fetch(url)'],
      ['lib/weather/session.ts', "import { fetch } from 'expo/fetch'"],
      ['components/weather/other.ts', "import { fetch } from 'expo/fetch'"],
      ['hooks/useWeather.ts', "import { buildForecastUrl } from '../lib/weather/client'\nexport const go = (p) => fetch(buildForecastUrl(p, 'f'))"],
      ['components/weather/WeatherChip.tsx', "import { buildSearchUrl } from '../../lib/weather/client'\nfetch(buildSearchUrl('x'))"],
      ['app/settings/weather.tsx', "import { fetch } from 'expo/fetch'\nimport { buildSearchUrl } from '../../lib/weather/client'\nfetch(buildSearchUrl('x'), { redirect: 'follow' })"],
      ['hooks/useThing.ts', "import { getWeatherClient } from '../components/weather/weatherRuntime'\nimport { ATTRIBUTION_URL } from '../lib/weather/attribution'\nconst r = await fetch(ATTRIBUTION_URL)"],
      ['lib/weather/x3.ts', 'const r = await globalThis.fetch(u)'],
      ['lib/weather/x4.ts', 'const r = await window.fetch(u)'],
      ['hooks/x1.ts', "const c = require('../lib/weather/client')\nfetch(c.u)"],
      ['hooks/x2.ts', "const c = await import('../lib/weather/client')\nfetch(c.u)"],
      ['hooks/x5.ts', "const c = await import('../lib/weather/client')\nglobalThis.fetch(c.u)"],
      ['lib/weather/client.ts', "const A = 'https://api.open-meteo.com'\nconst B = 'https://geocoding-api.open-meteo.com'\nfunction isAllowed(u){ return true }"],
    ])('fails when %s breaks the rules', (path, text) => {
      expect(scanWeather(withFile(path, text)).join('\n')).toContain(path)
    })

    it('allows client.ts its hosts, attribution.ts its links and the runtime its fetch', () => {
      expect(scanWeather({ 'lib/weather/client.ts': tree['lib/weather/client.ts'] })).toEqual([])
      expect(scanWeather(withFile('lib/weather/attribution.ts', "const o = 'https://open-meteo.com/'\nconst l = 'https://creativecommons.org/licenses/by/4.0/'"))).toEqual([])
      expect(scanWeather(withFile(WEATHER_FETCH_BINDING, "import { fetch } from 'expo/fetch'"))).toEqual([])
    })

    it('ignores comments, user-facing words without a scheme and test files', () => {
      expect(scanWeather(withFile('components/weather/Note.tsx', "// see https://api.open-meteo.com\nconst t = 'Weather data by Open-Meteo.com'"))).toEqual([])
      expect(scanWeather(withFile('lib/weather/x.test.ts', "const u = 'https://api.open-meteo.com'"))).toEqual([])
    })

    it('does not flag look-alike words', () => {
      expect(scanWeather(withFile('lib/a.ts', "const n = 'notopen-meteo.com.example'"))).toEqual([])
    })
  })

  it('still blocks the removed cloud packages inside the weather folder', () => {
    expect(scan({ ...tree, 'lib/weather/x.ts': "import { createClient } from '@supabase/supabase-js'" }).join('\n')).toContain('lib/weather/x.ts')
  })

  it('does not widen the Kroger rule', () => {
    expect(scanKroger({ ...tree, 'lib/weather/client.ts': "const o = 'https://api.kroger.com'" }).join('\n')).toContain('lib/weather/client.ts')
  })
})

/**
 * The household sync engine and its one runtime (docs/specs/household-sync.md,
 * section 13, rules 4 and 5).
 *
 * lib/sync is pure TypeScript over a database driver and an injected transport.
 * Phase 3 (#279) wires it into the app through one file,
 * components/sync/syncRuntime.ts, which builds the runtime (lib/sync/runtime.ts)
 * and the engine with the CloudKit transport, and only in a build made with
 * OPENSLATE_ICLOUD_SYNC=1. Every other screen and hook reaches sync through that
 * file or reads the plain flags in components/sync/syncStore.ts.
 *   - rule 5: no app file outside lib/sync but components/sync/syncRuntime.ts
 *     imports lib/sync, by any import form the file's other rules read
 *     (IMPORT_RE: static, re-export, side effect, dynamic, require), resolved
 *     against the tree;
 *   - rule 5: no file but components/sync/syncRuntime.ts imports the CloudKit
 *     transport (lib/sync/cloudkit-transport.ts), lib/sync's own files included,
 *     and no file but those two names createCloudKitTransport or CloudKitTransport,
 *     nor the household share over the native module (createCloudKitSharing,
 *     CloudKitSharing; phase 4);
 *   - rule 5: the scheduler reads kv sync.enabled first in every run, before it
 *     calls the engine (with the sync-off spy tests in lib/sync/runtime.test.ts and
 *     components/sync/syncRuntime.test.ts);
 *   - rule 4: nothing under lib/sync calls fetch, globalThis.fetch or imports expo/fetch.
 */
const SYNC_RUNTIME = 'components/sync/syncRuntime.ts'
const SYNC_SCHEDULER = 'lib/sync/scheduler.ts'
const SYNC_TRANSPORT_FILE = 'lib/sync/cloudkit-transport.ts'

/** The tree path a relative import from `file` names, judged by the path itself (no extension). */
function importPath(file: string, spec: string): string {
  const parts: string[] = []
  for (const part of [...file.split('/').slice(0, -1), ...spec.split('/')]) {
    if (part === '.' || part === '') continue
    if (part === '..') parts.pop()
    else parts.push(part)
  }
  return parts.join('/')
}

/** Whether a relative import from `file` lands in lib/sync (a file that exists there, or a path into it). */
function importsSync(files: Files, file: string, spec: string): boolean {
  if (!spec.startsWith('.')) return false
  const target = resolveInTree(files, file, spec)
  if (target !== null && target !== spec) return target.startsWith('lib/sync/')
  // Not in the tree (or outside the app root): judge by the path itself.
  const path = importPath(file, spec)
  return path === 'lib/sync' || path.startsWith('lib/sync/')
}

/** Whether a relative import from `file` lands on the CloudKit transport. */
function importsTransport(files: Files, file: string, spec: string): boolean {
  if (!spec.startsWith('.')) return false
  const target = resolveInTree(files, file, spec)
  if (target !== null && target !== spec) return target === SYNC_TRANSPORT_FILE
  return importPath(file, spec).replace(/\.(ts|tsx|js)$/, '') === SYNC_TRANSPORT_FILE.replace(/\.ts$/, '')
}

/** Every engine and runtime rule (4 and 5) broken in the given source files. Empty means clean. */
export function scanSync(files: Files): string[] {
  const problems: string[] = []
  for (const [file, raw] of Object.entries(files)) {
    if (/\.test\.(ts|tsx)$/.test(file)) continue
    const text = stripComments(raw)
    const inSync = file.startsWith('lib/sync/')
    const specs = specsOf(text)
    if (!inSync && file !== SYNC_RUNTIME && specs.some((spec) => importsSync(files, file, spec))) {
      problems.push(`${file} imports lib/sync; only ${SYNC_RUNTIME} may (rule 5: one runtime)`)
    }
    if (file !== SYNC_RUNTIME && file !== SYNC_TRANSPORT_FILE) {
      if (specs.some((spec) => importsTransport(files, file, spec))) {
        problems.push(`${file} imports the CloudKit transport; only ${SYNC_RUNTIME} builds the engine with it (rule 5)`)
      } else if (/\bcreateCloudKitTransport\b|\bCloudKitTransport\b|\bcreateCloudKitSharing\b|\bCloudKitSharing\b/.test(text)) {
        problems.push(`${file} names the CloudKit transport; only ${SYNC_RUNTIME} builds the engine with it (rule 5)`)
      }
    }
    if (inSync && ANY_FETCH.test(text)) problems.push(`${file} calls fetch or imports expo/fetch; the sync engine reaches iCloud only through its transport`)
  }
  if (!(SYNC_RUNTIME in files)) problems.push(`${SYNC_RUNTIME} is missing`)
  else if (!/\bcreateCloudKitTransport\(/.test(stripComments(files[SYNC_RUNTIME])) || !/\bcreateSyncRuntime\(/.test(stripComments(files[SYNC_RUNTIME]))) {
    problems.push(`${SYNC_RUNTIME} must build the runtime (createSyncRuntime) with the CloudKit transport (createCloudKitTransport)`)
  }
  const scheduler = files[SYNC_SCHEDULER]
  if (scheduler === undefined) problems.push(`${SYNC_SCHEDULER} is missing`)
  else if (!/async function runOnce\(\)[^{]*\{\s*if \(!\(await isSyncEnabled\(deps\.db\)\)\) return null\b[\s\S]*?return deps\.run\(\)/.test(stripComments(scheduler))) {
    problems.push(`${SYNC_SCHEDULER} must read sync.enabled (isSyncEnabled) first in every run, before it calls the engine (G1)`)
  }
  return problems
}

describe('the household sync engine and its one runtime (rules 4 and 5)', () => {
  const tree = loadTree()

  it('finds the engine, runtime and binding files it is supposed to guard', () => {
    for (const f of ['lib/sync/engine.ts', 'lib/sync/apply.ts', SYNC_SCHEDULER, 'lib/sync/runtime.ts', 'lib/sync/testing/fake-cloudkit.ts', SYNC_RUNTIME]) {
      expect(Object.keys(tree)).toContain(f)
    }
  })

  it('passes on the clean tree: only the runtime binding imports lib/sync, the scheduler gates on sync.enabled, nothing in lib/sync calls fetch', () => {
    expect(scanSync(tree)).toEqual([])
  })

  describe('mutation tests', () => {
    const withFile = (path: string, text: string): Files => ({ ...tree, [path]: text })

    it.each([
      ['app/settings/sharing.tsx', "import { SyncEngine } from '../../lib/sync/engine'"],
      ['components/sync/other.ts', "export { createSyncScheduler } from '../../lib/sync/scheduler'"],
      ['hooks/useSync.ts', "const s = await import('../lib/sync/state')"],
      ['app/_layout.tsx', "const e = require('../lib/sync/engine')"],
      ['lib/db/backup2.ts', "import { turnOffSync } from '../sync/state'"],
      // A side-effect import, a re-export of everything, the folder's index, and a file that is not there yet.
      ['app/side.tsx', "import '../lib/sync/engine'"],
      ['hooks/all.ts', "export * from '../lib/sync/state'"],
      ['components/x/y.ts', "import * as sync from '../../lib/sync'"],
      ['lib/z.ts', "import { x } from './sync/not-written-yet'"],
      ['components/sync/syncStore.ts', "import type { SyncView } from '../../lib/sync/runtime'"],
      // The transport is built only by the binding: not by the runtime, the engine or another file.
      ['lib/sync/runtime.ts', "import { createCloudKitTransport } from './cloudkit-transport'"],
      ['lib/sync/engine.ts', "export { CloudKitTransport } from './cloudkit-transport.ts'"],
      ['lib/sync/x.ts', 'const t = createCloudKitTransport(scope)'],
      // Phase 4: the household share over the native module is built by the binding only, too.
      ['lib/sync/runtime.ts', 'const s = createCloudKitSharing()'],
      ['components/sync/HouseholdJoinHost.tsx', 'const s = new CloudKitSharing(native)'],
      ['lib/sync/engine.ts', "const r = await fetch('https://example.com')"],
      ['lib/sync/x.ts', 'const r = await globalThis.fetch(u)'],
      ['lib/sync/testing/y.ts', "import { fetch } from 'expo/fetch'"],
    ])('fails when %s breaks the rules', (path, text) => {
      expect(scanSync(withFile(path, `${tree[path] ?? ''}\n${text}\n`)).join('\n')).toContain(path)
    })

    it('fails when the binding stops building the runtime with the CloudKit transport, or is gone', () => {
      expect(scanSync(withFile(SYNC_RUNTIME, "export const nothing = 1")).join('\n')).toContain(SYNC_RUNTIME)
      const { [SYNC_RUNTIME]: _gone, ...rest } = tree
      expect(scanSync(rest).join('\n')).toContain('missing')
    })

    it('fails when the scheduler stops reading sync.enabled before every run', () => {
      const scheduler = tree[SYNC_SCHEDULER]
      const gate = 'if (!(await isSyncEnabled(deps.db))) return null'
      expect(scheduler).toContain(gate)
      expect(scanSync(withFile(SYNC_SCHEDULER, scheduler.replace(gate, ''))).join('\n')).toContain(SYNC_SCHEDULER)
      expect(scanSync(withFile(SYNC_SCHEDULER, scheduler.replace(gate, 'if (deps.isBlocked()) return null'))).join('\n')).toContain(SYNC_SCHEDULER)
      expect(scanSync(withFile(SYNC_SCHEDULER, scheduler.replace(gate, `const result = deps.run()\n    ${gate}`))).join('\n')).toContain(SYNC_SCHEDULER)
    })

    it('allows the binding its lib/sync imports, lib/sync its own imports, comments and test files', () => {
      expect(scanSync(withFile(SYNC_RUNTIME, `${tree[SYNC_RUNTIME]}\nimport { SyncEngine } from '../../lib/sync/engine'`))).toEqual([])
      expect(scanSync(withFile('lib/sync/z.ts', "import { applyBatch } from './apply'\nimport { SYNCED_TABLES } from '../db/migrations'"))).toEqual([])
      expect(scanSync(withFile('app/x.tsx', "// import { SyncEngine } from '../lib/sync/engine'\nconst s = 'form-sync'"))).toEqual([])
      expect(scanSync(withFile('lib/form-sync-x.ts', "import { x } from './form-sync'"))).toEqual([])
      expect(scanSync(withFile('app/y.test.ts', "import { SyncEngine } from '../lib/sync/engine'"))).toEqual([])
      expect(scanSync(withFile('lib/sync/x.test.ts', "import { createCloudKitTransport } from './cloudkit-transport'"))).toEqual([])
    })
  })

  it('does not widen the Kroger or weather rules', () => {
    expect(scanKroger({ ...tree, 'lib/sync/x.ts': "const o = 'https://api.kroger.com'" }).join('\n')).toContain('lib/sync/x.ts')
    expect(scanWeather({ ...tree, 'lib/sync/x.ts': "const o = 'https://api.open-meteo.com'" }).join('\n')).toContain('lib/sync/x.ts')
    expect(scanKroger({ ...tree, [SYNC_RUNTIME]: "const o = 'https://api.kroger.com'" }).join('\n')).toContain(SYNC_RUNTIME)
    expect(scanWeather({ ...tree, [SYNC_RUNTIME]: "const o = 'https://api.open-meteo.com'" }).join('\n')).toContain(SYNC_RUNTIME)
  })
})

/**
 * The household sync allowance (iCloud, opt-in; docs/specs/household-sync.md,
 * section 13). Household sync reaches the user's own iCloud through one native
 * module, and only when the build sets OPENSLATE_ICLOUD_SYNC=1 and a person turns
 * sync on. The allowance is narrow:
 *   1. One native module: only modules/openslate-household-sync/ios/*.swift may
 *      import CloudKit. Swift files under apps/mobile/modules/<name>/ios/ are
 *      scanned; the generated apps/mobile/ios/ is not.
 *   2. CloudKit only, private sharing only, no push: the module's Swift and the
 *      Swift its config plugin writes into AppDelegate.swift use no URLSession,
 *      NWConnection or NSURLConnection and no http(s) address; they never name
 *      publicCloudDatabase or .allowPublic, never open CKContainer.default()
 *      (only the configured container), never set publicPermission to
 *      anything but .none, and name no subscription (CKDatabaseSubscription,
 *      CKRecordZoneSubscription, CKQuerySubscription, ...) and no
 *      registerForRemoteNotifications.
 *   3. One loader: only modules/openslate-household-sync/index.ts names the
 *      native module OpenSlateHouseholdSync (app.plugin.js may name the Swift
 *      module in the code it writes, and never loads a native module), and only
 *      lib/sync/cloudkit-transport.ts imports that wrapper, with a static named
 *      import: no namespace import, require, dynamic import or re-export.
 *   4. No network in the engine: nothing under lib/sync calls fetch (the block
 *      above).
 *   5. One runtime: only components/sync/syncRuntime.ts imports lib/sync and
 *      builds the engine with the CloudKit transport, and the scheduler reads kv
 *      sync.enabled before every run (the block above).
 *   6. Exact entitlements, after every plugin: the config is run through every
 *      plugin in introspection mode (`expo config --type introspect`), with and
 *      without the flag, and the final entitlements and Info.plist are checked,
 *      because the automatically applied expo-document-picker plugin rewrites
 *      the iCloud keys (section 6).
 *   7. No second sync path: third-party sync SDKs are in REMOVED_PACKAGES above.
 */
const SYNC_MODULE_DIR = 'modules/openslate-household-sync'
const SYNC_LOADER = `${SYNC_MODULE_DIR}/index.ts`
const SYNC_PLUGIN = `${SYNC_MODULE_DIR}/app.plugin.js`
const SYNC_TRANSPORT = 'lib/sync/cloudkit-transport.ts'
const SYNC_NATIVE_NAME = /\bOpenSlateHouseholdSync\b/

/** Swift sources of the local Expo modules, modules/<name>/ios/**, by path relative to the app root. */
function loadModuleSwift(): Files {
  const out: Files = {}
  const modulesDir = join(ROOT, 'modules')
  // The type declarations in use know only the recursive form; keep the top level.
  const mods = readdirSync(modulesDir, { recursive: true }).map(String).filter((n) => !/[\\/]/.test(n))
  for (const mod of mods) {
    const iosDir = join(modulesDir, mod, 'ios')
    if (!existsSync(iosDir)) continue
    for (const name of readdirSync(iosDir, { recursive: true })) {
      const rel = String(name).split('\\').join('/')
      if (rel.endsWith('.swift')) out[`modules/${mod}/ios/${rel}`] = readFileSync(join(iosDir, rel), 'utf8')
    }
  }
  return out
}

/** Rule 2 for one piece of Swift (the module's own, or what the plugin writes into AppDelegate.swift). */
function syncSwiftProblems(file: string, raw: string): string[] {
  const text = stripComments(raw)
  const out: string[] = []
  if (/\bURLSession\b|\bNWConnection\b|\bNSURLConnection\b|^\s*import\s+Network\b/m.test(text)) out.push(`${file} opens a network connection of its own; household sync uses CloudKit only`)
  if (/\bhttps?:\/\//i.test(text)) out.push(`${file} has an http(s) address; household sync talks to CloudKit only`)
  if (/\bpublicCloudDatabase\b/.test(text)) out.push(`${file} names publicCloudDatabase; household sync uses the private and shared databases only`)
  if (/\ballowPublic\b/.test(text)) out.push(`${file} offers .allowPublic; a household share is never public`)
  if (/\bCKContainer\s*\.\s*default\s*\(/.test(text)) out.push(`${file} opens CKContainer.default(); household sync uses only the container the build names (OpenSlateICloudContainer)`)
  for (const m of text.matchAll(/\bpublicPermission\s*=(?!=)\s*([^\n;]+)/g)) {
    if (!/^(?:CKShare\.ParticipantPermission)?\.none\b/.test(m[1].trim())) out.push(`${file} sets publicPermission to ${m[1].trim()}; only .none is allowed`)
  }
  if (/\bCK\w*Subscription\w*\b|\bmodifySubscriptions\b|\bregisterForRemoteNotifications\b/.test(text)) out.push(`${file} subscribes to changes or registers for push; household sync has no push (section 19)`)
  return out
}

/** Every native household sync rule (1 and 2) broken in the given Swift files and plugin source. Empty means clean. */
export function scanSyncNative(swift: Files, plugin: string | undefined): string[] {
  const problems: string[] = []
  for (const [file, raw] of Object.entries(swift)) {
    const inSync = file.startsWith(`${SYNC_MODULE_DIR}/ios/`)
    if (!inSync && /^\s*(?:@\w+\s+)*import\s+(?:(?:class|struct|enum|protocol|func|var|let|typealias)\s+)?CloudKit\b/m.test(stripComments(raw))) {
      problems.push(`${file} imports CloudKit; only ${SYNC_MODULE_DIR}/ios may`)
    }
    if (inSync) problems.push(...syncSwiftProblems(file, raw))
  }
  if (plugin === undefined) problems.push(`${SYNC_PLUGIN} is missing`)
  else problems.push(...syncSwiftProblems(SYNC_PLUGIN, plugin))
  return problems
}

/** Whether a relative import from `file` lands on the module's wrapper (the file, or the folder that holds it). */
function importsSyncLoader(files: Files, file: string, spec: string): boolean {
  if (!spec.startsWith('.')) return false
  const target = resolveInTree(files, file, spec)
  if (target !== null && target !== spec) return target === SYNC_LOADER
  const parts: string[] = []
  for (const part of [...file.split('/').slice(0, -1), ...spec.split('/')]) {
    if (part === '.' || part === '') continue
    if (part === '..') parts.pop()
    else parts.push(part)
  }
  const path = parts.join('/').replace(/\.(ts|tsx|js)$/, '')
  return path === SYNC_MODULE_DIR || path === `${SYNC_MODULE_DIR}/index`
}

/** Every loader rule (3) broken in the given source files. Empty means clean. */
export function scanSyncLoader(files: Files): string[] {
  const problems: string[] = []
  for (const [file, raw] of Object.entries(files)) {
    if (/\.test\.(ts|tsx)$/.test(file)) continue
    const text = stripComments(raw)
    if (SYNC_NATIVE_NAME.test(text) && file !== SYNC_LOADER && file !== SYNC_PLUGIN) {
      problems.push(`${file} names the native module OpenSlateHouseholdSync; only ${SYNC_LOADER} may load it`)
    }
    if (file === SYNC_PLUGIN && /\brequire(?:Optional)?NativeModule\b|\bNativeModules\b/.test(text)) problems.push(`${file} loads a native module; the config plugin only edits the generated project`)
    const loaderSpecs = specsOf(text).filter((spec) => importsSyncLoader(files, file, spec))
    if (loaderSpecs.length === 0) continue
    if (file !== SYNC_TRANSPORT) {
      problems.push(`${file} imports ${SYNC_LOADER}; only ${SYNC_TRANSPORT} may`)
      continue
    }
    for (const m of text.matchAll(/\bexport\b[^;'"`]*?\bfrom\s*['"`]([^'"`]+)['"`]/g)) {
      if (importsSyncLoader(files, file, m[1])) problems.push(`${file} re-exports ${SYNC_LOADER}`)
    }
    for (const m of [
      ...text.matchAll(/import\s*\*\s*as\s+\w+\s+from\s*['"`]([^'"`]+)['"`]/g),
      ...text.matchAll(/\b(?:require|import)\s*\(\s*['"`]([^'"`]+)['"`]/g),
    ]) {
      if (importsSyncLoader(files, file, m[1])) problems.push(`${file} imports ${SYNC_LOADER} as a namespace, with require or dynamically; import named bindings`)
    }
  }
  if (!(SYNC_LOADER in files)) problems.push(`${SYNC_LOADER} is missing`)
  else if (!/requireOptionalNativeModule<\w+>\('OpenSlateHouseholdSync'\)/.test(files[SYNC_LOADER])) problems.push(`${SYNC_LOADER} must load the module with requireOptionalNativeModule, so a build without it gets null`)
  return problems
}

describe('the household sync allowance (iCloud, opt-in)', () => {
  const tree = loadTree()
  const swift = loadModuleSwift()
  const plugin = tree[SYNC_PLUGIN]

  it('finds the module, its Swift, its plugin and the transport', () => {
    for (const f of [SYNC_LOADER, SYNC_PLUGIN, SYNC_TRANSPORT]) expect(Object.keys(tree)).toContain(f)
    expect(Object.keys(swift)).toContain(`${SYNC_MODULE_DIR}/ios/HouseholdSyncCloud.swift`)
    expect(Object.keys(swift)).toContain('modules/openslate-text-recognition/ios/OpenSlateTextRecognitionModule.swift')
    expect(Object.keys(swift).some((f) => !f.startsWith('modules/'))).toBe(false)
  })

  it('passes on the clean tree: CloudKit only in the one module, one loader, one importer', () => {
    expect(scanSyncNative(swift, plugin)).toEqual([])
    expect(scanSyncLoader(tree)).toEqual([])
  })

  it('keeps rules 4 and 5: only the runtime binding imports lib/sync, nothing in lib/sync calls fetch', () => {
    expect(scanSync(tree)).toEqual([])
  })

  it('the transport imports the wrapper with named bindings, and the plugin names the Swift module only in Swift it writes', () => {
    expect(tree[SYNC_TRANSPORT]).toMatch(/^import \{[^}]*\bgetHouseholdSync\b[^}]*\} from '\.\.\/\.\.\/modules\/openslate-household-sync'$/m)
    const named = stripComments(plugin).split('\n').filter((l) => SYNC_NATIVE_NAME.test(l))
    expect(named).toEqual(["  const imports = ['CloudKit', 'OpenSlateHouseholdSync'].filter((m) => !new RegExp(`^import\\\\s+${m}\\\\s*$`, 'm').test(out))"])
  })

  describe('mutation tests: native rules 1 and 2', () => {
    const SYNC_SWIFT = `${SYNC_MODULE_DIR}/ios/HouseholdSyncCloud.swift`
    const withSwift = (path: string, text: string): Files => ({ ...swift, [path]: `${swift[path] ?? ''}\n${text}\n` })

    it.each([
      ['modules/openslate-text-recognition/ios/OpenSlateTextRecognitionModule.swift', 'import CloudKit'],
      ['modules/new-module/ios/Thing.swift', '@preconcurrency import CloudKit'],
      ['modules/new-module/ios/Deep/Other.swift', 'import class CloudKit.CKContainer'],
    ])('fails when %s imports CloudKit (rule 1)', (path, line) => {
      expect(scanSyncNative(withSwift(path, line), plugin).join('\n')).toContain(path)
    })

    it.each([
      ['the public database', 'let db = container.publicCloudDatabase'],
      ['a public share option', 'controller.availablePermissions = [.allowPublic, .allowReadWrite]'],
      ['a read-write public permission', 'share.publicPermission = .readWrite'],
      ['a read-only public permission', 'share.publicPermission = CKShare.ParticipantPermission.readOnly'],
      ['a database subscription', 'let s = CKDatabaseSubscription(subscriptionID: "household")'],
      ['a zone subscription', 'let s = CKRecordZoneSubscription(zoneID: zoneID)'],
      ['a query subscription', 'let s = CKQuerySubscription(recordType: "Row", predicate: p)'],
      ['a subscription save', 'try await db.modifySubscriptions(saving: [s], deleting: [])'],
      ['push registration', 'UIApplication.shared.registerForRemoteNotifications()'],
      ['URLSession', 'let task = URLSession.shared.dataTask(with: url)'],
      ['NWConnection', 'let c = NWConnection(host: "h", port: 443, using: .tls)'],
      ['an address', 'let u = URL(string: "https://example.com/upload")'],
      ['the default container', 'let c = CKContainer.default()'],
    ])('fails when the module Swift adds %s (rule 2)', (_name, line) => {
      expect(scanSyncNative(withSwift(SYNC_SWIFT, line), plugin).join('\n')).toContain(SYNC_SWIFT)
    })

    it('fails when the AppDelegate code the plugin writes registers for push or accepts a public share', () => {
      const hook = 'HouseholdSyncInvitations.hold(cloudKitShareMetadata)'
      expect(plugin).toContain(hook)
      expect(scanSyncNative(swift, plugin.replace(hook, `${hook}\n    application.registerForRemoteNotifications()`)).join('\n')).toContain(SYNC_PLUGIN)
      expect(scanSyncNative(swift, plugin.replace(hook, `${hook}\n    let u = "http://example.com"`)).join('\n')).toContain(SYNC_PLUGIN)
    })

    it('allows a publicPermission reset to .none, comments that name the rules, and the public words of docs', () => {
      expect(scanSyncNative(withSwift(SYNC_SWIFT, 'share.publicPermission = .none'), plugin)).toEqual([])
      expect(scanSyncNative(withSwift(SYNC_SWIFT, 'if share.publicPermission == .readWrite { reset() }'), plugin)).toEqual([])
      expect(scanSyncNative(withSwift(SYNC_SWIFT, '// never publicCloudDatabase, never CKDatabaseSubscription, never https://x'), plugin)).toEqual([])
    })

    it('fails when the plugin is missing', () => {
      expect(scanSyncNative(swift, undefined).join('\n')).toContain('missing')
    })
  })

  describe('mutation tests: loader rule 3', () => {
    const withFile = (path: string, text: string): Files => ({ ...tree, [path]: `${tree[path] ?? ''}\n${text}\n` })

    it.each([
      ['app/settings/sharing.tsx', "import { getHouseholdSync } from '../../modules/openslate-household-sync'"],
      ['components/sync/syncRuntime.ts', "import { getHouseholdSync } from '../../modules/openslate-household-sync/index'"],
      ['lib/sync/engine.ts', "import { getHouseholdSync } from '../../modules/openslate-household-sync'"],
      ['hooks/useInvite.ts', "const m = await import('../modules/openslate-household-sync')"],
      ['lib/x.ts', "const m = require('../modules/openslate-household-sync')"],
      ['lib/y.ts', "export * from '../modules/openslate-household-sync'"],
      ['lib/z.ts', "export { getHouseholdSync } from '../modules/openslate-household-sync/index.ts'"],
      ['app/_layout.tsx', "const m = requireOptionalNativeModule('OpenSlateHouseholdSync')"],
      ['components/Invite.tsx', 'const m = NativeModules.OpenSlateHouseholdSync'],
      ['lib/backup/x.ts', "const m = requireNativeModule(`OpenSlateHouseholdSync`)"],
      [`${SYNC_MODULE_DIR}/extra.ts`, "export const m = requireOptionalNativeModule('OpenSlateHouseholdSync')"],
      [SYNC_TRANSPORT, "export { getHouseholdSync } from '../../modules/openslate-household-sync'"],
      [SYNC_TRANSPORT, "export * from '../../modules/openslate-household-sync'"],
      [SYNC_TRANSPORT, "import * as native from '../../modules/openslate-household-sync'"],
      [SYNC_TRANSPORT, "const native = require('../../modules/openslate-household-sync')"],
      [SYNC_TRANSPORT, "const native = await import('../../modules/openslate-household-sync')"],
      [SYNC_TRANSPORT, "const n = requireOptionalNativeModule('OpenSlateHouseholdSync')"],
      [SYNC_PLUGIN, "const m = require('expo').requireNativeModule('Anything')"],
    ])('fails when %s breaks the rules', (path, text) => {
      expect(scanSyncLoader(withFile(path, text)).join('\n')).toContain(path)
    })

    it('fails when the loader stops loading the module optionally, or is gone', () => {
      expect(scanSyncLoader({ ...tree, [SYNC_LOADER]: tree[SYNC_LOADER].replace('requireOptionalNativeModule<', 'requireNativeModule<') }).join('\n')).toContain(SYNC_LOADER)
      const { [SYNC_LOADER]: _gone, ...rest } = tree
      expect(scanSyncLoader(rest).join('\n')).toContain('missing')
    })

    it('allows comments, test files and look-alike names', () => {
      expect(scanSyncLoader(withFile('app/x.tsx', '// the OpenSlateHouseholdSync module is loaded in one place'))).toEqual([])
      expect(scanSyncLoader(withFile('lib/sync/x.test.ts', "import { getHouseholdSync } from '../../modules/openslate-household-sync'"))).toEqual([])
      expect(scanSyncLoader(withFile('lib/a.ts', "const n = 'OpenSlateHouseholdSyncing'"))).toEqual([])
    })

    it('keeps the phase 1 rule for the module: the wrapper may not import the engine', () => {
      expect(scanSync(withFile(SYNC_LOADER, "import { ZONE_NAME } from '../../lib/sync/types'")).join('\n')).toContain(SYNC_LOADER)
    })
  })

  it('does not widen the Kroger, weather or engine rules', () => {
    expect(scanKroger({ ...tree, [SYNC_TRANSPORT]: "const o = 'https://api.kroger.com'" }).join('\n')).toContain(SYNC_TRANSPORT)
    expect(scanWeather({ ...tree, [SYNC_LOADER]: "const o = 'https://api.open-meteo.com'" }).join('\n')).toContain(SYNC_LOADER)
    expect(scanSync({ ...tree, [SYNC_TRANSPORT]: `${tree[SYNC_TRANSPORT]}\nconst r = await fetch('https://example.com')` }).join('\n')).toContain(SYNC_TRANSPORT)
    expect(scan({ ...tree, [SYNC_TRANSPORT]: "import { initializeApp } from 'firebase/app'" }).join('\n')).toContain(SYNC_TRANSPORT)
  })
})

/**
 * The Home Screen widgets (docs/specs/widgets.md, sections 1 and 8). The extension reads one file of the app and has no
 * other source: its Swift files import only Foundation, SwiftUI and WidgetKit, and neither they nor the part of the module
 * inside the app open a connection, name an address, use iCloud, the calendars or a database, or write a log.
 *
 * The same holds for the Share extension (docs/specs/share-extension.md), which writes what was shared into a folder for
 * the app. It also must not try to open the app, for which iOS has no supported way.
 */
const WIDGETS_DIR = 'modules/openslate-widgets'
const SHARE_DIR = 'modules/openslate-share'
const EXTENSION_IMPORTS: Record<string, string[]> = {
  [`${WIDGETS_DIR}/target`]: ['Foundation', 'SwiftUI', 'WidgetKit'],
  [`${WIDGETS_DIR}/ios`]: ['ExpoModulesCore', 'Foundation', 'WidgetKit'],
  [`${SHARE_DIR}/target`]: ['CoreGraphics', 'Foundation', 'ImageIO', 'UIKit', 'UniformTypeIdentifiers'],
  [`${SHARE_DIR}/ios`]: ['ExpoModulesCore', 'Foundation'],
}
const EXTENSION_RULES: [RegExp, string][] = [
  [/\bURL(?:Session|Request|Connection|Protocol|Download)\w*|\bNSURL(?:Session|Connection|Request)\w*|\bNW[A-Z]\w+|\bCFSocket\w*|\bCFStream\w*|\bInputStream\b|\bWebSocket\w*|\bWKWebView\b|\bAsyncImage\b|\bgethostbyname\b|\bgetaddrinfo\b/, 'opens a network connection'],
  [/\b(?:https?|wss?):\/\//i, 'has an address'],
  [/\bCK[A-Z]\w+|\bNSUbiquitous\w*|\bforUbiquityContainerIdentifier\b/, 'uses iCloud'],
  [/\bEK[A-Z]\w+/, 'reads the calendars of the device'],
  [/\bsqlite\w*|\bNSPersistent\w*|\bModelContainer\b|\bUserDefaults\b/i, 'opens a database'],
  [/\b(?:print|NSLog|os_log|debugPrint|dump|fatalError|precondition|preconditionFailure|assert|assertionFailure)\s*\(|\bLogger\b|\bOSLog\b/, 'writes a log or ends the process with a text'],
]
const OPENS_THE_APP: [RegExp, string] = [
  /\bUIApplication\b|\bopenURL\b|\.open\s*\(|\bNSSelectorFromString\b|\bSelector\s*\(|\bNSClassFromString\b|\bperform\s*\(|\.next\b|\bvalue\(forKey/,
  'tries to open an app',
]

/** Swift sources of both modules: `target` is the extension, `ios` the part inside the app. */
function loadExtensionSwift(): Files {
  const out: Files = {}
  for (const dir of Object.keys(EXTENSION_IMPORTS)) {
    for (const name of readdirSync(join(ROOT, dir), { recursive: true }).map(String)) {
      if (name.endsWith('.swift')) out[`${dir}/${name}`] = readFileSync(join(ROOT, dir, name), 'utf8')
    }
  }
  return out
}

/** Every rule broken in the Swift files of the two extensions. Empty means clean. */
export function scanExtensionSwift(swift: Files): string[] {
  const problems: string[] = []
  for (const [file, raw] of Object.entries(swift)) {
    const text = stripComments(raw)
    const allowed = EXTENSION_IMPORTS[file.split('/').slice(0, 3).join('/')] ?? []
    for (const m of text.matchAll(/^\s*(?:@\w+(?:\([^)]*\))?\s+)*(?:(?:public|internal|private|fileprivate|package)\s+)?import\s+(?:(?:class|struct|enum|protocol|func|var|let|typealias)\s+)?(\w+)/gm)) {
      if (!allowed.includes(m[1])) problems.push(`${file} imports ${m[1]}; only ${allowed.join(', ')} are allowed`)
    }
    const rules = file.startsWith(`${SHARE_DIR}/`) ? [...EXTENSION_RULES, OPENS_THE_APP] : EXTENSION_RULES
    for (const [rule, what] of rules) if (rule.test(text)) problems.push(`${file} ${what}`)
  }
  return problems
}

describe('the widgets have one source, the file of the app, and the Share extension has one target, its folder', () => {
  const swift = loadExtensionSwift()
  const reader = `${WIDGETS_DIR}/target/WidgetReader.swift`
  const sheet = `${SHARE_DIR}/target/ShareViewController.swift`

  it('finds the Swift files of the extension and of the module', () => {
    expect(Object.keys(swift)).toEqual(expect.arrayContaining([reader, `${WIDGETS_DIR}/target/CalendarWidgets.swift`, `${WIDGETS_DIR}/ios/WidgetFile.swift`]))
    expect(Object.keys(swift)).toEqual(expect.arrayContaining([sheet, `${SHARE_DIR}/target/ShareInput.swift`, `${SHARE_DIR}/ios/SharedItems.swift`]))
  })

  it('passes on the clean tree', () => {
    expect(scanExtensionSwift(swift)).toEqual([])
  })

  it.each([
    ['import Network', 'imports Network'],
    ['import CloudKit', 'imports CloudKit'],
    ['@preconcurrency import EventKit', 'imports EventKit'],
    ['import SQLite3', 'imports SQLite3'],
    ['import struct CoreData.Thing', 'imports CoreData'],
    ['import ExpoModulesCore', 'imports ExpoModulesCore'],
    ['let s = URLSession.shared', 'network'],
    ['let r = URLRequest(url: u)', 'network'],
    ['AsyncImage(url: u)', 'network'],
    ['let u = "https://example.com"', 'address'],
    ['let c = CKContainer.default()', 'iCloud'],
    ['let e = EKEventStore()', 'calendars'],
    ['let d = UserDefaults(suiteName: group)', 'database'],
    ['print(snapshot)', 'log'],
    ['Logger().info("x")', 'log'],
    ['fatalError(title)', 'log'],
  ])('flags %s in both extensions', (line, problem) => {
    for (const file of [reader, sheet]) {
      const found = scanExtensionSwift({ ...swift, [file]: `${swift[file]}\n${line}\n` })
      expect(found.join('\n')).toContain(file)
      expect(found.join('\n')).toContain(problem)
    }
  })

  it.each([
    'extensionContext?.open(url, completionHandler: nil)',
    'UIApplication.shared.canOpenURL(url)',
    'responder.perform(#selector(openURL(_:)), with: url)',
    'responder = responder?.next',
    'let s = NSSelectorFromString("x")',
    'let app = x.value(forKey: "sharedApplication")',
  ])('flags %s, a way to open the app that iOS does not support, in the Share extension', (line) => {
    expect(scanExtensionSwift({ [sheet]: `${swift[sheet]}\n${line}\n` })).toEqual([`${sheet} tries to open an app`])
  })

  it('flags a new file and the part inside the app, and allows comments', () => {
    expect(scanExtensionSwift({ [`${WIDGETS_DIR}/target/New.swift`]: 'import CloudKit' })).toHaveLength(1)
    expect(scanExtensionSwift({ [`${WIDGETS_DIR}/ios/New.swift`]: 'NSLog("x")' })).toHaveLength(1)
    expect(scanExtensionSwift({ [reader]: `// no URLSession, no https://example.com\n${swift[reader]}` })).toEqual([])
  })
})

/**
 * Rule 6: the entitlements and Info.plist of the final config, after every
 * plugin (expo-document-picker included, which prebuild applies on its own and
 * which deletes the iCloud environment key), from `expo config --type
 * introspect` with and without OPENSLATE_ICLOUD_SYNC.
 */
interface IntrospectedIos {
  entitlements: Record<string, unknown>
  infoPlist: Record<string, unknown>
  usesIcloudStorage?: unknown
  /** The plugins that ran, by name (from the config's plugin history). */
  plugins: string[]
}

const nodeRequire = createRequire(import.meta.url)
const BASE_ENV = { EXPO_NO_DOTENV: '1', EXPO_NO_TELEMETRY: '1', CI: '1', EXPO_PUBLIC_EAS_PROJECT_ID: '00000000-0000-4000-8000-000000000000' }

/**
 * A project folder with the app's config, package.json, modules and assets
 * linked in, and no ios/ folder: introspection reads an existing ios/ (and may
 * write into it), so a local ios/ left by the install script must not change
 * what this test sees. It sits under the repository's node_modules/.cache, so
 * the config's plugins resolve exactly as from apps/mobile.
 */
function hermeticProject(): string {
  const cache = join(ROOT, '..', '..', 'node_modules', '.cache')
  mkdirSync(cache, { recursive: true })
  const dir = mkdtempSync(join(cache, 'openslate-introspect-'))
  for (const name of ['app.config.ts', 'package.json', 'tsconfig.json', 'modules', 'assets', 'scripts']) symlinkSync(join(ROOT, name), join(dir, name))
  return dir
}

function introspect(cwd: string, flags: { OPENSLATE_ICLOUD_SYNC?: string; OPENSLATE_ICLOUD_CONTAINER?: string; OPENSLATE_WIDGETS?: string; OPENSLATE_SHARE?: string }): IntrospectedIos {
  const env: Record<string, string | undefined> = { ...process.env, ...BASE_ENV }
  delete env.OPENSLATE_ICLOUD_SYNC
  delete env.OPENSLATE_ICLOUD_CONTAINER
  delete env.OPENSLATE_WIDGETS
  delete env.OPENSLATE_SHARE
  const out = execFileSync(process.execPath, [nodeRequire.resolve('expo/bin/cli'), 'config', '--type', 'introspect', '--json'], {
    cwd,
    env: { ...env, ...flags } as NodeJS.ProcessEnv,
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
    stdio: ['ignore', 'pipe', 'pipe'],
  })
  const config = JSON.parse(out) as { ios: IntrospectedIos; _internal?: { pluginHistory?: Record<string, unknown> } }
  return { ...config.ios, plugins: Object.keys(config._internal?.pluginHistory ?? {}) }
}

const ICLOUD_KEY = /^com\.apple\.developer\.(icloud|ubiquity)/
const without = (obj: Record<string, unknown>, keys: string[]) => Object.fromEntries(Object.entries(obj).filter(([k]) => !keys.includes(k)))

describe('rule 6: the final entitlements and Info.plist, after every plugin', () => {
  let project: string
  let off: IntrospectedIos
  let on: IntrospectedIos
  let fork: IntrospectedIos

  beforeAll(() => {
    project = hermeticProject()
    off = introspect(project, {})
    on = introspect(project, { OPENSLATE_ICLOUD_SYNC: '1' })
    fork = introspect(project, { OPENSLATE_ICLOUD_SYNC: '1', OPENSLATE_ICLOUD_CONTAINER: 'iCloud.com.example.fork' })
  }, 120_000)

  // rm removes the links themselves, never what they point to.
  afterAll(() => rmSync(project, { recursive: true, force: true }))

  it('runs hermetically: no ios/ folder in the project it introspects, and expo-document-picker in the plugin chain', () => {
    expect(existsSync(join(project, 'ios'))).toBe(false)
    // The picker strips the iCloud environment key; the household plugin's keys below survive it.
    expect(on.plugins).toContain('expo-document-picker')
  })

  it('without the flag: no iCloud key, no CKSharingSupported, no container for the module', () => {
    expect(Object.keys(off.entitlements).filter((k) => ICLOUD_KEY.test(k))).toEqual([])
    expect(off.infoPlist.CKSharingSupported).toBeUndefined()
    expect(off.infoPlist.OpenSlateICloudContainer).toBeUndefined()
  })

  it('OPENSLATE_ICLOUD_SYNC=0 is the same as no flag', () => {
    const zero = introspect(project, { OPENSLATE_ICLOUD_SYNC: '0' })
    expect(zero.entitlements).toEqual(off.entitlements)
    expect(zero.infoPlist).toEqual(off.infoPlist)
  }, 60_000)

  it('with the flag: exactly the container, CloudKit and the Production environment, and nothing else changes', () => {
    expect(on.entitlements['com.apple.developer.icloud-container-identifiers']).toEqual(['iCloud.com.openslate.app'])
    expect(on.entitlements['com.apple.developer.icloud-services']).toEqual(['CloudKit'])
    expect(on.entitlements['com.apple.developer.icloud-container-environment']).toBe('Production')
    expect(Object.keys(on.entitlements).filter((k) => ICLOUD_KEY.test(k)).sort()).toEqual([
      'com.apple.developer.icloud-container-environment',
      'com.apple.developer.icloud-container-identifiers',
      'com.apple.developer.icloud-services',
    ])
    // No CloudDocuments, no ubiquity container or key-value store, aps-environment untouched.
    expect(without(on.entitlements, ['com.apple.developer.icloud-container-environment', 'com.apple.developer.icloud-container-identifiers', 'com.apple.developer.icloud-services'])).toEqual(off.entitlements)
  })

  it('with the flag: CKSharingSupported and the container key in Info.plist, and no new background mode or other change', () => {
    expect(on.infoPlist.CKSharingSupported).toBe(true)
    expect(on.infoPlist.OpenSlateICloudContainer).toBe('iCloud.com.openslate.app')
    // Phase 5 (#281): only the flagged build's photo text names Household sharing; the unflagged one keeps its words.
    expect(on.infoPlist.NSPhotoLibraryUsageDescription).toContain("Household sharing is on: then album photos and recipe photos are also stored in the household's iCloud")
    expect(off.infoPlist.NSPhotoLibraryUsageDescription).toContain('They stay on this device and are never uploaded, unless a parent chooses to send one to an AI provider.')
    expect(off.infoPlist.NSPhotoLibraryUsageDescription).not.toMatch(/iCloud|sharing/i)
    expect(without(on.infoPlist, ['CKSharingSupported', 'OpenSlateICloudContainer', 'NSPhotoLibraryUsageDescription'])).toEqual(
      without(off.infoPlist, ['NSPhotoLibraryUsageDescription'])
    )
    expect(on.infoPlist.UIBackgroundModes).toEqual(off.infoPlist.UIBackgroundModes)
  })

  it("a fork's OPENSLATE_ICLOUD_CONTAINER replaces the container everywhere", () => {
    expect(fork.entitlements['com.apple.developer.icloud-container-identifiers']).toEqual(['iCloud.com.example.fork'])
    expect(fork.infoPlist.OpenSlateICloudContainer).toBe('iCloud.com.example.fork')
    expect(fork.entitlements['com.apple.developer.icloud-container-environment']).toBe('Production')
  })

  it('OPENSLATE_WIDGETS=1 adds the App Group and its key to the app and nothing else, with and without household sync', () => {
    const group = 'com.apple.security.application-groups'
    for (const [plainIos, flags] of [[off, {}], [on, { OPENSLATE_ICLOUD_SYNC: '1' }]] as const) {
      expect(plainIos.entitlements).not.toHaveProperty([group])
      expect(plainIos.infoPlist).not.toHaveProperty('OpenSlateAppGroup')
      const widgets = introspect(project, { ...flags, OPENSLATE_WIDGETS: '1' })
      expect(widgets.entitlements).toEqual({ ...plainIos.entitlements, [group]: ['group.com.openslate.app'] })
      expect(widgets.infoPlist).toEqual({ ...plainIos.infoPlist, OpenSlateAppGroup: 'group.com.openslate.app' })
    }
  }, 60_000)

  it('OPENSLATE_SHARE=1 adds the App Group and a key of its own to the app and nothing else, alone and with the widgets', () => {
    const group = { 'com.apple.security.application-groups': ['group.com.openslate.app'] }
    expect(off.infoPlist).not.toHaveProperty('OpenSlateShareGroup')
    const share = introspect(project, { OPENSLATE_SHARE: '1' })
    expect(share.entitlements).toEqual({ ...off.entitlements, ...group })
    expect(share.infoPlist).toEqual({ ...off.infoPlist, OpenSlateShareGroup: 'group.com.openslate.app' })
    const both = introspect(project, { OPENSLATE_SHARE: '1', OPENSLATE_WIDGETS: '1' })
    expect(both.entitlements).toEqual(share.entitlements)
    expect(both.infoPlist).toEqual({ ...share.infoPlist, OpenSlateAppGroup: 'group.com.openslate.app' })
  }, 60_000)

  it('either way: ios.usesIcloudStorage is unset and Info.plist has the scene manifest iOS 27 requires (#470)', () => {
    for (const ios of [off, on, fork]) {
      expect(ios.usesIcloudStorage).toBeUndefined()
      expect(ios.infoPlist.UIApplicationSceneManifest).toEqual({
        UIApplicationSupportsMultipleScenes: false,
        UISceneConfigurations: {
          UIWindowSceneSessionRoleApplication: [
            { UISceneConfigurationName: 'Default Configuration', UISceneDelegateClassName: '$(PRODUCT_MODULE_NAME).SceneDelegate' },
          ],
        },
      })
    }
  })

  it('app.config.ts sets no static entitlements and no usesIcloudStorage (the plugin writes them after expo-document-picker)', () => {
    const config = stripComments(readFileSync(join(ROOT, 'app.config.ts'), 'utf8'))
    expect(config).not.toMatch(/\bentitlements\s*:/)
    expect(config).not.toMatch(/usesIcloudStorage/)
    expect(config).toContain("['./modules/openslate-household-sync/app.plugin.js', householdSync()]")
  })

  it('refuses a flag value other than 0 or 1, so a typo never builds without sync silently', () => {
    expect(() => introspect(project, { OPENSLATE_ICLOUD_SYNC: 'yes' })).toThrow()
  }, 60_000)
})
