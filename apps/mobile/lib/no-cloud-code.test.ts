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
