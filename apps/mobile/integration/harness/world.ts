/**
 * The device one app runs on: everything the native modules would keep
 * (Keychain, scheduled notifications, the permission answers), what the app
 * asked the OS to do (haptics, alerts, opened URLs) and the window it is drawn
 * in. The fakes in natives.ts and rn.tsx read and write it at call time.
 *
 * It lives on globalThis, not in a module, so it survives `relaunch()`: that
 * resets the module graph (a cold start) but keeps the device, the way the
 * Keychain and the database file outlive the app process on iOS.
 */
import type { QueryClient } from '@tanstack/react-query'
import type { Driver } from '../../lib/db/driver'
import type { RecordingConnection } from './sql-recorder'

export type PermissionAnswer = 'granted' | 'denied' | 'undetermined'
/** What the app reads of a calendar and an event of the device (expo-calendar's Calendar and Event). A repeating event is not modelled. */
export interface NativeCalendar {
  id: string
  title: string
  color: string
  allowsModifications: boolean
  source: { id: string; name: string; type: string }
}
export interface NativeEvent {
  id: string
  calendarId: string
  title: string
  startDate: string
  endDate: string
  allDay: boolean
}

export type AppStateName = 'active' | 'background' | 'inactive'

export interface AlertButton {
  text?: string
  style?: string
  onPress?: (value?: string) => void
}

export interface AlertRecord {
  title: string
  message?: string
  buttons: AlertButton[]
  open: boolean
}

export interface ActionSheetRecord {
  options: { options: string[]; title?: string; message?: string; cancelButtonIndex?: number; destructiveButtonIndex?: number | number[] }
  callback: (index: number) => void
  open: boolean
}

export interface ScheduledNotification {
  identifier: string
  content: { title: string; body: string; data?: Record<string, unknown> }
  trigger: unknown
}

export interface DeviceSpec {
  /** 'ipad' (default: a 6th generation iPad in landscape, the wall display) or 'iphone'. */
  kind: 'ipad' | 'iphone'
  width: number
  height: number
  insets: { top: number; bottom: number; left: number; right: number }
  /** The system appearance (useColorScheme, Appearance). The device zone is the process zone, TZ in the config. */
  colorScheme: 'light' | 'dark'
}

export const DEVICES: Record<DeviceSpec['kind'], DeviceSpec> = {
  ipad: { kind: 'ipad', width: 1080, height: 810, insets: { top: 24, bottom: 20, left: 0, right: 0 }, colorScheme: 'light' },
  iphone: { kind: 'iphone', width: 393, height: 852, insets: { top: 59, bottom: 34, left: 0, right: 0 }, colorScheme: 'light' },
}

export interface FetchCall {
  url: string
  method: string
}

export type FetchRoute = (req: { url: string; method: string; headers: Record<string, string>; body?: unknown }) => Response | Promise<Response> | undefined

