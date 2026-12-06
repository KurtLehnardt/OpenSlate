/**
 * expo-router imports every route module at launch (dev) or on first visit
 * (release), so any module reachable from app/ must not throw at import time.
 * lib/supabase.ts used to: createClient('', '') throws 'supabaseUrl is
 * required' when EXPO_PUBLIC_SUPABASE_* are unset, which the local-only build
 * leaves unset. This walks the static import graph of every route and imports
 * the known import-time hazards among the reachable files with an empty env.
 */
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { dirname, join, relative, resolve } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'

vi.mock('react-native', () => ({
  AppState: { currentState: 'active', addEventListener: () => ({ remove() {} }) },
  Platform: { OS: 'ios' },
}))
vi.mock('expo-secure-store', () => ({
  getItemAsync: async () => null,
  setItemAsync: async () => undefined,
  deleteItemAsync: async () => undefined,
}))

const ROOT = resolve(import.meta.dirname, '..')
const EXTENSIONS = ['.ts', '.tsx', '.js', '.jsx']

/** Files reached only through these are checked by importing them below. */
const IMPORT_HAZARDS = ['lib/supabase.ts']

function walk(dir: string): string[] {
  return readdirSync(dir, { recursive: true })
    .map((name) => join(dir, name))
    .filter((p) => statSync(p).isFile())
}

function resolveImport(from: string, spec: string): string | null {
  let base: string
  if (spec.startsWith('.')) base = resolve(dirname(from), spec)
  else if (spec.startsWith('@/')) base = resolve(ROOT, 'src', spec.slice(2)) // tsconfig paths: '@/*' -> ./src/*
  else return null // a package
  const candidates = [base, ...EXTENSIONS.map((e) => base + e), ...EXTENSIONS.map((e) => join(base, 'index' + e))]
  return candidates.find((c) => existsSync(c) && statSync(c).isFile()) ?? null
}

// Static `import ... from`, `export ... from`, side-effect `import '...'` and `require('...')`.
const IMPORT_RE = /(?:import|export)\s[^'"]*?from\s*['"]([^'"]+)['"]|import\s*['"]([^'"]+)['"]|require\(\s*['"]([^'"]+)['"]\s*\)/g

function reachableFrom(entries: string[]): Set<string> {
  const seen = new Set<string>()
  const queue = [...entries]
  while (queue.length > 0) {
    const file = queue.pop()!
    if (seen.has(file)) continue
    seen.add(file)
    const src = readFileSync(file, 'utf8')
    for (const m of src.matchAll(IMPORT_RE)) {
      const spec = m[1] ?? m[2] ?? m[3]
      const target = resolveImport(file, spec)
      if (target && !seen.has(target)) queue.push(target)
    }
  }
  return seen
}

afterEach(() => {
  vi.unstubAllEnvs()
  vi.resetModules()
})

describe('import-time safety of route modules', () => {
  const routes = walk(join(ROOT, 'app')).filter((f) => /\.(tsx|ts)$/.test(f))
  const reachable = [...reachableFrom(routes)].map((f) => relative(ROOT, f))

  it('finds the routes, including the root layout', () => {
    expect(routes.map((f) => relative(ROOT, f))).toContain('app/_layout.tsx')
    expect(reachable.length).toBeGreaterThan(routes.length)
  })

  it.each(IMPORT_HAZARDS)('%s imports without throwing when its env is empty', async (file) => {
    vi.stubEnv('EXPO_PUBLIC_SUPABASE_URL', '')
    vi.stubEnv('EXPO_PUBLIC_SUPABASE_ANON_KEY', '')
    // Only a hazard while a route still reaches it (today: app/rewards ->
    // components/ParentalLock -> lib/supabase). After the purge it is gone.
    if (!reachable.includes(file)) return
    const mod = await import(/* @vite-ignore */ join(ROOT, file))
    expect(mod).toBeTruthy()
  })

  it('reports supabase as not configured with an empty env', async () => {
    vi.stubEnv('EXPO_PUBLIC_SUPABASE_URL', '')
    vi.stubEnv('EXPO_PUBLIC_SUPABASE_ANON_KEY', '')
    const mod = await import('./supabase')
    expect(mod.supabaseConfigured).toBe(false)
  })

  it('reports supabase as not configured when only one variable is set', async () => {
    vi.stubEnv('EXPO_PUBLIC_SUPABASE_URL', 'https://example.supabase.co')
    vi.stubEnv('EXPO_PUBLIC_SUPABASE_ANON_KEY', '')
    const mod = await import('./supabase')
    expect(mod.supabaseConfigured).toBe(false)
  })
})
