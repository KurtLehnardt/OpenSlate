/**
 * Fakes for the native modules the app imports (and requires). Each one
 * reads and writes the current device (world.ts) at call time, so the same
 * module object serves every launch and the state outlives relaunch().
 *
 * They are deliberately plain: they answer like an iPad with nothing granted
 * and record what the app asked for. A journey changes the answers through
 * `app.natives` before or during the run.
 */
import React from 'react'
import { fakeFs } from './files'
import { joined, sized, TAGGED } from '../../lib/testing/jpegs'
import { addListener, world, type PermissionAnswer, type ScheduledNotification } from './world'

const permission = (state: PermissionAnswer) => ({
  status: state,
  granted: state === 'granted',
  canAskAgain: state === 'undetermined',
  expires: 'never' as const,
})

// ---- expo-secure-store: an in-memory Keychain -------------------------------------------------

export const secureStore = {
  WHEN_UNLOCKED: 0,
  AFTER_FIRST_UNLOCK: 1,
  ALWAYS: 2,
  WHEN_PASSCODE_SET_THIS_DEVICE_ONLY: 3,
  WHEN_UNLOCKED_THIS_DEVICE_ONLY: 4,
  AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY: 5,
  ALWAYS_THIS_DEVICE_ONLY: 6,
  isAvailableAsync: async () => true,
  getItemAsync: async (key: string) => world().keychain.get(key) ?? null,
  setItemAsync: async (key: string, value: string) => {
    if (typeof value !== 'string') throw new Error('expo-secure-store: value must be a string')
    world().keychain.set(key, value)
  },
  deleteItemAsync: async (key: string) => {
    world().keychain.delete(key)
  },
  getItem: (key: string) => world().keychain.get(key) ?? null,
  setItem: (key: string, value: string) => void world().keychain.set(key, value),
  canUseBiometricAuthentication: () => false,
}

// ---- expo-notifications ---------------------------------------------------------------------

export const notifications = {
  SchedulableTriggerInputTypes: { DATE: 'date', TIME_INTERVAL: 'timeInterval', DAILY: 'daily', WEEKLY: 'weekly', CALENDAR: 'calendar' },
  AndroidImportance: { DEFAULT: 3, HIGH: 4, MAX: 5 },
  getPermissionsAsync: async () => permission(world().notifications.permission),
  requestPermissionsAsync: async () => {
    const n = world().notifications
    n.requests++
    if (n.permission === 'undetermined') n.permission = n.answer
    return permission(n.permission)
  },
  setNotificationHandler: (handler: unknown) => {
    world().notifications.handlerSet = handler != null
  },
  setNotificationChannelAsync: async () => null,
  cancelAllScheduledNotificationsAsync: async () => {
    world().notifications.scheduled.clear()
  },
  cancelScheduledNotificationAsync: async (id: string) => {
    world().notifications.scheduled.delete(id)
  },
  getAllScheduledNotificationsAsync: async () => [...world().notifications.scheduled.values()],
  scheduleNotificationAsync: async (req: Omit<ScheduledNotification, 'identifier'> & { identifier?: string }) => {
    const n = world().notifications
    if (n.permission !== 'granted') throw new Error('Notifications are not allowed')
    const identifier = req.identifier ?? `n${n.scheduled.size + 1}`
    n.scheduled.set(identifier, { identifier, content: req.content, trigger: req.trigger })
    return identifier
  },
  addNotificationResponseReceivedListener: (fn: (r: unknown) => void) => ({ remove: addListener(world().notifications.responseListeners, fn) }),
  addNotificationReceivedListener: () => ({ remove: () => {} }),
  getLastNotificationResponse: () => world().notifications.lastResponse,
  getLastNotificationResponseAsync: async () => world().notifications.lastResponse,
  clearLastNotificationResponse: () => {
    world().notifications.lastResponse = null
  },
  clearLastNotificationResponseAsync: async () => {
    world().notifications.lastResponse = null
  },
}

// ---- expo-haptics, expo-keep-awake ------------------------------------------------------------

export const haptics = {
  NotificationFeedbackType: { Success: 'success', Warning: 'warning', Error: 'error' },
  ImpactFeedbackStyle: { Light: 'light', Medium: 'medium', Heavy: 'heavy', Soft: 'soft', Rigid: 'rigid' },
  notificationAsync: async (type: string = 'success') => void world().haptics.push(`notification:${type}`),
  impactAsync: async (style: string = 'medium') => void world().haptics.push(`impact:${style}`),
  selectionAsync: async () => void world().haptics.push('selection'),
}

