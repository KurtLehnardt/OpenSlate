/**
 * Loading and saving the shared display setting (issue #366) in kv: this
 * device only, never synced (kv is never written to change_log) and not in
 * BACKUP_KV_KEYS, so a backup does not carry it and a restore keeps this
 * device's answer. The rules live in ./device-mode.
 */
import type { Driver } from './db/driver'
import { KV_KEYS, kvGet, kvRemove, kvSet } from './db/kv'
import { parseDeviceMode, resolveDeviceMode, type DeviceMode, type DeviceModeState } from './device-mode'

/**
 * The device's mode, migrating an existing install on first read: when
 * onboarding is complete and nothing is stored, the default for this kind of
 * device is written with the one-time notice flag, in one transaction (a
 * second reader racing it sees the stored value and writes nothing).
 */
export async function loadDeviceMode(d: Driver, opts: { isPad: boolean }): Promise<DeviceModeState> {
  return d.tx(async (t) => {
    const resolved = resolveDeviceMode({
      stored: await kvGet(t, KV_KEYS.deviceMode),
      noticeStored: await kvGet(t, KV_KEYS.deviceModeNotice),
      onboardingComplete: (await kvGet(t, KV_KEYS.onboardingComplete)) === '1',
      isPad: opts.isPad,
    })
    if (resolved.persist) {
      await kvSet(t, KV_KEYS.deviceMode, resolved.mode)
      await kvSet(t, KV_KEYS.deviceModeNotice, '1')
    }
    return { mode: resolved.mode, notice: resolved.notice }
  })
}

/**
 * The stored mode for a decision made at the moment of an action (a
 * completion's PIN rule), read fresh and never migrated: 'personal', the
 * stricter rule, while nothing is stored.
 */
export async function storedDeviceMode(d: Driver): Promise<DeviceMode> {
  return parseDeviceMode(await kvGet(d, KV_KEYS.deviceMode)) ?? 'personal'
}

/** Save a choice (onboarding, Settings or the notice): a chosen mode owes no notice. */
export async function saveDeviceMode(d: Driver, mode: DeviceMode): Promise<DeviceMode> {
  const valid = parseDeviceMode(mode)
  if (!valid) throw new Error(`Unknown device mode ${JSON.stringify(mode)}`)
  await d.tx(async (t) => {
    await kvSet(t, KV_KEYS.deviceMode, valid)
    await kvRemove(t, KV_KEYS.deviceModeNotice)
  })
  return valid
}

/** The notice was read ("OK"): the mode stays as it is. */
export async function acknowledgeDeviceModeNotice(d: Driver): Promise<void> {
  await kvRemove(d, KV_KEYS.deviceModeNotice)
}
