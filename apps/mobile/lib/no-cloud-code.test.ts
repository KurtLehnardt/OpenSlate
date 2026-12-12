/**
 * The app is local first: it has no cloud backend, sign-in, remote push or
 * analytics. This guards against that code coming back by accident.
 *
 * It walks the static import graph of every route (the same walk the old
 * Supabase import-time test used) and scans the source tree and the native
 * config for the removed packages and modules.
 */
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { dirname, join, relative, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

const ROOT = resolve(import.meta.dirname, '..')
const EXTENSIONS = ['.ts', '.tsx', '.js', '.jsx']
const SOURCE_DIRS = ['app', 'components', 'contexts', 'hooks', 'lib', 'store', 'theme']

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

function walk(dir: string): string[] {
  if (!existsSync(dir)) return []
  return readdirSync(dir, { recursive: true })
    .map((name) => join(dir, String(name)))
    .filter((p) => !p.includes('node_modules') && statSync(p).isFile())
}

function resolveImport(from: string, spec: string): string | null {
  if (!spec.startsWith('.')) return null // a package
  const base = resolve(dirname(from), spec)
  const candidates = [base, ...EXTENSIONS.map((e) => base + e), ...EXTENSIONS.map((e) => join(base, 'index' + e))]
  return candidates.find((c) => existsSync(c) && statSync(c).isFile()) ?? null
}

// Static `import ... from`, `export ... from`, side-effect `import '...'`,
// dynamic `import('...')` and `require('...')`.
const IMPORT_RE =
  /(?:import|export)\s[^'"]*?from\s*['"]([^'"]+)['"]|import\s*\(?\s*['"]([^'"]+)['"]|require\(\s*['"]([^'"]+)['"]\s*\)/g

const sourceFiles = SOURCE_DIRS.flatMap((d) => walk(join(ROOT, d))).filter(
  (f) => /\.(ts|tsx|js|jsx)$/.test(f) && !/\.test\.(ts|tsx)$/.test(f)
)

function specsOf(file: string): string[] {
  return [...readFileSync(file, 'utf8').matchAll(IMPORT_RE)].map((m) => m[1] ?? m[2] ?? m[3])
}

describe('no cloud code in the mobile app', () => {
  it('finds the source files, including the root layout', () => {
    expect(sourceFiles.map((f) => relative(ROOT, f))).toContain('app/_layout.tsx')
  })

  it('has none of the removed module files', () => {
    expect(REMOVED_MODULES.filter((m) => existsSync(join(ROOT, m)))).toEqual([])
  })

  it('imports none of the removed packages', () => {
    const offenders = sourceFiles.flatMap((f) =>
      specsOf(f)
        .filter((s) => REMOVED_PACKAGES.some((p) => s === p || s.startsWith(p + '/')))
        .map((s) => `${relative(ROOT, f)} imports ${s}`)
    )
    expect(offenders).toEqual([])
  })

  it('has no relative import that resolves to nothing', () => {
    const broken = sourceFiles.flatMap((f) =>
      specsOf(f)
        .filter((s) => s.startsWith('.') && !/\.(json|png|jpe?g|svg|ttf|otf|css)$/.test(s) && !resolveImport(f, s))
        .map((s) => `${relative(ROOT, f)} imports ${s}`)
    )
    expect(broken).toEqual([])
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
})
