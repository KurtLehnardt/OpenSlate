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
 * Test files and test fixtures are not scanned (they may name hosts to prove a refusal).
 */
const KROGER_API_FILES = new Set(['lib/grocery/kroger/oauth.ts'])
const KROGER_LINK_FILES = new Set(['lib/grocery/kroger/links.ts', 'lib/grocery/kroger/image-url.ts'])
const KROGER_FETCH_BINDING = 'components/grocery/krogerRuntime.ts'
const KROGER_API_HOST = /\bapi(?:-ce)?\.kroger\.com\b/i
const KROGER_URL = /\bhttps?:\/\/(?:[a-z0-9-]+\.)*kroger\.com\b/i

function isScannedKrogerFile(file: string): boolean {
  return !/\.test\.(ts|tsx)$/.test(file) && !file.includes('/testing/')
}

function stripComments(text: string): string {
  return text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '')
}

/** Every Kroger network rule broken in the given source files. Empty means clean. */
export function scanKroger(files: Files): string[] {
  const problems: string[] = []
  for (const [file, raw] of Object.entries(files)) {
    if (!isScannedKrogerFile(file)) continue
    const text = stripComments(raw)
    if (KROGER_API_HOST.test(text) && !KROGER_API_FILES.has(file)) problems.push(`${file} names the Kroger API host; only oauth.ts (the origin constant) may`)
    if (KROGER_URL.test(text) && !KROGER_API_FILES.has(file) && !KROGER_LINK_FILES.has(file)) {
      problems.push(`${file} has a kroger.com address; only links.ts and image-url.ts (and oauth.ts for the API origin) may`)
    }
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
 *   - krogerRuntime.ts never hands out the platform fetch unguarded: every use of it is wrapped by
 *     guardFetch, so the token server fetch is limited to the token server's origin.
 */
const BROKER_FILE = 'lib/grocery/kroger/broker.ts'
const BROKER_IMPORTERS = new Set(['lib/grocery/kroger/connect.ts', 'lib/grocery/kroger/client.ts', KROGER_FETCH_BINDING])
const BROKER_NAMES = /EXPO_PUBLIC_KROGER_BROKER_URL|EXPO_PUBLIC_KROGER_CLIENT_ID|\/api\/grocery\/kroger\/token/
const ALLOWED_GRANTS = new Set(['authorization_code', 'refresh_token'])

/** Every token server rule broken in the given source files. Empty means clean. */
export function scanBroker(files: Files): string[] {
  const problems: string[] = []
  for (const [file, raw] of Object.entries(files)) {
    if (!isScannedKrogerFile(file)) continue
    const text = stripComments(raw)
    if (file !== BROKER_FILE && BROKER_NAMES.test(text)) problems.push(`${file} names the token server or its variables; only ${BROKER_FILE} may`)
    if (file !== BROKER_FILE && !BROKER_IMPORTERS.has(file)) {
      for (const spec of specsOf(text)) {
        if (spec.startsWith('.') && resolveInTree(files, file, spec) === BROKER_FILE) problems.push(`${file} imports ${BROKER_FILE}; only connect.ts, client.ts and krogerRuntime.ts may`)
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
    const guarded = (b.match(/guardFetch\(\s*rawFetch\s*,/g) ?? []).length
    if (uses !== guarded + 1) problems.push(`${KROGER_FETCH_BINDING} uses the platform fetch outside guardFetch`)
    if (/export\s+(const|let|function)\s+rawFetch\b|export\s*\{[^}]*\brawFetch\b/.test(b)) problems.push(`${KROGER_FETCH_BINDING} exports the platform fetch`)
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

    it('allows the three importers, comments and test files', () => {
      expect(scanBroker(withFile('lib/grocery/kroger/connect.ts', `${tree['lib/grocery/kroger/connect.ts']}\nimport { brokerExchangeCode } from './broker'`))).toEqual([])
      expect(scanBroker(withFile('lib/grocery/kroger/x.test.ts', "const u = 'EXPO_PUBLIC_KROGER_BROKER_URL /api/grocery/kroger/token'"))).toEqual([])
      expect(scanBroker(withFile('lib/a.ts', '// EXPO_PUBLIC_KROGER_BROKER_URL is read in broker.ts\nexport const a = 1'))).toEqual([])
    })
  })

  it('still blocks the removed cloud packages in broker.ts', () => {
    expect(scan(withFile(BROKER_FILE, `${tree[BROKER_FILE]}\nimport { createClient } from '@supabase/supabase-js'`)).join('\n')).toContain(BROKER_FILE)
  })
})