export const keepAwake = {
  activateKeepAwakeAsync: async () => {
    world().keepAwake = true
  },
  activateKeepAwake: () => {
    world().keepAwake = true
  },
  deactivateKeepAwake: async () => {
    world().keepAwake = false
  },
  useKeepAwake: () => {},
}

// ---- expo-calendar (EventKit): no calendars, permission undetermined until asked ----------------

/** EventKit answers nothing without access. */
const granted = () => {
  const c = world().calendar
  if (c.permission !== 'granted') throw new Error('expo-calendar fake: no calendar access')
  return c
}

export const calendar = {
  EntityTypes: { EVENT: 'event', REMINDER: 'reminder' },
  Availability: { BUSY: 'busy', FREE: 'free', TENTATIVE: 'tentative', UNAVAILABLE: 'unavailable', NOT_SUPPORTED: 'notSupported' },
  CalendarType: { LOCAL: 'local', CALDAV: 'caldav', EXCHANGE: 'exchange', SUBSCRIBED: 'subscribed', BIRTHDAYS: 'birthdays' },
  SourceType: { LOCAL: 'local', CALDAV: 'caldav' },
  getCalendarPermissionsAsync: async () => permission(world().calendar.permission),
  requestCalendarPermissionsAsync: async () => {
    const c = world().calendar
    if (c.permission === 'undetermined') c.permission = c.answer
    return permission(c.permission)
  },
  getCalendarsAsync: async () => granted().calendars,
  getEventsAsync: async (calendarIds: string[], start: Date, end: Date) =>
    granted().events.filter((e) => calendarIds.includes(e.calendarId) && new Date(e.startDate) < end && new Date(e.endDate) > start),
  getEventAsync: async (id: string) => {
    const event = granted().events.find((e) => e.id === id)
    if (!event) throw new Error('expo-calendar fake: no such event')
    return event
  },
  /** A single event. A repeat and an alarm are not modelled. */
  createEventAsync: async (calendarId: string, details: { title: string; startDate: Date; endDate: Date; allDay?: boolean }) => {
    const { calendars, events } = granted()
    if (!calendars.some((c) => c.id === calendarId && c.allowsModifications)) throw new Error('expo-calendar fake: no such calendar to write to')
    const id = `ek-new-${events.length + 1}`
    events.push({ id, calendarId, title: details.title, startDate: details.startDate.toISOString(), endDate: details.endDate.toISOString(), allDay: details.allDay === true })
    return id
  },
  updateEventAsync: async () => {
    throw new Error('expo-calendar fake: updateEventAsync is not modelled')
  },
  deleteEventAsync: async () => {
    throw new Error('expo-calendar fake: deleteEventAsync is not modelled')
  },
}

// ---- expo-media-library (required lazily by lib/photos-library/native.ts) -----------------------

export const mediaLibrary = {
  getPermissionsAsync: async () => ({ ...permission(world().mediaLibrary.permission), accessPrivileges: 'none' }),
  requestPermissionsAsync: async () => {
    const m = world().mediaLibrary
    if (m.permission === 'undetermined') m.permission = m.answer
    return { ...permission(m.permission), accessPrivileges: m.permission === 'granted' ? 'all' : 'none' }
  },
  getAlbumsAsync: async () => [],
  getAssetsAsync: async () => ({ assets: [], endCursor: '', hasNextPage: false, totalCount: 0 }),
  getAssetInfoAsync: async () => null,
  presentPermissionsPickerAsync: async () => {},
  MediaType: { photo: 'photo', video: 'video', audio: 'audio', unknown: 'unknown' },
  SortBy: { creationTime: 'creationTime', modificationTime: 'modificationTime' },
}

// ---- pickers, auth, browser: cancelled unless a journey queues an answer --------------------------

const cancelled = { canceled: true, assets: null }
/** Puts the picker's copy in the caches, like iOS. */
const cacheCopy = (folder: string, name: string, text = '') => {
  const uri = `/cache/${folder}/${name}`
  fakeFs().dirs.add(`/cache/${folder}`)
  fakeFs().files.set(uri, text.length || 1)
  fakeFs().texts.set(uri, text)
  return uri
}

export const documentPicker = {
  getDocumentAsync: async () => {
    const file = world().pickers.documents.shift()
    if (!file) return cancelled
    return { canceled: false, assets: [{ uri: cacheCopy('DocumentPicker', file.name, file.text), name: file.name, size: file.text.length }] }
  },
}

/** A picture whose name begins with "huge" has more pixels than the app decodes. */
const sizeOfPicked = (name: string) => (name.startsWith('huge') ? { width: 20_000, height: 20_000 } : { width: 3000, height: 4000 })

