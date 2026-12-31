/**
 * Setup for the integration project: every vi.mock lives here, so a journey
 * file has none of its own. What is mocked is the native layer only (and the
 * expo-sqlite driver, swapped for node:sqlite on the same Driver contract);
 * everything in app/, components/, hooks/, contexts/ and lib/ is real.
 *
 * The factories return objects that read the current device (harness/world.ts)
 * at call time, so the state they hold outlives relaunch().
 */
import Module from 'node:module'
import { afterEach, vi } from 'vitest'
import { teardownApp } from './harness/app'

// New York is UTC-5 in January and UTC-4 in July.
if (process.env.TZ !== 'America/New_York' || new Date(2026, 0, 15).getTimezoneOffset() !== 300 || new Date(2026, 6, 15).getTimezoneOffset() !== 240)
  throw new Error(`integration: run with TZ=America/New_York (integration/vitest.config.ts sets it); got TZ=${process.env.TZ}`)

const g = globalThis as { __DEV__?: boolean; IS_REACT_ACT_ENVIRONMENT?: boolean; fetch?: unknown }
g.__DEV__ = true
g.IS_REACT_ACT_ENVIRONMENT = true

vi.mock('react-native', async () => (await import('./harness/rn')).reactNative)
vi.mock('expo-router', async () => (await import('./harness/router')).expoRouter)
vi.mock('expo-status-bar', async () => (await import('./harness/natives')).statusBar)
vi.mock('expo-secure-store', async () => (await import('./harness/natives')).secureStore)
vi.mock('expo-notifications', async () => (await import('./harness/natives')).notifications)
vi.mock('expo-haptics', async () => (await import('./harness/natives')).haptics)
vi.mock('expo-keep-awake', async () => (await import('./harness/natives')).keepAwake)
vi.mock('expo-calendar', async () => (await import('./harness/natives')).calendar)
vi.mock('expo-media-library', async () => (await import('./harness/natives')).mediaLibrary)
vi.mock('expo-document-picker', async () => (await import('./harness/natives')).documentPicker)
vi.mock('expo-image-picker', async () => (await import('./harness/natives')).imagePicker)
vi.mock('expo-image-manipulator', async () => (await import('./harness/natives')).imageManipulator)
vi.mock('expo-local-authentication', async () => (await import('./harness/natives')).localAuthentication)
vi.mock('expo-web-browser', async () => (await import('./harness/natives')).webBrowser)
vi.mock('expo', async () => (await import('./harness/natives')).expoCore)
vi.mock('expo/fetch', async () => (await import('./harness/natives')).expoFetch)
vi.mock('expo-constants', async () => (await import('./harness/natives')).constants)
vi.mock('expo-application', async () => (await import('./harness/natives')).application)
vi.mock('expo-splash-screen', async () => (await import('./harness/natives')).splashScreen)
vi.mock('expo-sqlite', async () => (await import('./harness/natives')).expoSqlite)
vi.mock('expo-file-system', async () => (await import('./harness/files')).fakeExpoFileSystem())
vi.mock('expo-image', async () => await import('../components/testing/expo-image-mock'))
vi.mock('expo-video', async () => await import('../components/testing/expo-video-mock'))
vi.mock('@expo/vector-icons', async () => (await import('./harness/natives')).vectorIcons)
vi.mock('react-native-safe-area-context', async () => (await import('./harness/natives')).safeArea)
vi.mock('react-native-gesture-handler', async () => (await import('./harness/natives')).gestureHandler)

// The device database: lib/db/client.ts opens it through openExpoDriver() and then runs the real
// startup (migrations, the fresh-install Keychain reset, pantry keys, change_log compaction).
vi.mock('../lib/db/expo-driver', async () => {
  const { openNodeConnection } = await import('../lib/db/testing/node-driver')
  const { createDriver } = await import('../lib/db/driver')
  const { recordingConnection } = await import('./harness/sql-recorder')
  const { world } = await import('./harness/world')
  return {
    DB_NAME: 'openslate.db',
    LEGACY_DB_NAME: 'skylite.db',
    openExpoDriver: async () => {
      // openNodeDriver(), with a tap a test can turn on to see the SQL the app runs (natives.sql).
      const conn = recordingConnection(openNodeConnection(world().dbPath))
      const d = { ...createDriver(conn), close: () => conn.close() }
      world().sql = conn
      world().drivers.add(d)
      return d
    },
    deleteLegacyDatabase: async () => false,
  }
})

// The real TanStack Query, with every QueryClient recorded so the harness can wait for it and the
// leak guard can see what is still fetching.
vi.mock('@tanstack/react-query', async (importOriginal) => {
  const real = await importOriginal<typeof import('@tanstack/react-query')>()
  const { world } = await import('./harness/world')
  class RecordedQueryClient extends real.QueryClient {
    constructor(...args: ConstructorParameters<typeof real.QueryClient>) {
      super(...args)
      world().queryClients.push(this)
    }
  }
  return { ...real, QueryClient: RecordedQueryClient }
})

// require() is not routed through vi.mock. The app requires a few native modules lazily
// (expo-notifications in app/_layout.tsx and the scheduler, react-native's AppState in
// lib/wallclock.ts, expo-file-system for traces): answer those with the same fakes.
//
// These are the objects of the first module graph in the file, and every later launch gets the same
// ones. That is safe because they keep no state of their own: everything they touch is read from the
// current device (harness/world.ts) at call time.
const natives = await import('./harness/natives')
const files = await import('./harness/files')
const { world } = await import('./harness/world')
const rn = (await import('./harness/rn')).reactNative
const required: Record<string, () => unknown> = {
  'react-native': () => rn,
  // modules/openslate-widgets asks for its native module. No device here has it, as in a build without widgets.
  expo: () => natives.expoCore,
  'expo-notifications': () => natives.notifications,
  'expo-splash-screen': () => natives.splashScreen,
  'expo-media-library': () => natives.mediaLibrary,
  'expo-file-system': () => files.fakeExpoFileSystem(),
  'expo-secure-store': () => natives.secureStore,
  'react-native/Libraries/Components/Clipboard/Clipboard': () => ({ default: { setString: () => {}, getString: async () => '' } }),
}
/** A native package. Required from app code with no fake, it would fail under Node and the app would quietly take its "unavailable" path. */
const NATIVE = /^(expo($|[-/])|@expo\/|react-native($|[-/]))/
const loader = Module as unknown as { _load: (request: string, parent: { filename?: string } | null, isMain: boolean) => unknown }
const originalLoad = loader._load
loader._load = function (request, parent, isMain) {
  const fake = required[request]
  if (fake) return fake()
  const from = parent?.filename ?? ''
  if (NATIVE.test(request) && from.includes('/apps/mobile/') && !from.includes('/node_modules/')) world().unmappedRequires.push(`${request} (from ${from.replace(/^.*\/apps\/mobile\//, '')})`)
  return originalLoad.call(this, request, parent, isMain)
}

// Plain fetch goes through the same router as expo/fetch: no network in a journey.
g.fetch = natives.routedFetch

afterEach(async () => {
  await teardownApp()
})
