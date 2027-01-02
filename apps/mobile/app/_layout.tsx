import { useEffect, useRef, useState } from 'react'
import { Stack, useRouter } from 'expo-router'
import { StatusBar } from 'expo-status-bar'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { GestureHandlerRootView } from 'react-native-gesture-handler'
import { StyleSheet } from 'react-native'
import { HouseholdProvider, useHousehold } from '../contexts/HouseholdContext'
import { ThemeProvider } from '../contexts/ThemeContext'
import { useFirstRunGate } from '../hooks/useFirstRunGate'
import { useHouseholdDayRollover } from '../hooks/useHouseholdDayRollover'
import { useIcsAutoRefresh } from '../hooks/useIcsAutoRefresh'
import { useWeatherAutoRefresh } from '../hooks/useWeather'
import { useLocalInvalidation } from '../hooks/useLocalInvalidation'
import { useNotificationScheduler } from '../hooks/useNotificationScheduler'
import { useAlexa } from '../hooks/useAlexa'
import { useSharedItems } from '../hooks/useSharedItems'
import { useWidgetSnapshot } from '../hooks/useWidgetSnapshot'
import { usePinLifecycle } from '../hooks/usePinLifecycle'
import { linkArrived } from '../hooks/useReturnHome'
import { useRewardImageSweep } from '../hooks/useRewardImageSweep'
import { useHouseholdSyncStart } from '../hooks/useHouseholdSync'
import { useHouseholdJoinPrompt } from '../hooks/useHouseholdSyncFlags'
import { ErrorBoundary } from '../components/ErrorBoundary'
import { PinPromptHost } from '../components/PinPromptHost'
import { EventToChangeForm } from '../components/commands/EventToChangeForm'
import { HouseholdJoinHost } from '../components/sync/HouseholdJoinHost'
import { ScreensaverProvider } from '../components/display/ScreensaverProvider'
import { TextSizeProvider } from '../components/ui/TextSizeProvider'
import { presentation } from '../lib/screensaver/presented'
import { sleepControl } from '../lib/screensaver/sleep-control'
import { MemberPickerSheet } from '../components/household/MemberPickerSheet'
import { needsMemberPicker } from '../lib/household/current-member'
import { logError, logWarn } from '../lib/logger'
import { useAppTheme } from '../theme'
import { createTapRouter } from '../lib/notifications/tap-route'
import { decideShellRoute } from '../lib/shell/route'
import { watchDeviceTimeZone } from '../lib/wallclock'
import { startupWatchdog } from '../lib/startup/watchdog'
import { categoryScreenTitle } from '../lib/settings/menu'

// Refresh the cached device timezone whenever the app returns to the
// foreground (idempotent; deviceTimeZone() may already have started it).
watchDeviceTimeZone()

// Lazy-load notifications to avoid a crash where the native module is missing
// (Expo Go on Android). Only the tap listener lives here: the foreground
// presentation handler is installed by useNotificationScheduler (one place).
let Notifications: typeof import('expo-notifications') | null = null
try {
  Notifications = require('expo-notifications')
} catch (err) {
  logWarn('notifications', 'expo-notifications unavailable', {
    reason: err instanceof Error ? err.message : String(err),
  })
}

// All data is local (SQLite). Queries never wait for a network, and they stay
// fresh until the db bus says otherwise: useLocalInvalidation invalidates the
// keys that read each changed table, so a time-based refetch would only redo
// identical reads.
const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      networkMode: 'always',
      staleTime: Infinity,
      retry: 1,
    },
    mutations: {
      networkMode: 'always',
    },
  },
})

export default function RootLayout() {
  return (
    <GestureHandlerRootView style={styles.container}>
      <QueryClientProvider client={queryClient}>
        {/* No switch guard: switching profiles never asks for the PIN (issue #96). */}
        {/* Text size and spacing (#255): around everything that draws text, Modals included. */}
        <TextSizeProvider>
          <HouseholdProvider>
            <ThemeProvider>
              <RootLayoutInner />
            </ThemeProvider>
          </HouseholdProvider>
        </TextSizeProvider>
      </QueryClientProvider>
    </GestureHandlerRootView>
  )
}

// One router for both the cold-start response and the listener, so a tap is
// routed once even when both deliver it.
const routeTap = createTapRouter()

