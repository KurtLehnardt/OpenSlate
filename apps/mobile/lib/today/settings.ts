/**
 * The Today screen's settings of this device (docs/specs/today-screen.md 6): kv 'today.device', a JSON object. A field
 * that is missing means "not chosen". Pure; lib/today/store.ts reads and writes them.
 */
export interface TodayDeviceSettings {
  /** Show the Today tab. */
  show?: boolean
}

export const TODAY_DEFAULTS: TodayDeviceSettings = {}

/** Each field is checked on its own, and a broken value counts as not chosen. */
export function parseTodaySettings(raw: string | null | undefined): TodayDeviceSettings {
  let stored: unknown = null
  try {
    stored = JSON.parse(raw ?? 'null')
  } catch {
    stored = null
  }
  const show = stored && typeof stored === 'object' ? (stored as { show?: unknown }).show : undefined
  return typeof show === 'boolean' ? { show } : TODAY_DEFAULTS
}

/** Whether the Today tab shows. For now it is offered on iPads only, and only to those who turn it on. */
export function showsToday(settings: TodayDeviceSettings, device: { isPad: boolean }): boolean {
  return device.isPad && settings.show === true
}
