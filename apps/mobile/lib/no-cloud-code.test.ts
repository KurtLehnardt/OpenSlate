/**
 * The app is local first: it has no cloud backend, sign-in, remote push or
 * analytics. This guards against that code coming back by accident.
 *
 * It scans every source file under apps/mobile (everything except
 * node_modules, ios, android and dist, whatever the folder is called), looking
 * for imports of the removed packages and relative imports of the removed
 * module files. It also checks package.json and app.config.ts. The scanner is
 * a pure function over a map of path to text, so the mutation tests below can
 * feed it a new file in a new folder and prove that it fails.
 */
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { CART_HOST_ALLOW_LIST } from './grocery/kroger/links'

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
    expect(REMOVED_PACKAGES.filter((p) => declared.includes(p))).toEqual([])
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

function stripComments(text: string): string {
  return text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '')
}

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
    })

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
    if (file !== BROKER_FILE && BROKER_NAMES.test(text)) problems.push(`${file} names the token server or its variables; only ${BROKER_FILE} may`)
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
 * The household sync engine (docs/specs/household-sync.md, phase 1: dormant).
 *
 * lib/sync is pure TypeScript over a database driver and an injected
 * transport. In phase 1 nothing in the app uses it, so sync stays off and no
 * CloudKit call can happen; phases 2 and 3 add the one native module, its one
 * transport file and the one runtime, each with its own allowance here.
 *   - no app file (anything outside lib/sync, test files apart) imports lib/sync,
 *     by any import form the file's other rules read (IMPORT_RE: static,
 *     re-export, side effect, dynamic, require), resolved against the tree;
 *   - nothing under lib/sync calls fetch, globalThis.fetch or imports expo/fetch (rule 4).
 */

/** Whether a relative import from `file` lands in lib/sync (a file that exists there, or a path into it). */
function importsSync(files: Files, file: string, spec: string): boolean {
  if (!spec.startsWith('.')) return false
  const target = resolveInTree(files, file, spec)
  if (target !== null && target !== spec) return target.startsWith('lib/sync/')
  // Not in the tree (or outside the app root): judge by the path itself.
  const parts: string[] = []
  for (const part of [...file.split('/').slice(0, -1), ...spec.split('/')]) {
    if (part === '.' || part === '') continue
    if (part === '..') parts.pop()
    else parts.push(part)
  }
  return parts.join('/') === 'lib/sync' || parts.join('/').startsWith('lib/sync/')
}

/** Every phase-1 household sync rule broken in the given source files. Empty means clean. */
export function scanSync(files: Files): string[] {
  const problems: string[] = []
  for (const [file, raw] of Object.entries(files)) {
    if (/\.test\.(ts|tsx)$/.test(file)) continue
    const text = stripComments(raw)
    const inSync = file.startsWith('lib/sync/')
    if (!inSync && specsOf(text).some((spec) => importsSync(files, file, spec))) {
      problems.push(`${file} imports lib/sync; nothing in the app may use the sync engine yet (phase 1)`)
    }
    if (inSync && ANY_FETCH.test(text)) problems.push(`${file} calls fetch or imports expo/fetch; the sync engine reaches iCloud only through its transport`)
  }
  return problems
}

describe('the household sync engine (phase 1: dormant, no network)', () => {
  const tree = loadTree()

  it('finds the engine files it is supposed to guard', () => {
    for (const f of ['lib/sync/engine.ts', 'lib/sync/apply.ts', 'lib/sync/scheduler.ts', 'lib/sync/testing/fake-cloudkit.ts']) expect(Object.keys(tree)).toContain(f)
  })

  it('passes on the clean tree: no app code imports lib/sync, nothing in lib/sync calls fetch', () => {
    expect(scanSync(tree)).toEqual([])
  })

  describe('mutation tests', () => {
    const withFile = (path: string, text: string): Files => ({ ...tree, [path]: text })

    it.each([
      ['app/settings/sharing.tsx', "import { SyncEngine } from '../../lib/sync/engine'"],
      ['components/sync/syncRuntime.ts', "export { createSyncScheduler } from '../../lib/sync/scheduler'"],
      ['hooks/useSync.ts', "const s = await import('../lib/sync/state')"],
      ['app/_layout.tsx', "const e = require('../lib/sync/engine')"],
      ['lib/db/backup2.ts', "import { turnOffSync } from '../sync/state'"],
      // A side-effect import, a re-export of everything, the folder's index, and a file that is not there yet.
      ['app/side.tsx', "import '../lib/sync/engine'"],
      ['hooks/all.ts', "export * from '../lib/sync/state'"],
      ['components/x/y.ts', "import * as sync from '../../lib/sync'"],
      ['lib/z.ts', "import { x } from './sync/not-written-yet'"],
      ['lib/sync/engine.ts', "const r = await fetch('https://example.com')"],
      ['lib/sync/x.ts', 'const r = await globalThis.fetch(u)'],
      ['lib/sync/testing/y.ts', "import { fetch } from 'expo/fetch'"],
    ])('fails when %s breaks the rules', (path, text) => {
      expect(scanSync(withFile(path, text)).join('\n')).toContain(path)
    })

    it('allows lib/sync its own imports, comments and test files', () => {
      expect(scanSync(withFile('lib/sync/z.ts', "import { applyBatch } from './apply'\nimport { SYNCED_TABLES } from '../db/migrations'"))).toEqual([])
      expect(scanSync(withFile('app/x.tsx', "// import { SyncEngine } from '../lib/sync/engine'\nconst s = 'form-sync'"))).toEqual([])
      expect(scanSync(withFile('lib/form-sync-x.ts', "import { x } from './form-sync'"))).toEqual([])
      expect(scanSync(withFile('app/y.test.ts', "import { SyncEngine } from '../lib/sync/engine'"))).toEqual([])
    })
  })

  it('does not widen the Kroger or weather rules', () => {
    expect(scanKroger({ ...tree, 'lib/sync/x.ts': "const o = 'https://api.kroger.com'" }).join('\n')).toContain('lib/sync/x.ts')
    expect(scanWeather({ ...tree, 'lib/sync/x.ts': "const o = 'https://api.open-meteo.com'" }).join('\n')).toContain('lib/sync/x.ts')
  })
})
