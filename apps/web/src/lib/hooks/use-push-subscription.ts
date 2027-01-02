'use client'

import { useState, useEffect, useCallback } from 'react'

function urlBase64ToUint8Array(base64String: string): Uint8Array<ArrayBuffer> {
  const padding = '='.repeat((4 - (base64String.length % 4)) % 4)
  const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/')
  const rawData = window.atob(base64)
  const buffer = new ArrayBuffer(rawData.length)
  const outputArray = new Uint8Array(buffer)
  for (let i = 0; i < rawData.length; ++i) {
    outputArray[i] = rawData.charCodeAt(i)
  }
  return outputArray
}

interface UsePushSubscriptionOptions {
  /** Saves the subscription; resolves to false when the server did not take it. */
  onSubscribe?: (subscription: PushSubscription) => Promise<boolean>
  onUnsubscribe?: (endpoint: string) => Promise<void>
}

export function usePushSubscription(options: UsePushSubscriptionOptions = {}) {
  const [isSupported, setIsSupported] = useState(false)
  const [isSubscribed, setIsSubscribed] = useState(false)
  const [permission, setPermission] = useState<NotificationPermission>('default')
  const [loading, setLoading] = useState(false)

  useEffect(() => {
    const supported = 'PushManager' in window && 'serviceWorker' in navigator
    setIsSupported(supported)

    if (supported) {
      setPermission(Notification.permission)

      // Check for existing subscription
      navigator.serviceWorker.ready.then((registration) => {
        registration.pushManager.getSubscription().then((sub) => {
          setIsSubscribed(!!sub)
        })
      })
    }
  }, [])

  const subscribe = useCallback(async () => {
    if (!isSupported) return

    const vapidKey = process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY
    if (!vapidKey) {
      console.error('Push notifications not configured: NEXT_PUBLIC_VAPID_PUBLIC_KEY is missing')
      return
    }

    setLoading(true)
    try {
      const perm = await Notification.requestPermission()
      setPermission(perm)

      if (perm !== 'granted') {
        return
      }

      const registration = await navigator.serviceWorker.ready
      const subscription = await registration.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: urlBase64ToUint8Array(vapidKey),
      })

      // Not saved means no notifications: drop the browser's subscription too,
      // or the switch would show "on" again after a reload.
      let saved = false
      try {
        saved = options.onSubscribe ? await options.onSubscribe(subscription) : true
      } finally {
        if (!saved) await subscription.unsubscribe().catch(() => false)
        setIsSubscribed(saved)
      }
    } finally {
      setLoading(false)
    }
  }, [isSupported, options])

  const unsubscribe = useCallback(async () => {
    if (!isSupported) return

    setLoading(true)
    try {
      const registration = await navigator.serviceWorker.ready
      const subscription = await registration.pushManager.getSubscription()

      if (subscription) {
        const endpoint = subscription.endpoint
        await subscription.unsubscribe()

        if (options.onUnsubscribe) {
          await options.onUnsubscribe(endpoint)
        }
      }

      setIsSubscribed(false)
    } finally {
      setLoading(false)
    }
  }, [isSupported, options])

  return {
    isSupported,
    isSubscribed,
    permission,
    loading,
    subscribe,
    unsubscribe,
  }
}