export interface World {
  device: DeviceSpec
  /** expo-secure-store: the Keychain. Kept across relaunch. */
  keychain: Map<string, string>
  notifications: {
    permission: PermissionAnswer
    /** What requestPermissionsAsync turns 'undetermined' into (the person's answer to the system prompt). */
    answer: 'granted' | 'denied'
    requests: number
    scheduled: Map<string, ScheduledNotification>
    handlerSet: boolean
    lastResponse: unknown
    responseListeners: Set<(r: unknown) => void>
  }
  /** EventKit: the device's calendars and their events. */
  calendar: { permission: PermissionAnswer; answer: 'granted' | 'denied'; calendars: NativeCalendar[]; events: NativeEvent[] }
  mediaLibrary: { permission: PermissionAnswer; answer: 'granted' | 'denied' }
  /**
   * What the system pickers answer, first in first out; with nothing queued they are cancelled. Each entry of `photos`
   * is one visit to the library or the camera: the names of the pictures, copied to Caches/ImagePicker as on iOS.
   */
  pickers: {
    photos: (string[] | Error)[]
    documents: { name: string; text: string }[]
    camera: 'granted' | 'denied'
    /** The options of each photo picker the app opened. */
    opened: { from: 'library' | 'camera'; options: Record<string, unknown> }[]
  }
  /** Drawing a picture again. `opened`: every picture that was opened for it. `wait`: a test holds it back. `padding`: bytes that each saved picture has more. */
  manipulator: { opened: string[]; wait: Promise<void> | null; padding: number }
  haptics: string[]
  keepAwake: boolean
  alerts: AlertRecord[]
  actionSheets: ActionSheetRecord[]
  announcements: string[]
  openedUrls: string[]
  shares: unknown[]
  scrolls: { method: string; args: unknown[] }[]
  appState: { current: AppStateName; listeners: Set<(s: AppStateName) => void> }
  reduceMotion: boolean
  /** VoiceOver is on. */
  screenReader: boolean
  /** `announcementFinished`: told at once, unless a test takes the listeners out to stay in the middle of a sentence. */
  announcementListeners: Set<(e: { announcement: string; success: boolean }) => void>
  /** Linking's 'url' listeners: app.openLink() tells them. */
  linkListeners: Set<(e: { url: string }) => void>
  /** Native modules found by requireOptionalNativeModule. Empty: no household sync module (a build without it). */
  nativeModules: Record<string, unknown>
  /** Routes for fetch and expo/fetch. A request no route answers fails the test. */
  fetchRoutes: FetchRoute[]
  fetchCalls: FetchCall[]
  unroutedFetches: string[]
  /** Windows-size listeners (Dimensions, useWindowDimensions). */
  windowListeners: Set<() => void>
  /**
   * Where each AppState, window and notification-response listener was added (its stack), so the
   * leak guard can name a component that never removed one.
   */
  listenerOrigins: Map<unknown, string>
  /** Native modules the app required that no fake answers (the leak guard fails on them). */
  unmappedRequires: string[]
  /** The database file the app opens (expo-sqlite stands in as node:sqlite on this file). */
  dbPath: string
  dbDir: string
  /** Drivers the app opened, closed at relaunch and teardown. */
  drivers: Set<Driver & { close(): void }>
  /** The running app's database connection, which can record the SQL it runs (integration/dataflow/). Null until it opens one. */
  sql: RecordingConnection | null
  /** Every QueryClient the app created (app/_layout.tsx makes one per launch). */
  queryClients: QueryClient[]
}

const KEY = Symbol.for('openslate.integration.world')
type Holder = { [KEY]?: World }

export function createWorld(device: DeviceSpec, dbDir: string, dbPath: string): World {
  return {
    device,
    keychain: new Map(),
    notifications: {
      permission: 'undetermined',
      answer: 'denied',
      requests: 0,
      scheduled: new Map(),
      handlerSet: false,
      lastResponse: null,
      responseListeners: new Set(),
    },
    calendar: { permission: 'undetermined', answer: 'denied', calendars: [], events: [] },
    mediaLibrary: { permission: 'undetermined', answer: 'denied' },
    pickers: { photos: [], documents: [], camera: 'denied', opened: [] },
    manipulator: { opened: [], wait: null, padding: 0 },
    haptics: [],
    keepAwake: false,
    alerts: [],
    actionSheets: [],
    announcements: [],
    openedUrls: [],
    shares: [],
    scrolls: [],
    appState: { current: 'active', listeners: new Set() },
    reduceMotion: false,
    screenReader: false,
    announcementListeners: new Set(),
    linkListeners: new Set(),
    nativeModules: {},
    fetchRoutes: [],
    fetchCalls: [],
    unroutedFetches: [],
    windowListeners: new Set(),
    listenerOrigins: new Map(),
    unmappedRequires: [],
    dbDir,
    dbPath,
    drivers: new Set(),
    sql: null,
    queryClients: [],
  }
}

let fallback: World | null = null

/**
 * The current device. Before renderApp() (module evaluation in setup) a
 * throwaway default answers, so reading Platform.OS at import time works.
 */
export function world(): World {
  const w = (globalThis as Holder)[KEY]
  if (w) return w
  fallback ??= createWorld(DEVICES.ipad, '', ':memory:')
  return fallback
}

export function hasWorld(): boolean {
  return (globalThis as Holder)[KEY] !== undefined
}

/** Add a native listener and remember where it was added. Returns the remover. */
export function addListener<T>(set: Set<T>, fn: T): () => void {
  set.add(fn)
  world().listenerOrigins.set(fn, new Error().stack ?? '')
  return () => {
    set.delete(fn)
  }
}

export function setWorld(w: World | null): void {
  if (w) (globalThis as Holder)[KEY] = w
  else delete (globalThis as Holder)[KEY]
}
