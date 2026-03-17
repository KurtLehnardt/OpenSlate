'use client'

import { useState, useEffect, useCallback, useRef } from 'react'

interface UseSleepModeReturn {
  isSleepTime: boolean
  sleepStart: string
  sleepEnd: string
  manualWake: boolean
  dismiss: () => void
}

function timeStringToMinutes(time: string): number {
  const [h, m] = time.split(':').map(Number)
  return h * 60 + m
}

function currentMinutesInTimezone(timezone: string): number {
  const now = new Date()
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: timezone,
    hour: 'numeric',
    minute: 'numeric',
    hour12: false,
  }).formatToParts(now)

  const hour = parseInt(parts.find((p) => p.type === 'hour')?.value ?? '0', 10)
  const minute = parseInt(parts.find((p) => p.type === 'minute')?.value ?? '0', 10)
  return hour * 60 + minute
}

function isInSleepWindow(nowMin: number, startMin: number, endMin: number): boolean {
  if (startMin === endMin) return false
  // Overnight window (e.g. 21:00 -> 06:00)
  if (startMin > endMin) {
    return nowMin >= startMin || nowMin < endMin
  }
  // Same-day window (e.g. 13:00 -> 15:00)
  return nowMin >= startMin && nowMin < endMin
}

export function useSleepMode(
  sleepStart: string | null,
  sleepEnd: string | null,
  timezone: string
): UseSleepModeReturn {
  const start = sleepStart ?? ''
  const end = sleepEnd ?? ''
  const enabled = start !== '' && end !== ''

  const [isSleepTime, setIsSleepTime] = useState(false)
  const [manualWake, setManualWake] = useState(false)
  const lastSleepCheck = useRef(false)

  const check = useCallback(() => {
    if (!enabled) {
      setIsSleepTime(false)
      return
    }
    const nowMin = currentMinutesInTimezone(timezone)
    const startMin = timeStringToMinutes(start)
    const endMin = timeStringToMinutes(end)
    const sleeping = isInSleepWindow(nowMin, startMin, endMin)

    // If we transitioned from not-sleep to sleep, reset manualWake
    if (sleeping && !lastSleepCheck.current) {
      setManualWake(false)
    }
    lastSleepCheck.current = sleeping
    setIsSleepTime(sleeping)
  }, [enabled, start, end, timezone])

  useEffect(() => {
    check()
    const interval = setInterval(check, 30_000)
    return () => clearInterval(interval)
  }, [check])

  const dismiss = useCallback(() => {
    setManualWake(true)
  }, [])

  const shouldShow = isSleepTime && !manualWake

  return {
    isSleepTime: shouldShow,
    sleepStart: start,
    sleepEnd: end,
    manualWake,
    dismiss,
  }
}
