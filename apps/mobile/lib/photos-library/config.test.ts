/**
 * The native configuration of the screensaver's albums from Photos
 * (docs/specs/photos-library-albums.md), checked on the final config after every
 * plugin (`expo config --type introspect`, as lib/no-cloud-code.test.ts rule 6
 * does): one accurate photo library text that names the screensaver, no "add
 * photos" text, iOS's automatic Selected Photos alert off, and on Android no
 * media permission at all (the feature is iOS only).
 */
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join, resolve } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

const ROOT = resolve(import.meta.dirname, '..', '..')
const nodeRequire = createRequire(import.meta.url)

interface Introspected {
  ios: { infoPlist: Record<string, unknown> }
  android: { permissions?: string[]; blockedPermissions?: string[] }
  _internal?: {
    pluginHistory?: Record<string, unknown>
    modResults?: { android?: { manifest?: { manifest: { 'uses-permission'?: { $: Record<string, string> }[] } } } }
  }
}

/** The app's config in a folder of links without ios/ or android/, under the repository's node_modules/.cache so plugins resolve as from apps/mobile. */
function introspect(): { config: Introspected; dir: string } {
  const cache = join(ROOT, '..', '..', 'node_modules', '.cache')
  mkdirSync(cache, { recursive: true })
  const dir = mkdtempSync(join(cache, 'openslate-photos-library-'))
  for (const name of ['app.config.ts', 'package.json', 'tsconfig.json', 'modules', 'assets']) symlinkSync(join(ROOT, name), join(dir, name))
  const env: Record<string, string | undefined> = {
    ...process.env,
    EXPO_NO_DOTENV: '1',
    EXPO_NO_TELEMETRY: '1',
    CI: '1',
    EXPO_PUBLIC_EAS_PROJECT_ID: '00000000-0000-4000-8000-000000000000',
  }
  delete env.OPENSLATE_ICLOUD_SYNC
  delete env.OPENSLATE_ICLOUD_CONTAINER
  const out = execFileSync(process.execPath, [nodeRequire.resolve('expo/bin/cli'), 'config', '--type', 'introspect', '--json'], {
    cwd: dir,
    env: env as NodeJS.ProcessEnv,
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
    stdio: ['ignore', 'pipe', 'pipe'],
  })
  return { config: JSON.parse(out) as Introspected, dir }
}

describe('photos library: the final native config', () => {
  let config: Introspected
  let dir = ''

  beforeAll(() => {
    ;({ config, dir } = introspect())
  }, 120_000)
  // rm removes the links themselves, never what they point to.
  afterAll(() => {
    if (dir) rmSync(dir, { recursive: true, force: true })
  })

  it('expo-media-library is in the plugin chain', () => {
    expect(Object.keys(config._internal?.pluginHistory ?? {})).toContain('expo-media-library')
  })

  it('one photo library text, naming the screensaver albums, read on the device and never uploaded', () => {
    const text = String(config.ios.infoPlist.NSPhotoLibraryUsageDescription)
    expect(text).toContain('albums you choose from your photo library on its screensaver')
    expect(text).toContain('reads them on this device only and never uploads them')
    // Still names the photo picker uses.
    expect(text).toContain('recipe')
    expect(text).toContain('calendar document')
    // Not the plugin's generic default.
    expect(text).not.toContain('Allow $(PRODUCT_NAME)')
  })

  it('read only: no "add photos" text, and iOS does not interrupt with its own Selected Photos alert', () => {
    expect(config.ios.infoPlist.NSPhotoLibraryAddUsageDescription).toBeUndefined()
    expect(config.ios.infoPlist.PHPhotoLibraryPreventAutomaticLimitedAccessAlert).toBe(true)
  })

  it('Android: no media or media location permission is declared, and the library manifest one is removed', () => {
    const permissions = config.android.permissions ?? []
    expect(permissions.filter((p) => /READ_MEDIA_|ACCESS_MEDIA_LOCATION/.test(p))).toEqual([])
    expect(config.android.blockedPermissions).toContain('android.permission.READ_MEDIA_VISUAL_USER_SELECTED')
    const manifest = config._internal?.modResults?.android?.manifest?.manifest['uses-permission'] ?? []
    const declared = manifest.filter((p) => p.$['tools:node'] !== 'remove').map((p) => p.$['android:name'])
    expect(declared.filter((p) => /READ_MEDIA_|ACCESS_MEDIA_LOCATION/.test(p))).toEqual([])
  })

  it('app.config.ts gives expo-media-library no text of its own (the image picker text is the only one)', () => {
    const source = readFileSync(join(ROOT, 'app.config.ts'), 'utf8')
    const entry = source.slice(source.indexOf("'expo-media-library',"), source.indexOf("'expo-calendar',"))
    expect(entry).toContain('savePhotosPermission: false')
    expect(entry).not.toMatch(/\bphotosPermission\s*:/)
  })
})