const pickPhotos = async (from: 'library' | 'camera', options: Record<string, unknown> = {}) => {
  world().pickers.opened.push({ from, options })
  const names = world().pickers.photos.shift()
  if (names instanceof Error) throw names
  return names ? { canceled: false, assets: names.map((n) => ({ uri: cacheCopy('ImagePicker', n), ...sizeOfPicked(n) })) } : cancelled
}

export const imagePicker = {
  MediaTypeOptions: { All: 'All', Images: 'Images', Videos: 'Videos' },
  launchImageLibraryAsync: (options?: Record<string, unknown>) => pickPhotos('library', options),
  launchCameraAsync: (options?: Record<string, unknown>) => pickPhotos('camera', options),
  requestMediaLibraryPermissionsAsync: async () => permission('denied'),
  requestCameraPermissionsAsync: async () => permission(world().pickers.camera),
  getMediaLibraryPermissionsAsync: async () => permission('undetermined'),
}

/**
 * A photo as the manipulator opens it. What it saves is a JPEG with the place and the camera in it, which is worse than
 * what iOS writes: the app has to take them out. A picture whose name begins with "broken" cannot be opened.
 */
const manipulate = (uri: string) => {
  const from = fakeFs()
  world().manipulator.opened.push(uri)
  const broken = !from.files.has(uri) || uri.split('/').pop()!.startsWith('broken')
  let size = { width: 3000, height: 4000 }
  const image = () => {
    const { width, height } = size
    return {
      width,
      height,
      release: () => {},
      saveAsync: async () => {
        const saved = cacheCopy('ImageManipulator', `saved-${++savedPictures}.jpg`)
        // Bytes of 55 are codes of this picture, so a photo with up to 2 MB of them is still one.
        const picture = sized(width, height, TAGGED)
        const end = picture.length - 2
        const bytes = joined(picture.subarray(0, end), new Uint8Array(world().manipulator.padding).fill(0x55), picture.subarray(end))
        from.files.set(saved, bytes.length)
        from.bytes.set(saved, bytes)
        return { uri: saved, width, height }
      },
    }
  }
  return {
    resize: ({ width, height }: { width?: number; height?: number }) => {
      const k = width ? width / size.width : height! / size.height
      size = { width: Math.round(size.width * k), height: Math.round(size.height * k) }
    },
    renderAsync: async () => {
      await world().manipulator.wait
      if (broken) throw new Error('The picture cannot be opened')
      return image()
    },
    release: () => {},
  }
}
let savedPictures = 0

export const imageManipulator = {
  SaveFormat: { JPEG: 'jpeg', PNG: 'png', WEBP: 'webp' },
  ImageManipulator: { manipulate },
  manipulateAsync: async (uri: string) => ({ uri, width: 1, height: 1 }),
}

export const localAuthentication = {
  AuthenticationType: { FINGERPRINT: 1, FACIAL_RECOGNITION: 2, IRIS: 3 },
  SecurityLevel: { NONE: 0, SECRET: 1, BIOMETRIC_WEAK: 2, BIOMETRIC_STRONG: 3 },
  hasHardwareAsync: async () => false,
  isEnrolledAsync: async () => false,
  getEnrolledLevelAsync: async () => 0,
  supportedAuthenticationTypesAsync: async () => [],
  authenticateAsync: async () => ({ success: false, error: 'not_available' }),
}

export const webBrowser = {
  maybeCompleteAuthSession: () => ({ type: 'failed' }),
  openAuthSessionAsync: async () => ({ type: 'cancel' }),
  openBrowserAsync: async (url: string) => {
    world().openedUrls.push(url)
    return { type: 'opened' }
  },
  dismissBrowser: () => {},
  WebBrowserResultType: { CANCEL: 'cancel', DISMISS: 'dismiss', OPENED: 'opened', LOCKED: 'locked' },
}

// ---- expo, expo/fetch, expo-constants, expo-application, splash, status bar -------------------

/** A Response for a request no route answered; the leak guard fails the test on it. */
export async function routedFetch(input: unknown, init: { method?: string; headers?: Record<string, string>; body?: unknown } = {}): Promise<Response> {
  const url = typeof input === 'string' ? input : input instanceof URL ? input.href : String((input as { url?: string }).url)
  const method = (init.method ?? 'GET').toUpperCase()
  const w = world()
  w.fetchCalls.push({ url, method })
  for (const route of w.fetchRoutes) {
    const res = await route({ url, method, headers: init.headers ?? {}, body: init.body })
    if (res) return res
  }
  w.unroutedFetches.push(`${method} ${url}`)
  throw new TypeError(`integration harness: no fetch route for ${method} ${url} (add one with app.natives.fetchRoutes)`)
}

