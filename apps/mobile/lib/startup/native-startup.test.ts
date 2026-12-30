/**
 * Regression tests for the splash-screen hang of December 2026.
 *
 * expo-calendar's CalendarModule reads the Calendar and the Reminders
 * permission status in its OnCreate, while Expo builds its module registry.
 * OpenSlate leaves the Reminders usage description out of Info.plist on
 * purpose (app.config.ts, remindersPermission: false), and the stock
 * RemindersPermissionRequester answers a missing description with EXFatal. In
 * a Debug build that is only logged; in a Release build it raises an exception
 * that aborts the registry, so every Expo module registered after ExpoCalendar
 * (FileSystem, SecureStore, SplashScreen, SQLite, ...) was missing, the bundle
 * failed with "Cannot find native module 'FileSystem'", and the app stayed on
 * its splash screen. patches/expo-calendar@15.0.8.patch turns the missing
 * description into "denied".
 */
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import ts from 'typescript'
import { afterAll, describe, expect, it, vi } from 'vitest'

vi.stubEnv('EXPO_PUBLIC_EAS_PROJECT_ID', '00000000-0000-4000-8000-000000000000')
const { default: makeConfig } = await import('../../app.config')

const appRoot = resolve(import.meta.dirname, '..', '..')
// pnpm links the package next to the app or hoists it to the repository root.
const calendarIos = [join(appRoot, 'node_modules', 'expo-calendar', 'ios'), join(appRoot, '..', '..', 'node_modules', 'expo-calendar', 'ios')].find(
  (dir) => existsSync(dir)
) as string

function swiftFiles(dir: string): string[] {
  return readdirSync(dir, { recursive: true })
    .filter((rel) => rel.endsWith('.swift'))
    .map((rel) => join(dir, rel))
}

/** Source without // comments, so a comment that mentions EXFatal does not count as a call. */
function code(path: string): string {
  return readFileSync(path, 'utf8').replace(/\/\/.*$/gm, '')
}

