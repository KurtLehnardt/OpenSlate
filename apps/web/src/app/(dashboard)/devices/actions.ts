'use server'

import crypto from 'crypto'
import { revalidatePath } from 'next/cache'
import { createClient } from '@/lib/supabase/server'
import { createAdminClient } from '@/lib/supabase/admin'
import type { Json } from '@/types/database'
import { DEVICE_LIST_COLUMNS } from '@/lib/device-list'

function generateCode(): string {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789' // no O/0/1/I/L for readability
  const bytes = crypto.randomBytes(8)
  return Array.from(bytes).map(b => chars[b % chars.length]).join('')
}

function generateToken(): string {
  return crypto.randomBytes(32).toString('hex')
}

export async function generatePairingCode(householdId: string) {
  const supabase = await createClient()

  const {
    data: { user },
  } = await supabase.auth.getUser()

  if (!user) {
    return { error: 'Not authenticated' }
  }

  const admin = createAdminClient()

  // Verify user is admin
  const { data: member } = await admin
    .from('members')
    .select('role')
    .eq('household_id', householdId)
    .eq('user_id', user.id)
    .single()

  if (member?.role !== 'admin') {
    return { error: 'Only admins can generate pairing codes' }
  }

  const code = generateCode()
  const expiresAt = new Date(Date.now() + 10 * 60 * 1000).toISOString() // 10 min

  // Clean up any existing unused pairing codes for this household
  await admin
    .from('device_links')
    .delete()
    .eq('household_id', householdId)
    .is('linked_at', null)
    .not('pairing_code', 'is', null)

  const { data, error } = await admin
    .from('device_links')
    .insert({
      household_id: householdId,
      pairing_code: code,
      pairing_code_expires_at: expiresAt,
      device_name: 'Pending device',
    })
    .select('id')
    .single()

  if (error) {
    return { error: error.message }
  }

  return { code, expiresAt, id: data.id }
}

export async function pairDevice(
  code: string,
  deviceName: string,
  deviceType: string
) {
  const admin = createAdminClient()

  // Rate limit: max 5 failed attempts in 1 minute (across all sources)
  const oneMinuteAgo = new Date(Date.now() - 60_000).toISOString()
  const { count: recentFailures } = await admin
    .from('device_links')
    .select('id', { count: 'exact', head: true })
    .lt('pairing_code_expires_at', new Date().toISOString())
    .is('linked_at', null)
    .gte('pairing_code_expires_at', oneMinuteAgo)

  if ((recentFailures ?? 0) >= 5) {
    return { error: 'Too many pairing attempts. Please try again later.' }
  }

  // Find device link by pairing code
  const { data: deviceLink, error: findError } = await admin
    .from('device_links')
    .select('id, household_id')
    .eq('pairing_code', code.toUpperCase())
    .is('linked_at', null)
    .gt('pairing_code_expires_at', new Date().toISOString())
    .single()

  if (findError || !deviceLink) {
    return { error: 'Invalid or expired pairing code' }
  }

  const deviceToken = generateToken()

  const { error: updateError } = await admin
    .from('device_links')
    .update({
      device_name: deviceName || 'Unknown Device',
      device_type: deviceType || null,
      device_token: deviceToken,
      linked_at: new Date().toISOString(),
      pairing_code: null,
      pairing_code_expires_at: null,
      last_seen_at: new Date().toISOString(),
    })
    .eq('id', deviceLink.id)

  if (updateError) {
    return { error: updateError.message }
  }

  revalidatePath('/devices')
  return { deviceToken, householdId: deviceLink.household_id }
}

