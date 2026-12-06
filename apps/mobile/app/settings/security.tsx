import React, { useCallback, useEffect, useState } from 'react'
import {
  View, Text, TextInput, TouchableOpacity, StyleSheet, ScrollView, ActivityIndicator,
} from 'react-native'
import { Stack } from 'expo-router'
import { ScreenContainer } from '../../components/layout/ScreenContainer'
import { useAppTheme, MIN_TAP_TARGET } from '../../theme'
import { isDeviceAuthAvailable, type DeviceAuthFailure } from '../../lib/auth/biometric'
import {
  authorizePinReset, changePin, hasPin, isPinOk, isValidPin, removePin, setPin, verifyPin,
  type VerifyResult,
} from '../../lib/pin'
import { logError } from '../../lib/logger'

type Notice = { tone: 'error' | 'ok'; text: string } | null

function describeFailure(r: Exclude<VerifyResult, { ok: true }>): string {
  if ('locked' in r) {
    const mins = Math.max(1, Math.ceil((r.unlockAtMs - Date.now()) / 60_000))
    return `Too many wrong PINs. Try again in about ${mins} minute${mins === 1 ? '' : 's'}.`
  }
  return `Current PIN is incorrect. ${r.attemptsLeft} ${r.attemptsLeft === 1 ? 'try' : 'tries'} left before a lockout.`
}

function describeDeviceAuth(reason: DeviceAuthFailure): Notice {
  switch (reason) {
    case 'cancelled': return null
    case 'unavailable': return { tone: 'error', text: 'This iPad has no passcode. Set one in Settings to reset the PIN.' }
    case 'lockout': return { tone: 'error', text: 'Device authentication is locked. Unlock the iPad with its passcode first.' }
    default: return { tone: 'error', text: 'Device authentication failed. Please try again.' }
  }
}

