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
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { describe, expect, it, vi } from 'vitest'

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

describe('the app entry loads no Expo native module before the startup guard is in place', () => {
  // index.ts must be able to show the startup error screen when an Expo native module failed to register, so it
  // and everything it imports may only use React, React Native core and local files. A native module is reached
  // only through require() inside a try (trace-file.ts, watchdog.ts) or after the guard (expo-router/entry).
  const allowed = new Set(['react', 'react-native'])

  function importsOf(file: string): string[] {
    const src = readFileSync(file, 'utf8')
    return [...src.matchAll(/^import\s[^'"]*['"]([^'"]+)['"]/gm)].filter((m) => !/^import\s+type\s/.test(m[0])).map((m) => m[1])
  }

  function resolveLocal(from: string, spec: string): string {
    const base = resolve(dirname(from), spec)
    for (const candidate of [`${base}.ts`, `${base}.tsx`, join(base, 'index.ts')]) {
      try {
        if (statSync(candidate).isFile()) return candidate
      } catch {}
    }
    throw new Error(`cannot resolve ${spec} from ${from}`)
  }

  it('imports only react, react-native and local modules that do the same', () => {
    const seen = new Set<string>()
    const bad: string[] = []
    const visit = (file: string) => {
      if (seen.has(file)) return
      seen.add(file)
      for (const spec of importsOf(file)) {
        if (spec.startsWith('.')) visit(resolveLocal(file, spec))
        else if (!allowed.has(spec)) bad.push(`${file.slice(appRoot.length + 1)} imports ${spec}`)
      }
    }
    visit(join(appRoot, 'index.ts'))
    expect(seen.size).toBeGreaterThan(3)
    expect(bad).toEqual([])
  })

  it('is the package entry and requires expo-router inside the guard', () => {
    expect(JSON.parse(readFileSync(join(appRoot, 'package.json'), 'utf8')).main).toBe('index.ts')
    const src = readFileSync(join(appRoot, 'index.ts'), 'utf8')
    expect(src).toMatch(/startupWatchdog\.start\(\)[\s\S]*try \{[\s\S]*require\('expo-router\/entry'\)[\s\S]*\} catch/)
    expect(src).toMatch(/AppRegistry\.registerComponent\('main'/)
  })
})