describe('expo-calendar cannot stop the app from starting', () => {
  type PluginEntry = string | [string, Record<string, unknown>]
  const config = makeConfig({ config: {} } as never)
  const calendar = (config.plugins as PluginEntry[]).find((p) => Array.isArray(p) && p[0] === 'expo-calendar') as [
    string,
    Record<string, unknown>,
  ]

  it('leaves the Reminders usage description out (the configuration that exposed the bug)', () => {
    expect(calendar[1].remindersPermission).toBe(false)
  })

  it('has no EXFatal call anywhere in the installed (patched) native module', () => {
    const files = swiftFiles(calendarIos)
    expect(files.length).toBeGreaterThan(5)
    const offenders = files.filter((f) => /\bEXFatal\s*\(/.test(code(f)))
    expect(offenders.map((f) => f.slice(calendarIos.length + 1))).toEqual([])
  })

  it.each(['RemindersPermissionsRequester.swift', 'CalendarPermissionsRequester.swift'])(
    '%s reports a missing usage description as denied and refuses to request without one',
    (name) => {
      const src = code(join(calendarIos, 'Requesters', name))
      expect(src).toMatch(/if Self\.hasUsageDescription\(\) \{\s*permissions = EKEventStore\.authorizationStatus[^}]*\} else \{\s*permissions = \.denied\s*\}/)
      expect(src).toMatch(/func requestPermissions\([^)]*\)[^{]*\{\s*if !Self\.hasUsageDescription\(\) \{\s*reject\(/)
    }
  )

  it('is checked in CalendarModule while the module registry is built (why EXFatal there hangs startup)', () => {
    const src = code(join(calendarIos, 'CalendarModule.swift'))
    expect(src).toMatch(/OnCreate\s*\{[^}]*\]\)\s*initializePermittedEntities\(\)/)
    expect(src).toMatch(/hasGrantedPermission\(usingRequesterClass: RemindersPermissionRequester\.self\)/)
  })
})

/** One module a file depends on, as Metro sees it. */
interface Dep {
  spec: string
  kind: 'import' | 'export' | 'require' | 'dynamic-import'
  /** A require() inside a try block: a failure to load it is caught. */
  guarded: boolean
}

/** Runtime dependencies of a file, from its syntax tree (type-only imports and exports are left out: they compile away). */
function depsOf(file: string): Dep[] {
  const sf = ts.createSourceFile(file, readFileSync(file, 'utf8'), ts.ScriptTarget.Latest, true, file.endsWith('x') ? ts.ScriptKind.TSX : ts.ScriptKind.TS)
  const deps: Dep[] = []
  const literal = (node: ts.Node | undefined) => (node && ts.isStringLiteralLike(node) ? node.text : null)
  const visit = (node: ts.Node, inTry: boolean): void => {
    if (ts.isImportDeclaration(node)) {
      const spec = literal(node.moduleSpecifier)
      if (spec && !node.importClause?.isTypeOnly) deps.push({ spec, kind: 'import', guarded: false })
      return
    }
    if (ts.isExportDeclaration(node)) {
      const spec = literal(node.moduleSpecifier)
      if (spec && !node.isTypeOnly) deps.push({ spec, kind: 'export', guarded: false })
      return
    }
    if (ts.isImportEqualsDeclaration(node) && ts.isExternalModuleReference(node.moduleReference)) {
      const spec = literal(node.moduleReference.expression)
      if (spec && !node.isTypeOnly) deps.push({ spec, kind: 'require', guarded: inTry })
      return
    }
    if (ts.isCallExpression(node)) {
      const spec = literal(node.arguments[0])
      if (spec && ts.isIdentifier(node.expression) && node.expression.text === 'require') deps.push({ spec, kind: 'require', guarded: inTry })
      if (spec && node.expression.kind === ts.SyntaxKind.ImportKeyword) deps.push({ spec, kind: 'dynamic-import', guarded: false })
    }
    if (ts.isTryStatement(node)) {
      visit(node.tryBlock, true)
      if (node.catchClause) visit(node.catchClause, inTry)
      if (node.finallyBlock) visit(node.finallyBlock, inTry)
      return
    }
    ts.forEachChild(node, (child) => visit(child, inTry))
  }
  visit(sf, false)
  return deps
}

/** Metro's order (metro-resolver resolveSourceFileForAllExts): for each source extension, .<platform>, .native, plain. */
function resolveLocal(from: string, spec: string, platform: 'ios' | 'android'): string {
  const base = resolve(dirname(from), spec)
  const exts = ['.ts', '.tsx', '.js', '.jsx']
  const forPrefix = (prefix: string) => exts.flatMap((ext) => [`${prefix}.${platform}${ext}`, `${prefix}.native${ext}`, `${prefix}${ext}`])
  for (const candidate of [...forPrefix(base), ...forPrefix(join(base, 'index'))]) {
    if (existsSync(candidate) && statSync(candidate).isFile()) return candidate
  }
  throw new Error(`cannot resolve ${spec} from ${from}`)
}

/**
 * Walks the local files `entry` loads and lists every Expo (or other non-core) module reached without a guard: a
 * static import or export-from, or a require() outside a try block. Only React and React Native core may be loaded
 * that way, because the entry must run when an Expo native module failed to register. A local file that is required
 * inside a try block is not followed: whatever fails in it is caught there.
 */
function unguardedNativeDeps(entry: string, platform: 'ios' | 'android', root: string): { seen: Set<string>; bad: string[] } {
  const allowed = new Set(['react', 'react-native'])
  const seen = new Set<string>()
  const bad: string[] = []
  const visit = (file: string) => {
    if (seen.has(file)) return
    seen.add(file)
    for (const dep of depsOf(file)) {
      const guarded = dep.kind === 'require' && dep.guarded
      if (dep.spec.startsWith('.')) {
        const target = resolveLocal(file, dep.spec, platform)
        if (!guarded) visit(target)
      } else if (!allowed.has(dep.spec) && !guarded) {
        bad.push(`${file.slice(root.length + 1)} ${dep.kind}s ${dep.spec}`)
      }
    }
  }
  visit(entry)
  return { seen, bad }
}

describe('the app entry loads no Expo native module before the startup guard is in place', () => {
  // index.ts must be able to show the startup error screen when an Expo native module failed to register, so it and
  // everything it loads may only use React, React Native core and local files. A native module is reached only
  // through require() inside a try (trace-file.ts, watchdog.ts, StartupErrorScreen.tsx) or after the guard
  // (expo-router/entry).
  it.each(['ios', 'android'] as const)('loads only react, react-native and local modules that do the same (%s)', (platform) => {
    const { seen, bad } = unguardedNativeDeps(join(appRoot, 'index.ts'), platform, appRoot)
    expect(seen.size).toBeGreaterThan(5)
    expect([...seen].map((f) => f.slice(appRoot.length + 1))).toContain('components/StartupGuard.tsx')
    expect(bad).toEqual([])
  })

  it('is the package entry, installs the guard first and requires expo-router inside a try', () => {
    expect(JSON.parse(readFileSync(join(appRoot, 'package.json'), 'utf8')).main).toBe('index.ts')
    const file = join(appRoot, 'index.ts')
    const sf = ts.createSourceFile(file, readFileSync(file, 'utf8'), ts.ScriptTarget.Latest, true)
    const statements = sf.statements.map((st) => st.getText(sf))
    const at = (pattern: RegExp) => statements.findIndex((text) => pattern.test(text))
    const watchdog = at(/^startupWatchdog\.start\(\)/)
    const wrapper = at(/^AppRegistry\.setWrapperComponentProvider\(createGuardProvider\(\)\)/)
    const router = at(/^try \{[\s\S]*require\('expo-router\/entry'\)[\s\S]*\} catch/)
    expect(watchdog).toBeGreaterThanOrEqual(0)
    expect(wrapper).toBeGreaterThan(watchdog)
    expect(router).toBeGreaterThan(wrapper)
    expect(depsOf(file).find((d) => d.spec === 'expo-router/entry')).toEqual({ spec: 'expo-router/entry', kind: 'require', guarded: true })
    // What runs the commands of Siri loads the database, so it is behind a try of its own, after the app.
    const commands = at(/^try \{[\s\S]*require\('\.\/components\/commands\/commandRuntime'\)[\s\S]*\} catch/)
    expect(commands).toBeGreaterThan(router)
  })

  describe('the checker itself', () => {
    const dir = mkdtempSync(join(tmpdir(), 'native-startup-'))
    afterAll(() => rmSync(dir, { recursive: true, force: true }))
    const write = (name: string, text: string) => {
      writeFileSync(join(dir, name), text)
      return join(dir, name)
    }
    const check = (entryText: string, platform: 'ios' | 'android' = 'ios') => unguardedNativeDeps(write('entry.ts', entryText), platform, dir).bad

    it.each([
      ['a static import', "import Constants from 'expo-constants'", 'entry.ts imports expo-constants'],
      ['a side-effect import', "import 'expo-splash-screen'", 'entry.ts imports expo-splash-screen'],
      ['an export-from', "export { default as C } from 'expo-constants'", 'entry.ts exports expo-constants'],
      ['a top-level require', "const S = require('expo-splash-screen')", 'entry.ts requires expo-splash-screen'],
      ['a require in a function, outside a try', "export function f() { return require('expo-sqlite') }", 'entry.ts requires expo-sqlite'],
      ['a require in a catch block', "try { 1 } catch { require('expo-file-system') }", 'entry.ts requires expo-file-system'],
      ['a dynamic import', "export const f = () => import('expo-sqlite')", 'entry.ts dynamic-imports expo-sqlite'],
    ])('flags %s', (_name, text, finding) => {
      expect(check(text)).toEqual([finding])
    })

    it('allows type-only imports, react and react-native, and a require inside a try', () => {
      expect(
        check(
          [
            "import type { File } from 'expo-file-system'",
            "export type { Driver } from 'expo-sqlite'",
            "import { AppRegistry } from 'react-native'",
            "import { useState } from 'react'",
            "try { require('expo-file-system') } catch {}",
            "type T = typeof import('expo-constants')",
          ].join('\n')
        )
      ).toEqual([])
    })

    it('does not follow a local file that is required inside a try, but does when it is loaded without one too', () => {
      write('native.ts', "import 'expo-sqlite'\nexport const x = 1")
      expect(check("try { require('./native') } catch {}")).toEqual([])
      expect(check("try { require('./native') } catch {}\nrequire('./native')")).toEqual(['native.ts imports expo-sqlite'])
    })

    it("follows local files and picks the platform file first, in Metro's order", () => {
      write('dep.ts', "export const plain = 1")
      write('dep.ios.ts', "import 'expo-haptics'\nexport const plain = 1")
      write('dep.native.ts', "import 'expo-video'\nexport const plain = 1")
      expect(check("import { plain } from './dep'", 'ios')).toEqual(['dep.ios.ts imports expo-haptics'])
      expect(check("import { plain } from './dep'", 'android')).toEqual(['dep.native.ts imports expo-video'])
    })
  })
})
