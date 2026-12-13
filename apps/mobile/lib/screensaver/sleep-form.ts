/**
 * What the sleep mode settings screen needs that is not React: editing one
 * half of an 'HH:mm' value, toggling a weekday without emptying the list, and
 * the one-line summary of the window. Pure, so it is tested.
 */
import { crossesMidnight, hasSleepWindow, parseHHmm, toHHmm, type SleepSettings } from './sleep-window'

/** Minute choices in the pickers. */
export const SLEEP_MINUTE_STEPS = [0, 15, 30, 45] as const

export const WEEKDAY_LABELS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'] as const

/**
 * Shown under the switch. Plain sentences: what sleep mode does, what it cannot do (Auto-Lock decides when the
 * screen really turns off, and iOS does not turn it back on), how a tap wakes it, and what it does to notifications.
 */
export const SLEEP_HINT_TEXT =
  'Between bedtime and wake time the screen goes dark and the iPad is no longer held awake. The screen turns off only when iOS Auto-Lock is not set to Never. If you use Guided Access, set its Display Auto-Lock to a time as well, or the screen stays lit behind the dark overlay. iOS does not turn the screen back on by itself at wake time: touch the iPad. A tap wakes it until nobody has touched it for the screensaver\'s Start after time. Notifications that would arrive during this window wait until it ends, unless Notification settings have their own quiet hours.'

/** 'HH:mm' split into its hour and minute (a bad value reads as 00:00). */
export function splitTimeOfDay(value: string): { hour: number; minute: number } {
  const total = parseHHmm(value) ?? 0
  return { hour: Math.floor(total / 60), minute: total % 60 }
}

/** `value` with its hour and/or minute replaced. */
export function setTimeOfDay(value: string, part: { hour?: number; minute?: number }): string {
  const cur = splitTimeOfDay(value)
  return toHHmm((part.hour ?? cur.hour) * 60 + (part.minute ?? cur.minute))
}

/** `days` with `day` added or removed; the last remaining day cannot be removed (no days would mean "every day"). */
export function toggleWeekday(days: readonly number[], day: number): number[] {
  if (days.includes(day)) return days.length === 1 ? [...days] : days.filter((d) => d !== day)
  return [...days, day].sort((a, b) => a - b)
}

/** One line for the screen. `format` is the time-format hook's formatHHmm, so the 12/24-hour setting applies. */
export function describeSleepWindow(settings: Pick<SleepSettings, 'bedtime' | 'wakeTime'>, format: (hhmm: string) => string): string {
  if (!hasSleepWindow(settings)) return 'Bedtime and wake time are the same, so sleep mode stays off.'
  const from = format(settings.bedtime)
  const to = format(settings.wakeTime)
  return crossesMidnight(settings) ? `Dark overnight, from ${from} to ${to} the next day.` : `Dark from ${from} to ${to}.`
}
