/**
 * Loading and saving the shared display setting (issue #366) in kv: this
 * device only, never synced (kv is never written to change_log) and not in
 * BACKUP_KV_KEYS, so a backup does not carry it and a restore keeps this
 * device's answer. The rules live in ./device-mode.
 */
import type { Driver } from './db/driver'
import { KV_KEYS, kvGet, kvRemove, kvSet } from './db/kv'
import { parseDeviceMode, resolveDeviceMode, type DeviceMode, type DeviceModeState } from './device-mode'

const resolveFrom = async (d: Driver, isPad: boolean) =>
  resolveDeviceMode({
    stored: await kvGet(d, KV_KEYS.deviceMode),
    noticeStored: await kvGet(d, KV_KEYS.deviceModeNotice),
    onboardingComplete: (await kvGet(d, KV_KEYS.onboardingComplete)) === '1',
    isPad,
  })

/**
 * The device's mode, migrating an existing install on first read: when
 * onboarding is complete and nothing is stored, the default for this kind of
 * device is written with the one-time notice flag. Reads first, outside any
 * transaction (every kv change re-reads this); only when the default must be
 * written does it open a write transaction, which reads again so a second
 * reader racing it sees the stored value and writes nothing.
 */
export async function loadDeviceMode(d: Driver, opts: { isPad: boolean }): Promise<DeviceModeState> {
  const first = await resolveFrom(d, opts.isPad)
  if (!first.persist) return { mode: first.mode, notice: first.notice }
  return d.tx(async (t) => {
    const resolved = await resolveFrom(t, opts.isPad)
    if (resolved.persist) {
      await kvSet(t, KV_KEYS.deviceMode, resolved.mode)
      await kvSet(t, KV_KEYS.deviceModeNotice, '1')
    }
    return { mode: resolved.mode, notice: resolved.notice }
  })
}

/**
 * What the device is right now, read only: a stored choice, else the default
 * for this kind of device (an existing iPad that has not been migrated yet is
 * a shared display). For who counts as "yourself" (selfMemberId).
 */
export async function effectiveDeviceMode(d: Driver, opts: { isPad: boolean }): Promise<DeviceMode> {
  return (await resolveFrom(d, opts.isPad)).mode
}

/**
 * The stored mode for a decision made at the moment of an action (a
 * completion's or a star value's PIN rule), read fresh and never migrated:
 * 'personal' while nothing is stored. That is the stricter rule for
 * completions and the looser one for star values, which only a shared display
 * gates; the Tasks screen's first read (loadDeviceMode) has stored the mode of
 * an existing install by then.
 */
export async function storedDeviceMode(d: Driver): Promise<DeviceMode> {
  return parseDeviceMode(await kvGet(d, KV_KEYS.deviceMode)) ?? 'personal'
}

/** Save a choice (onboarding, Settings or the notice): a chosen mode owes no notice. */
export async function saveDeviceMode(d: Driver, mode: DeviceMode): Promise<DeviceMode> {
  const valid = parseDeviceMode(mode)
  if (!valid) throw new Error(`Unknown device mode ${JSON.stringify(mode)}`)
  await d.tx(async (t) => {
    // Becoming a shared display: a profile tapped while the device was one person's was not chosen for the wall
    // (issue #498).
    if (valid === 'shared' && (await kvGet(t, KV_KEYS.deviceMode)) !== 'shared') await kvRemove(t, KV_KEYS.tappedMemberId)
    await kvSet(t, KV_KEYS.deviceMode, valid)
    await kvRemove(t, KV_KEYS.deviceModeNotice)
  })
  return valid
}

/** The notice was read ("OK"): the mode stays as it is. */
export async function acknowledgeDeviceModeNotice(d: Driver): Promise<void> {
  await kvRemove(d, KV_KEYS.deviceModeNotice)
}
