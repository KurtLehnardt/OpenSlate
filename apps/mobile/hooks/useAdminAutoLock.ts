import { useEffect, useRef } from 'react'
import { AppState } from 'react-native'
import { useHousehold } from '../contexts/HouseholdContext'
import { getDb } from '../lib/db/client'
import { KV_KEYS, kvSet } from '../lib/db/kv'
import { clearCurrentMemberId } from '../lib/household/current-member'
import { logError } from '../lib/logger'
import { checkpointLockout, hasPinOrUnknown, initLockout } from '../lib/pin'
import { ADMIN_AUTO_LOCK_MS, isAdminMember, shouldAutoLock } from '../lib/pin-guard'

const mono = () => (typeof performance !== 'undefined' ? performance.now() : Date.now())

/**
 * Admin auto-lock (lib/pin-guard.ts shouldAutoLock): when a PIN is set and an
 * admin is the current member, coming back after ADMIN_AUTO_LOCK_MS or more
 * in the background forgets the current member, so the household falls back
 * to a non-admin (or the member picker). Time away is the larger of the
 * wall-clock and monotonic measurements.
 *
 * Also: saves kv backgrounded_at on every trip to the background, which the
 * cold-start check (lib/household/current-member.ts coldStartKeepsAdmin) uses
 * when the app is killed and relaunched; saves PIN lockout progress
 * (checkpointLockout); and starts any persisted lockout's countdown at launch
 * (initLockout).
 */
export function useAdminAutoLock(thresholdMs = ADMIN_AUTO_LOCK_MS): void {
  const { currentMember } = useHousehold()
  const memberRef = useRef(currentMember)
  useEffect(() => {
    memberRef.current = currentMember
  }, [currentMember])

  useEffect(() => {
    void initLockout()
  }, [])

  useEffect(() => {
    let away: { wall: number; mono: number } | null = null
    const sub = AppState.addEventListener('change', (state) => {
      if (state === 'background') {
        if (!away) away = { wall: Date.now(), mono: mono() }
        void checkpointLockout()
        void getDb()
          .then((d) => kvSet(d, KV_KEYS.backgroundedAt, new Date().toISOString()))
          .catch((err) => logError('auto-lock', err, { step: 'backgrounded-at' }))
        return
      }
      if (state !== 'active' || !away) return
      const awayMs = Math.max(Date.now() - away.wall, mono() - away.mono)
      away = null
      void (async () => {
        const pinSet = await hasPinOrUnknown()
        if (!shouldAutoLock({ pinSet, isAdmin: isAdminMember(memberRef.current), awayMs, thresholdMs })) return
        await clearCurrentMemberId(await getDb())
      })().catch((err) => logError('auto-lock', err))
    })
    return () => sub.remove()
  }, [thresholdMs])
}
