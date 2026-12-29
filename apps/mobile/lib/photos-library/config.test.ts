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
    modResults?: {
      android?: { manifest?: { manifest: { 'uses-permission'?: { $: Record<string, string> }[]; application?: { $: Record<string, string> }[] } } }
    }
  }
}

/** The app's config in a folder of links without ios/ or android/, under the repository's node_modules/.cache so plugins resolve as from apps/mobile. */
function hermeticProject(): string {
  const cache = join(ROOT, '..', '..', 'node_modules', '.cache')
  mkdirSync(cache, { recursive: true })
  const dir = mkdtempSync(join(cache, 'openslate-photos-library-'))
  for (const name of ['app.config.ts', 'package.json', 'tsconfig.json', 'modules', 'assets', 'scripts']) symlinkSync(join(ROOT, name), join(dir, name))
  return dir
}

function introspect(dir: string, flags: { OPENSLATE_ICLOUD_SYNC?: string }): Introspected {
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
    env: { ...env, ...flags } as NodeJS.ProcessEnv,
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
    stdio: ['ignore', 'pipe', 'pipe'],
  })
  return JSON.parse(out) as Introspected
}

/** The screensaver sentence of each text: it scopes "never uploaded" to the albums from the photo library. */
const SCREENSAVER_OFF = 'shows the albums you choose from your photo library on its screensaver, reading them on this device only.'
const SCREENSAVER_ON = 'OpenSlate also shows the albums you choose from your photo library on its screensaver; those are read on this device only and never uploaded.'

describe('photos library: the final native config', () => {
  let off: Introspected
  let on: Introspected
  let dir = ''

  beforeAll(() => {
    dir = hermeticProject()
    off = introspect(dir, {})
    on = introspect(dir, { OPENSLATE_ICLOUD_SYNC: '1' })
  }, 120_000)
  // rm removes the links themselves, never what they point to.
  afterAll(() => {
    if (dir) rmSync(dir, { recursive: true, force: true })
  })

  it('expo-media-library is in the plugin chain', () => {
    expect(Object.keys(off._internal?.pluginHistory ?? {})).toContain('expo-media-library')
  })

  it('without household sync: one photo library text that names the screensaver albums, read on the device, and never uploaded', () => {
    const text = String(off.ios.infoPlist.NSPhotoLibraryUsageDescription)
    expect(text).toContain(SCREENSAVER_OFF)
    // This build has AI, so a parent can send a photo. lib/store-build.test.ts has the text without it.
    expect(text).toContain('They stay on this device and are never uploaded, unless a parent chooses to send one to an AI provider.')
    expect(text).not.toMatch(/iCloud|sharing/i)
    // Still names the photo picker uses.
    expect(text).toContain('recipe')
    expect(text).toContain('calendar document')
    // Not the plugin's generic default.
    expect(text).not.toContain('Allow $(PRODUCT_NAME)')
  })

  it('with household sync: the household sentence for photos copied into OpenSlate, and "never uploaded" only for the screensaver albums', () => {
    const text = String(on.ios.infoPlist.NSPhotoLibraryUsageDescription)
    expect(text).toContain("Household sharing is on: then album photos and recipe photos are also stored in the household's iCloud")
    expect(text).toContain('copy them into its own albums on this device')
    expect(text).toContain(SCREENSAVER_ON)
    // "never uploaded" appears once, in the screensaver sentence only.
    expect(text.match(/never uploaded/g)).toHaveLength(1)
    expect(text.indexOf('never uploaded')).toBeGreaterThan(text.indexOf('albums you choose from your photo library'))
  })

  it('read only: no "add photos" text, and iOS does not interrupt with its own Selected Photos alert', () => {
    for (const c of [off, on]) {
      expect(c.ios.infoPlist.NSPhotoLibraryAddUsageDescription).toBeUndefined()
      expect(c.ios.infoPlist.PHPhotoLibraryPreventAutomaticLimitedAccessAlert).toBe(true)
    }
  })

  it('Android: exactly the permissions the app had before (no media permission), the library manifest one removed, and the one application change', () => {
    expect([...(off.android.permissions ?? [])].sort()).toEqual([
      'android.permission.INTERNET',
      'android.permission.READ_CALENDAR',
      'android.permission.READ_EXTERNAL_STORAGE',
      'android.permission.USE_BIOMETRIC',
      'android.permission.USE_FINGERPRINT',
      'android.permission.WRITE_CALENDAR',
      'android.permission.WRITE_EXTERNAL_STORAGE',
    ])
    expect(off.android.blockedPermissions).toEqual(['android.permission.READ_MEDIA_VISUAL_USER_SELECTED', 'android.permission.RECORD_AUDIO'])
    const manifest = off._internal?.modResults?.android?.manifest?.manifest
    const uses = (manifest?.['uses-permission'] ?? []).map((p) => `${p.$['android:name']}${p.$['tools:node'] ? ` (${p.$['tools:node']})` : ''}`).sort()
    expect(uses).toEqual([
      'android.permission.INTERNET',
      'android.permission.READ_CALENDAR',
      'android.permission.READ_EXTERNAL_STORAGE',
      'android.permission.READ_MEDIA_VISUAL_USER_SELECTED (remove)',
      'android.permission.RECORD_AUDIO (remove)',
      'android.permission.SYSTEM_ALERT_WINDOW',
      'android.permission.USE_BIOMETRIC',
      'android.permission.USE_FINGERPRINT',
      'android.permission.VIBRATE',
      'android.permission.WRITE_CALENDAR',
      'android.permission.WRITE_EXTERNAL_STORAGE',
    ])
    // The plugin's one application change: legacy external storage, which only Android 10 reads and which grants nothing by itself.
    expect(manifest?.application?.[0]?.$['android:requestLegacyExternalStorage']).toBe('true')
  })

  it('speaking ingredients (issue #518): both iOS texts are in the final config, say "this device", and name no kind of device', () => {
    for (const c of [off, on]) {
      const microphone = String(c.ios.infoPlist.NSMicrophoneUsageDescription)
      const speech = String(c.ios.infoPlist.NSSpeechRecognitionUsageDescription)
      expect(microphone).toMatch(/only after you tap Speak.*on this device\. The sound is never stored or sent\./)
      expect(speech).toMatch(/after you tap Speak.*on this device only\. .*nothing you say is sent to Apple/)
      // iOS may put its own sentence above this one, and the two must not contradict each other.
      expect(speech).toContain('iOS may say here that speech is sent to Apple. OpenSlate has switched that off')
      for (const text of [microphone, speech]) expect(text).not.toMatch(/iPad|iPhone|\$\(PRODUCT_NAME\)/)
      // Nothing listens in the background.
      expect(c.ios.infoPlist.UIBackgroundModes ?? []).not.toContain('audio')
    }
  })

  it('app.config.ts gives expo-media-library no text of its own (the image picker text is the only one)', () => {
    const source = readFileSync(join(ROOT, 'app.config.ts'), 'utf8')
    const entry = source.slice(source.indexOf("'expo-media-library',"), source.indexOf("'expo-calendar',"))
    expect(entry).toContain('savePhotosPermission: false')
    expect(entry).not.toMatch(/\bphotosPermission\s*:/)
  })
})
