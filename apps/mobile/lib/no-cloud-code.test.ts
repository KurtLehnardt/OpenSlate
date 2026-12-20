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