export const expoCore = {
  requireOptionalNativeModule: (name: string) => world().nativeModules[name] ?? null,
  requireNativeModule: (name: string) => {
    const m = world().nativeModules[name]
    if (!m) throw new Error(`Cannot find native module '${name}'`)
    return m
  },
  EventEmitter: class {
    addListener() {
      return { remove: () => {} }
    }
    removeAllListeners() {}
    emit() {}
  },
  NativeModule: class {},
  SharedObject: class {},
  registerRootComponent: () => {},
}

export const expoFetch = { fetch: routedFetch }

export const constants = {
  default: {
    expoConfig: { name: 'OpenSlate', slug: 'openslate', version: '1.0.0', ios: { buildNumber: '1', bundleIdentifier: 'com.openslate.app' }, android: { package: 'com.openslate.app' }, extra: {} },
    manifest: null,
    manifest2: null,
    executionEnvironment: 'standalone',
    appOwnership: null,
    platform: { ios: { model: 'iPad', userInterfaceIdiom: 'tablet' } },
  },
  ExecutionEnvironment: { Bare: 'bare', Standalone: 'standalone', StoreClient: 'storeClient' },
}

export const application = {
  applicationId: 'com.openslate.app',
  applicationName: 'OpenSlate',
  nativeApplicationVersion: '1.0.0',
  nativeBuildVersion: '1',
}

export const splashScreen = {
  preventAutoHideAsync: async () => true,
  hideAsync: async () => true,
  hide: () => {},
  setOptions: () => {},
}

export const statusBar = {
  StatusBar: () => null,
  setStatusBarHidden: () => {},
  setStatusBarStyle: () => {},
}

const noSqlite = () => {
  throw new Error("integration harness: expo-sqlite was used; the app's database is node:sqlite through lib/db/expo-driver")
}
export const expoSqlite = { openDatabaseAsync: noSqlite, openDatabaseSync: noSqlite, deleteDatabaseAsync: noSqlite, deleteDatabaseSync: noSqlite }

// ---- views: icons, safe area, gesture handler ----------------------------------------------------

const Icon = ({ name }: { name?: string }) => React.createElement('span', { 'data-icon': name, 'aria-hidden': 'true' })

export const vectorIcons = {
  Ionicons: Icon,
  MaterialCommunityIcons: Icon,
  MaterialIcons: Icon,
  FontAwesome: Icon,
  Feather: Icon,
}

type Insets = { top: number; bottom: number; left: number; right: number }
const insets = (): Insets => world().device.insets
const SafeAreaInsetsContext = React.createContext<Insets | null>(null)

export const safeArea = {
  SafeAreaInsetsContext,
  SafeAreaProvider: ({ children }: { children?: React.ReactNode }) => React.createElement(React.Fragment, null, children),
  SafeAreaView: ({ children, testID }: { children?: React.ReactNode; testID?: string }) =>
    React.createElement(SafeAreaInsetsContext.Provider, { value: insets() }, React.createElement('div', { 'data-safe-area': 'true', 'data-testid': testID }, children)),
  useSafeAreaInsets: () => React.useContext(SafeAreaInsetsContext) ?? insets(),
  useSafeAreaFrame: () => ({ x: 0, y: 0, width: world().device.width, height: world().device.height }),
  initialWindowMetrics: null,
}

/** Swipeable renders its row; the swipe actions stay closed (no gestures in the DOM). */
function Swipeable({ children, ref }: { children?: React.ReactNode; ref?: React.Ref<unknown> }) {
  React.useImperativeHandle(ref, () => ({ close: () => {}, openLeft: () => {}, openRight: () => {}, reset: () => {} }), [])
  return React.createElement('div', { 'data-swipeable': 'true' }, children)
}

export const gestureHandler = {
  GestureHandlerRootView: ({ children }: { children?: React.ReactNode }) => React.createElement('div', { 'data-gesture-root': 'true' }, children),
  Swipeable,
  GestureDetector: ({ children }: { children?: React.ReactNode }) => React.createElement(React.Fragment, null, children),
  Gesture: new Proxy({}, { get: () => () => new Proxy({}, { get: (_t, _k, self) => () => self }) }),
  State: { UNDETERMINED: 0, FAILED: 1, BEGAN: 2, CANCELLED: 3, ACTIVE: 4, END: 5 },
}