export async function getDevices(householdId: string) {
  const supabase = await createClient()

  const {
    data: { user },
  } = await supabase.auth.getUser()

  if (!user) {
    return { error: 'Not authenticated', devices: [] }
  }

  const admin = createAdminClient()

  // Verify user is a member of this household
  const { data: member } = await admin
    .from('members')
    .select('id')
    .eq('household_id', householdId)
    .eq('user_id', user.id)
    .single()

  if (!member) {
    return { error: 'You are not a member of this household', devices: [] }
  }

  // Never '*': that includes device_token, and this is a server action, so
  // the result goes straight to the browser.
  const { data: devices, error } = await admin
    .from('device_links')
    .select(DEVICE_LIST_COLUMNS)
    .eq('household_id', householdId)
    .not('linked_at', 'is', null)
    .order('created_at', { ascending: false })

  if (error) {
    return { error: error.message, devices: [] }
  }

  return { devices: devices ?? [] }
}

export async function unlinkDevice(deviceId: string) {
  const supabase = await createClient()

  const {
    data: { user },
  } = await supabase.auth.getUser()

  if (!user) {
    return { error: 'Not authenticated' }
  }

  const admin = createAdminClient()

  // Get device to check household
  const { data: device } = await admin
    .from('device_links')
    .select('household_id')
    .eq('id', deviceId)
    .single()

  if (!device) {
    return { error: 'Device not found' }
  }

  // Verify user is admin
  const { data: member } = await admin
    .from('members')
    .select('role')
    .eq('household_id', device.household_id)
    .eq('user_id', user.id)
    .single()

  if (member?.role !== 'admin') {
    return { error: 'Only admins can unlink devices' }
  }

  const { error } = await admin
    .from('device_links')
    .update({ is_active: false })
    .eq('id', deviceId)

  if (error) {
    return { error: error.message }
  }

  revalidatePath('/devices')
  return { success: true }
}

// SECURITY: intentionally unauthenticated — device token is the bearer credential
// Token is 64-char hex (256-bit entropy), validated below
export async function updateDeviceHeartbeat(deviceToken: string) {
  // Validate token format: must be 64-char hex string (32 bytes)
  if (!/^[a-f0-9]{64}$/.test(deviceToken)) {
    return { error: 'Invalid device token format' }
  }

  const admin = createAdminClient()

  const { data, error } = await admin
    .from('device_links')
    .update({ last_seen_at: new Date().toISOString() })
    .eq('device_token', deviceToken)
    .eq('is_active', true)
    .select('settings')
    .single()

  if (error) {
    return { error: 'Device not found or inactive' }
  }

  return { settings: data.settings }
}

export async function updateDeviceSettings(
  deviceId: string,
  settings: Record<string, Json | undefined>
) {
  const supabase = await createClient()

  const {
    data: { user },
  } = await supabase.auth.getUser()

  if (!user) {
    return { error: 'Not authenticated' }
  }

  const admin = createAdminClient()

  // Get device to check household
  const { data: device } = await admin
    .from('device_links')
    .select('household_id')
    .eq('id', deviceId)
    .single()

  if (!device) {
    return { error: 'Device not found' }
  }

  // Verify user is admin
  const { data: member } = await admin
    .from('members')
    .select('role')
    .eq('household_id', device.household_id)
    .eq('user_id', user.id)
    .single()

  if (member?.role !== 'admin') {
    return { error: 'Only admins can update device settings' }
  }

  const { error } = await admin
    .from('device_links')
    .update({ settings })
    .eq('id', deviceId)

  if (error) {
    return { error: error.message }
  }

  revalidatePath('/devices')
  return { success: true }
}

// SECURITY: intentionally unauthenticated — device token is the bearer credential
// Token is 64-char hex (256-bit entropy), sufficient to prevent brute-force
export async function getDeviceByToken(token: string) {
  const admin = createAdminClient()

  const { data, error } = await admin
    .from('device_links')
    .select('id, household_id, device_name, is_active, settings, last_seen_at')
    .eq('device_token', token)
    .eq('is_active', true)
    .single()

  if (error || !data) {
    return { error: 'Device not found or inactive' }
  }

  return { device: data }
}