/** Set, change or remove the on-device parental PIN. */
export default function SecuritySettingsScreen() {
  const { accent, colors } = useAppTheme()
  const [pinSet, setPinSet] = useState<boolean | null>(null)
  const [current, setCurrent] = useState('')
  const [next, setNext] = useState('')
  const [confirm, setConfirm] = useState('')
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState<Notice>(null)

  const refresh = useCallback(async () => {
    try {
      setPinSet(await hasPin())
    } catch (err) {
      logError('security-settings', err, { step: 'has-pin' })
      setPinSet(true)
    }
  }, [])

  useEffect(() => { refresh() }, [refresh])

  const clearFields = () => { setCurrent(''); setNext(''); setConfirm('') }

  const validateNew = (): boolean => {
    if (!isValidPin(next)) {
      setNotice({ tone: 'error', text: 'The new PIN must be 4 to 6 digits.' })
      return false
    }
    if (next !== confirm) {
      setNotice({ tone: 'error', text: 'The new PINs do not match.' })
      return false
    }
    return true
  }

  const run = async (step: string, fn: () => Promise<void>) => {
    setBusy(true)
    setNotice(null)
    try {
      await fn()
    } catch (err) {
      logError('security-settings', err, { step })
      setNotice({ tone: 'error', text: 'Something went wrong. Please try again.' })
    } finally {
      setBusy(false)
      await refresh()
    }
  }

  /**
   * First PIN. When the iPad has a passcode, the device owner confirms first,
   * so a child cannot claim the PIN on a device restored without one.
   */
  const onSetFirst = () => {
    if (!validateNew()) return
    run('set', async () => {
      if (await isDeviceAuthAvailable()) {
        const grant = await authorizePinReset('Confirm it is you to set a parental PIN')
        if (!grant.ok) { setNotice(describeDeviceAuth(grant.reason)); return }
        await grant.setNewPin(next)
      } else {
        await setPin(next)
      }
      clearFields()
      setNotice({ tone: 'ok', text: 'Parental PIN set.' })
    })
  }

  const onChange = () => {
    if (!validateNew()) return
    run('change', async () => {
      const r = await changePin(current, next)
      if (!isPinOk(r)) { setCurrent(''); setNotice({ tone: 'error', text: describeFailure(r) }); return }
      clearFields()
      setNotice({ tone: 'ok', text: 'Parental PIN changed.' })
    })
  }

  const onRemove = () => {
    run('remove', async () => {
      const r = await verifyPin(current)
      if (!isPinOk(r)) { setCurrent(''); setNotice({ tone: 'error', text: describeFailure(r) }); return }
      await removePin()
      clearFields()
      setNotice({ tone: 'ok', text: 'Parental PIN removed. Parent-only actions are no longer protected.' })
    })
  }

  const onForgot = () => {
    if (!validateNew()) return
    run('reset', async () => {
      const grant = await authorizePinReset('Reset your parental PIN')
      if (!grant.ok) { setNotice(describeDeviceAuth(grant.reason)); return }
      await grant.setNewPin(next)
      clearFields()
      setNotice({ tone: 'ok', text: 'Parental PIN reset.' })
    })
  }

  const inputStyle = [styles.input, { borderColor: colors.borderInput, backgroundColor: colors.surface, color: colors.textPrimary }]
  const pinInput = (label: string, value: string, onChange: (v: string) => void) => (
    <View style={styles.field}>
      <Text style={[styles.label, { color: colors.textSecondary }]}>{label}</Text>
      <TextInput
        style={inputStyle}
        value={value}
        onChangeText={(v) => onChange(v.replace(/\D/g, '').slice(0, 6))}
        keyboardType="number-pad"
        secureTextEntry
        maxLength={6}
        textContentType="oneTimeCode"
        autoComplete="off"
        editable={!busy}
        accessibilityLabel={label}
      />
    </View>
  )

  const button = (label: string, onPress: () => void, kind: 'primary' | 'danger' | 'link' = 'primary') => (
    <TouchableOpacity
      style={[
        styles.button,
        kind === 'primary' && { backgroundColor: accent },
        kind === 'danger' && { backgroundColor: colors.dangerLight },
        busy && styles.disabled,
      ]}
      onPress={onPress}
      disabled={busy}
      accessibilityRole="button"
      accessibilityLabel={label}
    >
      <Text
        style={[
          styles.buttonText,
          { color: kind === 'primary' ? colors.textOnAccent : kind === 'danger' ? colors.danger : accent },
        ]}
      >
        {label}
      </Text>
    </TouchableOpacity>
  )

  return (
    <ScreenContainer variant="form">
      <Stack.Screen options={{ title: 'Parental PIN' }} />
      <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
        <Text style={[styles.heading, { color: colors.textPrimary }]} accessibilityRole="header">Parental PIN</Text>
        <Text style={[styles.body, { color: colors.textSecondary }]}>
          The PIN protects parent-only actions on this iPad. It is stored only on this device, in the iOS
          Keychain, and is not included in backups: after restoring to a new iPad, set it again.
        </Text>

        {pinSet == null ? (
          <ActivityIndicator style={styles.spinner} color={accent} />
        ) : (
          <View style={[styles.card, { backgroundColor: colors.surface, borderColor: colors.border }]}>
            {pinSet && pinInput('Current PIN', current, setCurrent)}
            {pinInput(pinSet ? 'New PIN (4-6 digits)' : 'PIN (4-6 digits)', next, setNext)}
            {pinInput(pinSet ? 'Confirm new PIN' : 'Confirm PIN', confirm, setConfirm)}

            {notice ? (
              <Text
                style={[styles.notice, { color: notice.tone === 'error' ? colors.danger : colors.success }]}
                accessibilityLiveRegion="polite"
              >
                {notice.text}
              </Text>
            ) : null}

            {busy && <ActivityIndicator style={styles.spinner} color={accent} />}

            <View style={styles.actions}>
              {pinSet ? (
                <>
                  {button('Change PIN', onChange)}
                  {button('Remove PIN', onRemove, 'danger')}
                </>
              ) : (
                button('Set PIN', onSetFirst)
              )}
            </View>

            {pinSet && (
              <>
                <Text style={[styles.hint, { color: colors.textTertiary }]}>
                  Forgot the current PIN? Enter a new PIN above, then confirm with Touch ID or the iPad passcode.
                </Text>
                {button('Reset with Touch ID or passcode', onForgot, 'link')}
              </>
            )}
          </View>
        )}
      </ScrollView>
    </ScreenContainer>
  )
}

const styles = StyleSheet.create({
  content: { paddingVertical: 24, gap: 12 },
  heading: { fontSize: 22, fontWeight: '700' },
  body: { fontSize: 14, lineHeight: 20 },
  spinner: { marginVertical: 12 },
  card: { borderRadius: 12, borderWidth: 1, padding: 16, gap: 12 },
  field: { gap: 4 },
  label: { fontSize: 13, fontWeight: '600' },
  input: { borderWidth: 1, borderRadius: 8, padding: 12, fontSize: 20, letterSpacing: 6, minHeight: MIN_TAP_TARGET },
  notice: { fontSize: 14 },
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: 12 },
  button: { borderRadius: 8, paddingVertical: 12, paddingHorizontal: 16, minHeight: MIN_TAP_TARGET, alignItems: 'center', justifyContent: 'center' },
  buttonText: { fontSize: 16, fontWeight: '600' },
  disabled: { opacity: 0.5 },
  hint: { fontSize: 13 },
})
