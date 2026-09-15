import { useEffect, useRef } from 'react'
import { Stack, useRouter } from 'expo-router'
import { StatusBar } from 'expo-status-bar'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { GestureHandlerRootView } from 'react-native-gesture-handler'
import { StyleSheet } from 'react-native'
import { AuthProvider } from '../contexts/AuthContext'
import { HouseholdProvider } from '../contexts/HouseholdContext'
import { ThemeProvider } from '../contexts/ThemeContext'
import { ForceUpdateModal } from '../components/ForceUpdateModal'
import { usePushRegistration } from '../hooks/usePushRegistration'
import { useNetworkSync } from '../hooks/useNetworkSync'
import { useRealtime } from '../hooks/useRealtime'
import { useAuthRedirect } from '../hooks/useAuthRedirect'
import { ErrorBoundary } from '../components/ErrorBoundary'
import { logWarn } from '../lib/logger'

// Lazy-load notifications to avoid crash in Expo Go on Android (SDK 53+)
let Notifications: typeof import('expo-notifications') | null = null
try {
  Notifications = require('expo-notifications')
  Notifications?.setNotificationHandler({
    // expo-notifications 0.32 (SDK 54) replaced `shouldShowAlert` with the
    // split `shouldShowBanner` / `shouldShowList` flags. Passing only the
    // deprecated field (behind an `as any`) meant foreground notifications
    // were never displayed.
    handleNotification: async () => ({
      shouldShowBanner: true,
      shouldShowList: true,
      shouldPlaySound: true,
      shouldSetBadge: false,
    }),
  })
} catch (err) {
  // expo-notifications unavailable (Expo Go on Android)
  logWarn('notifications', 'expo-notifications unavailable', {
    reason: err instanceof Error ? err.message : String(err),
  })
}

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 1000 * 60 * 5, // 5 minutes
      retry: 2,
    },
  },
})

export default function RootLayout() {
  return (
    <GestureHandlerRootView style={styles.container}>
      <QueryClientProvider client={queryClient}>
        <AuthProvider>
          <HouseholdProvider>
            <ThemeProvider>
              <RootLayoutInner />
            </ThemeProvider>
          </HouseholdProvider>
        </AuthProvider>
      </QueryClientProvider>
    </GestureHandlerRootView>
  )
}

/** Inner component so hooks can access Auth/Household providers */
function RootLayoutInner() {
  const router = useRouter()
  const notificationListener = useRef<{ remove(): void } | null>(null)
  const responseListener = useRef<{ remove(): void } | null>(null)

  // Route between auth / onboarding / the tab shell (needs Auth + Household)
  useAuthRedirect()

  // Register push token with server after auth is established
  usePushRegistration()

  // Flush offline queue when network is restored
  useNetworkSync()

  // Subscribe to Supabase Realtime for household data changes
  useRealtime()

  useEffect(() => {
    if (!Notifications) return

    // Listen for incoming notifications (foreground)
    notificationListener.current = Notifications.addNotificationReceivedListener(
      (_notification) => {
        // Notification received while app is open — no-op, the banner is shown
        // by the handler configured above.
      }
    )

    // Listen for notification taps (user interaction)
    responseListener.current = Notifications.addNotificationResponseReceivedListener(
      (response) => {
        const data = response.notification.request.content.data as Record<string, string> | undefined
        if (data?.url) {
          router.push(data.url as any)
        } else if (data?.eventId) {
          router.push(`/event/${data.eventId}` as any)
        }
      }
    )

    return () => {
      notificationListener.current?.remove()
      responseListener.current?.remove()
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
        <Stack.Screen name="(auth)" options={{ headerShown: false }} />
        <Stack.Screen name="auth/callback" options={{ headerShown: false }} />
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
          name="recipe/generate"
          options={{ presentation: 'modal', title: 'Generate Recipe' }}
        />
        <Stack.Screen name="rewards/index" options={{ title: 'Rewards' }} />
        <Stack.Screen name="devices/index" options={{ title: 'Devices' }} />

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
      <ForceUpdateModal />
    </ErrorBoundary>
  )
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
})
