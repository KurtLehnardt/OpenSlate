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
import { ErrorBoundary } from '../components/ErrorBoundary'

// Lazy-load notifications to avoid crash in Expo Go on Android (SDK 53+)
let Notifications: typeof import('expo-notifications') | null = null
try {
  Notifications = require('expo-notifications')
  Notifications?.setNotificationHandler({
    handleNotification: async () => ({
      shouldShowAlert: true,
      shouldPlaySound: true,
      shouldSetBadge: false,
    } as any),
  })
} catch {
  // expo-notifications unavailable (Expo Go on Android)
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
      <Stack>
        <Stack.Screen name="(tabs)" options={{ headerShown: false }} />
        <Stack.Screen name="(auth)" options={{ headerShown: false }} />
        <Stack.Screen
          name="event/[id]"
          options={{ presentation: 'modal', title: 'Event' }}
        />
        <Stack.Screen
          name="task/[id]"
          options={{ presentation: 'modal', title: 'Task' }}
        />
      </Stack>
      <StatusBar style="auto" />
      <ForceUpdateModal />
    </ErrorBoundary>
  )
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
})