/** Inner component so hooks can use the QueryClient and Household providers. */
function RootLayoutInner() {
  const router = useRouter()
  const { isDark, colors } = useAppTheme()
  const { household, members, memberChosen, onboardingComplete, loading, error } = useHousehold()
  const shellRoute = decideShellRoute({ loading, error, hasHousehold: !!household, onboardingComplete })
  const ready = shellRoute === 'ready'

  // The theme and the household have loaded (or failed, which shows the Retry screen): startup is done.
  useEffect(() => {
    if (!loading) startupWatchdog.reachedFirstScreen()
  }, [loading])

  // The app opens on the last used profile (or the first member). Ask who is
  // using the iPad only when no profile was ever chosen and there are several
  // (lib/household/current-member.ts needsMemberPicker). Closing the picker
  // keeps the default; it does not come back in this session.
  const needsMember = ready && needsMemberPicker(memberChosen, members.length)
  const [pickerDismissed, setPickerDismissed] = useState(false)

  // Delete reward pictures nothing refers to (once per launch, in the background).
  useRewardImageSweep(ready)

  // Lockout countdown and the admin unlock window follow the app lifecycle.
  usePinLifecycle()

  // Route between the Retry screen, the first-run wizard and the tab shell.
  useFirstRunGate()

  // Turn db bus events into TanStack Query invalidations. HouseholdContext
  // subscribes to the bus itself, so no onHouseholdChange here.
  useLocalInvalidation()

  // Keep the OS's pending local notifications in step with the database
  // (also installs the single foreground notification handler).
  useNotificationScheduler()

  // Keep the file of the Home Screen widgets in step with the household. Only in a build made with OPENSLATE_WIDGETS=1;
  // in any other build this does nothing at all.
  useWidgetSnapshot()

  // Groceries, dinner and chores with Alexa (issue #554): only in a build with a server for it, and only once a parent
  // connected it. Otherwise nothing is sent.
  useAlexa()

  // Open what was shared to OpenSlate from another app in its import screen. Only in a build made with OPENSLATE_SHARE=1;
  // in any other build this does nothing at all, and the notice is always null.
  const sharedItemsNotice = useSharedItems(ready)

  // Refetch "done today" data at household midnight (idle until ready).
  useHouseholdDayRollover()

  // Keep subscribed calendars current while the app is open (no background tasks).
  useIcsAutoRefresh(ready)

  // Keep the weather forecast current while the app is open and weather is on (no background tasks).
  useWeatherAutoRefresh(ready)

  // Household sync (issue #244): only in a build made with OPENSLATE_ICLOUD_SYNC=1, and it calls
  // iCloud only once a person turned it on or asked for it (an invitation, the
  // household in their iCloud). In any other build this does nothing at all. It starts on the
  // welcome screen too, so a tapped household invitation reaches a fresh install
  // (docs/specs/household-sync.md 7.4; HouseholdJoinHost below).
  useHouseholdSyncStart(ready || shellRoute === 'onboarding')
  // The join sheet is up (an invitation to answer, or "Who are you?"): the profile picker waits.
  const joinPrompt = useHouseholdJoinPrompt()

  const readyRef = useRef(ready)
  useEffect(() => {
    readyRef.current = ready
  }, [ready])

  // Notification taps while running: the planner puts a route in data.url
  // (events also carry eventId). A tap delivered before the shell is ready
  // is left to the cold-start effect below (it is still the last response).
  useEffect(() => {
    if (!Notifications) return
    const responseListener = Notifications.addNotificationResponseReceivedListener((response) => {
      if (!readyRef.current) return
      const target = routeTap(response)
      // Someone tapped a notification: if the screen is dark for the night, wake it as a tap on it would.
      sleepControl.wake()
      // A deep link can open a modal route, which iOS refuses while the screensaver overlay is up: that
      // request takes the overlay down first and navigates after it is gone.
      if (!target) return
      linkArrived()
      presentation.requestPresent(() => router.push(target as never))
    })
    return () => {
      responseListener.remove()
    }
  }, [router])

  // Cold start: the tap that launched the app. Routed once, after the shell
  // is ready (before that the first-run gate owns navigation), then cleared
  // so a later remount does not replay it.
  const coldStartHandled = useRef(false)
  useEffect(() => {
    if (!ready || coldStartHandled.current || !Notifications) return
    coldStartHandled.current = true
    try {
      const target = routeTap(Notifications.getLastNotificationResponse())
      Notifications.clearLastNotificationResponse()
      // The app was opened by a notification tap: wake the dark screen like a tap on it (it would be dark again in 3 s).
      if (target) {
        sleepControl.wake()
        linkArrived()
        presentation.requestPresent(() => router.push(target as never))
      }
    } catch (err) {
      logError('notifications', err, { step: 'cold-start-response' })
    }
  }, [ready, router])

  return (
    <ErrorBoundary>
      {/* Listens for touches at the root (idle detection) and draws the screensaver over everything below. */}
      <ScreensaverProvider>
        {/*
          Every route needs an explicit entry. Unregistered routes fall back to a
          default header showing the raw route name ("settings/appearance") above
          the screen's own in-body title.
        */}
        <Stack
          screenOptions={{
            headerBackButtonDisplayMode: 'minimal',
            headerStyle: { backgroundColor: colors.surface },
            headerTintColor: colors.textPrimary,
            headerTitleStyle: { color: colors.textPrimary },
            contentStyle: { backgroundColor: colors.background },
          }}
        >
          <Stack.Screen name="index" options={{ headerShown: false }} />
          <Stack.Screen name="(tabs)" options={{ headerShown: false, title: 'OpenSlate' }} />
          <Stack.Screen name="onboarding/index" options={{ headerShown: false }} />

          <Stack.Screen
            name="event/[id]"
            options={{ presentation: 'modal', title: 'Event' }}
          />
          <Stack.Screen name="event/import" options={{ title: 'Import events' }} />
          <Stack.Screen
            name="event/external"
            options={{ title: 'Calendar event' }}
          />
          <Stack.Screen
            name="task/[id]"
            options={{ presentation: 'modal', title: 'Task' }}
          />

          <Stack.Screen name="list/[id]" options={{ title: 'List' }} />
          <Stack.Screen name="recipe/index" options={{ title: 'All recipes' }} />
          <Stack.Screen name="recipe/ideas" options={{ title: 'What can I make?' }} />
          <Stack.Screen name="recipe/starter" options={{ title: 'Starter recipes' }} />
          <Stack.Screen name="recipe/[id]" options={{ title: 'Recipe' }} />
          <Stack.Screen name="recipe/import" options={{ title: 'Paste recipe' }} />
          <Stack.Screen name="recipe/import-list" options={{ title: 'Choose recipes' }} />
          <Stack.Screen
            name="recipe/new"
            options={{ presentation: 'modal', title: 'New Recipe' }}
          />
          <Stack.Screen name="pantry/index" options={{ title: 'Pantry' }} />
          <Stack.Screen name="pantry/[id]" options={{ title: 'Edit item' }} />
          <Stack.Screen name="rewards/index" options={{ title: 'Rewards' }} />
          <Stack.Screen name="photos/index" options={{ title: 'Photos' }} />
          <Stack.Screen name="photos/[albumId]" options={{ title: 'Album' }} />

          <Stack.Screen
            name="settings/menu/[category]"
            options={({ route }) => ({ title: categoryScreenTitle(route.params) })}
          />
          <Stack.Screen name="settings/profile" options={{ title: 'Profile' }} />
          <Stack.Screen name="settings/household" options={{ title: 'Household' }} />
          <Stack.Screen name="settings/notifications" options={{ title: 'Notifications' }} />
          <Stack.Screen name="settings/appearance" options={{ title: 'Appearance' }} />
          <Stack.Screen name="settings/screensaver" options={{ title: 'Screensaver' }} />
          <Stack.Screen name="settings/screensaver-albums" options={{ title: 'Albums from Photos' }} />
          <Stack.Screen name="settings/sleep" options={{ title: 'Sleep mode' }} />
          <Stack.Screen name="settings/shared-display" options={{ title: 'Shared display' }} />
          <Stack.Screen name="settings/guided-access" options={{ title: 'Guided Access' }} />
          <Stack.Screen name="settings/today" options={{ title: 'Today screen' }} />
          <Stack.Screen name="settings/routines" options={{ title: 'Routines' }} />
          <Stack.Screen name="settings/calendars" options={{ title: 'Calendars' }} />
          <Stack.Screen name="settings/calendar-subscriptions" options={{ title: 'Calendar subscriptions' }} />
          <Stack.Screen name="settings/alexa" options={{ title: 'Alexa' }} />
          <Stack.Screen name="settings/calendar-subscription" options={{ title: 'Calendar' }} />
          <Stack.Screen name="settings/about" options={{ title: 'About' }} />
          <Stack.Screen name="settings/report-issue" options={{ title: 'Report an issue' }} />
          <Stack.Screen name="settings/security" options={{ title: 'Security PIN' }} />
          <Stack.Screen name="settings/data" options={{ title: 'Backup & Restore' }} />
          <Stack.Screen name="settings/sharing" options={{ title: 'Household sharing' }} />
          <Stack.Screen name="settings/meal-planning" options={{ title: 'Meal planning' }} />
          <Stack.Screen name="settings/meal-categories" options={{ title: 'Meal categories' }} />
          <Stack.Screen name="settings/recipe-ideas" options={{ title: 'Recipe ideas' }} />
          <Stack.Screen name="settings/siri" options={{ title: 'Siri' }} />
          <Stack.Screen name="settings/weather" options={{ title: 'Weather' }} />
          <Stack.Screen name="settings/labs" options={{ title: 'Labs' }} />
          <Stack.Screen name="settings/grocery" options={{ title: 'Grocery store' }} />
          <Stack.Screen name="settings/ai" options={{ title: 'AI with your own key' }} />
          <Stack.Screen name="grocery/kroger-send" options={{ title: 'Send to Kroger' }} />
        </Stack>
        {/* Something shared from another app waits for a good moment. */}
        {sharedItemsNotice}
        {/* Glyphs follow the chosen theme (not the OS scheme: a light theme on a dark-mode device needs dark glyphs). */}
        <StatusBar style={isDark ? 'light' : 'dark'} />
        <MemberPickerSheet visible={needsMember && !pickerDismissed && !joinPrompt.open} onClose={() => setPickerDismissed(true)} />
        {/* A household invitation (tapped or pasted): the join question, then "Who are you?" (household sync, phase 4). */}
        <HouseholdJoinHost />
        {/* "Change it" to Siri, or Change on the card of an event that waits. */}
        <EventToChangeForm ready={ready} />
        {/* The one PIN modal requestPin() opens (admin areas and actions, lib/pin-guard.ts). */}
        <PinPromptHost />
      </ScreensaverProvider>
    </ErrorBoundary>
  )
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
})
