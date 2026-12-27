/**
 * Display sleep mode (#174): what the screen does right now, as pure
 * functions over the schedule (./sleep-window) and a temporary wake. No
 * React, no timers of its own: the hook asks for a decision and sets ONE
 * timer for the instant the decision names.
 *
 * TEMPORARY WAKE. A tap on the dark screen wakes it, and it stays awake until
 * the device has been idle for the screensaver's idle time (the existing
 * "Start after" setting, `wakeMs`). Every touch while it is awake pushes the
 * end out again, and the keyboard being up counts as activity. Only a wake
 * that is already running is extended: a touch never wakes a sleeping screen
 * by itself (the overlay covers the app, so the only touch that reaches it is
 * the one that dismisses it). A wake that ends further away than the longest
 * idle time (the wall clock was set back) counts as over.
 */
import { isInSleepWindow, nextSleepBoundary, type SleepSettings } from './sleep-window'

/** The longest idle time the screensaver offers (lib/screensaver/settings.ts), in ms: the most a wake can last. */
export const MAX_WAKE_MS = 30 * 60_000

/** How long a wake lasts after the last touch: the screensaver's idle time. */
export function wakeMsFor(idleMinutes: number): number {
  return Math.min(MAX_WAKE_MS, Math.max(60_000, Math.round(idleMinutes) * 60_000))
}

/** The longest delay setTimeout accepts (a signed 32-bit number of ms, about 24.8 days). */
export const MAX_TIMER_MS = 2_147_483_647

export interface SleepInput {
  now: number
  settings: SleepSettings
  tz: string
  /** When the current temporary wake ends (epoch ms), or null when there is none. */
  wokenUntil: number | null
}

export interface SleepDecision {
  /** The schedule says it is night. */
  inWindow: boolean
  /** A temporary wake is running. */
  woken: boolean
  /** The dark overlay should be up: night, and nobody woke it. */
  asleep: boolean
  /** The next instant this decision can change (the wake time, a bedtime, or the end of a temporary wake), or null. */
  nextCheckAt: number | null
}

/** Whether a temporary wake that ends at `wokenUntil` is still running at `now`. */
export function isWoken(wokenUntil: number | null, now: number): boolean {
  return wokenUntil !== null && now < wokenUntil && wokenUntil - now <= MAX_WAKE_MS
}

export function decideSleep({ now, settings, tz, wokenUntil }: SleepInput): SleepDecision {
  const inWindow = isInSleepWindow(now, settings, tz)
  const woken = inWindow && isWoken(wokenUntil, now)
  const boundary = nextSleepBoundary(now, settings, tz)
  const nextCheckAt = woken && wokenUntil !== null ? (boundary === null ? wokenUntil : Math.min(boundary, wokenUntil)) : boundary
  return { inWindow, woken, asleep: inWindow && !woken, nextCheckAt }
}

/** The end of a temporary wake started by a tap at `now`. */
export function wakeFromTap(now: number, wakeMs: number): number {
  return now + wakeMs
}

/** The end of the wake after a touch at `now`: pushed out when one is running, otherwise unchanged. */
export function wakeAfterTouch(wokenUntil: number | null, now: number, wakeMs: number): number | null {
  return isWoken(wokenUntil, now) ? now + wakeMs : wokenUntil
}

/**
 * When a wake runs out while something keeps the device busy (the keyboard is up), it starts a fresh idle
 * period instead of ending. A wake that ended long ago (a previous night) is left alone.
 */
export function renewWakeIfBusy(wokenUntil: number | null, now: number, wakeMs: number, busy: boolean): number | null {
  if (!busy || wokenUntil === null || now < wokenUntil || now - wokenUntil >= wakeMs) return wokenUntil
  return now + wakeMs
}

/** How long to wait for `nextCheckAt`: never negative, never past what setTimeout accepts. null: no timer needed. */
export function timerDelay(nextCheckAt: number | null, now: number): number | null {
  if (nextCheckAt === null) return null
  return Math.min(MAX_TIMER_MS, Math.max(0, nextCheckAt - now))
}

/**
 * Whether to hold the screen on: the one decision in the app, applied by hooks/useIdle.ts alone. Two things ask
 * for it. The idle machine (lib/screensaver/idle.ts), while the screensaver is on, the app is up and nothing is
 * presented. And "Keep the screen on" (Settings > Display, #180), while the app is not in the background,
 * whatever is presented and with or without the screensaver. While the sleep overlay is up neither holds it, or
 * iOS Auto-Lock could never turn the screen off; during a temporary wake and outside the window nothing changes.
 */
export function keepAwakeDecision(o: {
  idleKeepAwake: boolean
  keepScreenOn: boolean
  inBackground: boolean
  asleep: boolean
}): boolean {
  return !o.asleep && (o.idleKeepAwake || (o.keepScreenOn && !o.inBackground))
}

/** How the dim clock moves to its next place: glide, or with Reduce Motion fade out, jump, fade in (opacity only). */
export function sleepClockMotion(reduceMotion: boolean): 'glide' | 'fade' {
  return reduceMotion ? 'fade' : 'glide'
}

/** Opacity of the dim clock: bright enough to read in the dark, too dim to light the room. */
export const SLEEP_CLOCK_OPACITY = 0.28

/** How long the dim clock takes to fade out or in when Reduce Motion is on. */
export const SLEEP_CLOCK_FADE_MS = 1500

/** The text VoiceOver reads for the dark screen; `wakeText` is the wake time already formatted for the household. */
export function sleepLabel(wakeText: string): string {
  return `Sleep mode. The screen is dark until ${wakeText}.`
}

export const SLEEP_HINT = 'Double tap to wake the screen.'
