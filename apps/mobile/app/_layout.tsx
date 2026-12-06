import { useEffect } from 'react'
import { Stack, useRouter } from 'expo-router'
import { StatusBar } from 'expo-status-bar'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { GestureHandlerRootView } from 'react-native-gesture-handler'
import { StyleSheet } from 'react-native'
import { HouseholdProvider } from '../contexts/HouseholdContext'
import { ThemeProvider } from '../contexts/ThemeContext'
import { useFirstRunGate } from '../hooks/useFirstRunGate'
import { useLocalInvalidation } from '../hooks/useLocalInvalidation'
import { useNotificationScheduler } from '../hooks/useNotificationScheduler'
import { ErrorBoundary } from '../components/ErrorBoundary'
import { logWarn } from '../lib/logger'
import { watchDeviceTimeZone } from '../lib/wallclock'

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
        {/*
          TODO(parental PIN task): pass canSwitchMember (lib/pin.ts) so switching
          to an admin profile asks for the PIN. Left unset: switching is open.
        */}
        <HouseholdProvider canSwitchMember={undefined}>
          <ThemeProvider>
            <RootLayoutInner />
          </ThemeProvider>
        </HouseholdProvider>
      </QueryClientProvider>
    </GestureHandlerRootView>
  )
}

/** Inner component so hooks can use the QueryClient and Household providers. */
function RootLayoutInner() {
  const router = useRouter()

  // Route between the Retry screen, the first-run wizard and the tab shell.
  useFirstRunGate()

  // Turn db bus events into TanStack Query invalidations. HouseholdContext
  // subscribes to the bus itself, so no onHouseholdChange here.
  useLocalInvalidation()

  // Keep the OS's pending local notifications in step with the database
  // (also installs the single foreground notification handler).
  useNotificationScheduler()

  useEffect(() => {
    if (!Notifications) return

    // Notification taps: the planner puts a route in data.url (events also
    // carry eventId).
    const responseListener = Notifications.addNotificationResponseReceivedListener((response) => {
      const data = response.notification.request.content.data as Record<string, string> | undefined
      if (data?.url) {
        router.push(data.url as never)
      } else if (data?.eventId) {
        router.push(`/event/${data.eventId}` as never)
      }
    })

    return () => {
      responseListener.remove()
    }
  }, [router])

  return (
    <ErrorBoundary>
      {/*
        Every route needs an explicit entry. Unregistered routes fall back to a
        default header showing the raw route name ("settings/appearance") above
        the screen's own in-body title.
      */}
      <Stack>
        <Stack.Screen name="index" options={{ headerShown: false }} />
        <Stack.Screen name="(tabs)" options={{ headerShown: false }} />
        <Stack.Screen name="onboarding/index" options={{ headerShown: false }} />

        <Stack.Screen
          name="event/[id]"
          options={{ presentation: 'modal', title: 'Event' }}
        />
        <Stack.Screen
          name="task/[id]"
          options={{ presentation: 'modal', title: 'Task' }}
        />

        <Stack.Screen name="list/[id]" options={{ title: 'List' }} />
        <Stack.Screen name="recipe/[id]" options={{ title: 'Recipe' }} />
        <Stack.Screen
          name="recipe/new"
          options={{ presentation: 'modal', title: 'New Recipe' }}
        />
        <Stack.Screen name="rewards/index" options={{ title: 'Rewards' }} />

        <Stack.Screen name="settings/profile" options={{ title: 'Profile' }} />
        <Stack.Screen name="settings/household" options={{ title: 'Household' }} />
        <Stack.Screen name="settings/notifications" options={{ title: 'Notifications' }} />
        <Stack.Screen name="settings/appearance" options={{ title: 'Appearance' }} />
        <Stack.Screen name="settings/about" options={{ title: 'About' }} />
      </Stack>
      {/*
        Pinned dark (dark glyphs) rather than "auto": every screen paints an
        opaque light background while DARK_MODE_ENABLED is false in
        theme/useAppTheme.ts. "auto" reads the *OS* color scheme, not the JS
        palette, so on a dark-mode device it paints white glyphs onto a light
        page and the status bar becomes unreadable.
        REVERT TO style="auto" WHEN DARK_MODE_ENABLED FLIPS TO TRUE.
      */}
      <StatusBar style="dark" />
    </ErrorBoundary>
  )
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
})
