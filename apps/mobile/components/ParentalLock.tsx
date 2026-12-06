import React, { useState } from 'react'
import {
  View, Text, TextInput, TouchableOpacity, Modal,
  StyleSheet, Alert, ActivityIndicator,
} from 'react-native'
import { db, supabaseConfigured } from '../lib/supabase'
import { useHousehold } from '../contexts/HouseholdContext'
import { logError } from '../lib/logger'

interface ParentalLockProps {
  visible: boolean
  /** Modal title — defaults to "Parental Lock" */
  title?: string
  onUnlock: () => void
  onCancel: () => void
}

/**
 * PIN entry modal for child-restricted actions.
 * Verifies against the household's parental_lock_pin_hash.
 */
export function ParentalLock({ visible, title: modalTitle = 'Parental Lock', onUnlock, onCancel }: ParentalLockProps) {
  const { household } = useHousehold()
  const [pin, setPin] = useState('')
  const [loading, setLoading] = useState(false)

  const handleSubmit = async () => {
    // Fail closed: with no backend the PIN cannot be verified, so nothing
    // unlocks. TODO(parental PIN task): replace with the local lib/pin.ts check.
    if (!supabaseConfigured) {
      setPin('')
      Alert.alert('PIN not available yet', 'Parental PIN checks are not available in this version.')
      return
    }
    if (pin.length < 4) {
      Alert.alert('Error', 'Please enter your PIN')
      return
    }

    if (!household?.id) {
      // Without a household there is nothing to verify against; the RPC would
      // be called with a null id and always report "Incorrect PIN".
      Alert.alert('Error', 'No household loaded. Try again in a moment.')
      return
    }

    setLoading(true)

    /*
     * The PIN is checked entirely server-side by `verify_parental_pin`
     * (SECURITY DEFINER, added in 00032). The hash and salt are never sent to
     * the device — the web app's client-side PBKDF2 comparison ships both to
     * the client, which a security audit flagged, and is deliberately not
     * replicated here.
     */
    try {
      const { data, error } = await db.rpc('verify_parental_pin', {
        p_household_id: household.id,
        p_pin: pin,
      })

      if (error) {
        // 'PT429' is raised by `verify_parental_pin` once this caller has been
        // locked out for too many wrong PINs; its message carries the wait, so
        // pass it through rather than telling them to "try again" immediately.
        if (error.code === 'PT429') {
          Alert.alert('Too many attempts', error.message)
          setPin('')
          return
        }
        // Distinguish "wrong PIN" from "verification is broken" — the previous
        // version reported a missing RPC as an incorrect PIN, which is how a
        // never-created function stayed invisible.
        logError('parental-lock', error, { householdId: household.id })
        Alert.alert('Error', 'Could not verify your PIN. Please try again.')
        setPin('')
        return
      }

      if (!data) {
        Alert.alert('Incorrect PIN', 'Please try again')
        setPin('')
        return
      }

      setPin('')
      onUnlock()
    } catch (err) {
      logError('parental-lock', err, { householdId: household.id })
      Alert.alert('Error', 'Failed to verify PIN')
    } finally {
      setLoading(false)
    }
  }

  return (
    <Modal visible={visible} transparent animationType="fade">
      <View style={styles.overlay}>
        <View style={styles.modal}>
          <Text style={styles.title} accessibilityRole="header">{modalTitle}</Text>
          {!supabaseConfigured ? (
            <Text style={styles.subtitle}>PIN not available yet</Text>
          ) : (
            <Text style={styles.subtitle}>Enter PIN to continue</Text>
          )}

          {supabaseConfigured ? (
          <TextInput
            style={styles.pinInput}
            value={pin}
            onChangeText={setPin}
            placeholder="Enter PIN"
            keyboardType="number-pad"
            secureTextEntry
            maxLength={6}
            autoFocus
            accessibilityLabel="Parental lock PIN"
            editable={!loading}
          />
          ) : null}

          <View style={styles.buttonRow}>
            <TouchableOpacity
              style={[styles.button, styles.cancelButton]}
              onPress={() => { setPin(''); onCancel() }}
              disabled={loading}
              accessibilityRole="button"
              accessibilityLabel="Cancel"
            >
              <Text style={styles.cancelText}>Cancel</Text>
            </TouchableOpacity>

            <TouchableOpacity
              style={[styles.button, styles.submitButton, !supabaseConfigured && styles.submitDisabled]}
              onPress={handleSubmit}
              disabled={loading || !supabaseConfigured}
              accessibilityRole="button"
              accessibilityLabel="Unlock"
            >
              {loading ? (
                <ActivityIndicator color="#fff" />
              ) : (
                <Text style={styles.submitText}>Unlock</Text>
              )}
            </TouchableOpacity>
          </View>
        </View>
      </View>
    </Modal>
  )
}

const styles = StyleSheet.create({
  overlay: { flex: 1, backgroundColor: 'rgba(0,0,0,0.5)', alignItems: 'center', justifyContent: 'center' },
  modal: { backgroundColor: '#fff', borderRadius: 16, padding: 24, width: '80%', maxWidth: 320, alignItems: 'center' },
  title: { fontSize: 20, fontWeight: 'bold', marginBottom: 4 },
  subtitle: { fontSize: 14, color: '#666', marginBottom: 20 },
  pinInput: {
    borderWidth: 1, borderColor: '#ddd', borderRadius: 8, padding: 12,
    fontSize: 24, textAlign: 'center', width: '100%', letterSpacing: 8,
    backgroundColor: '#fafafa',
  },
  buttonRow: { flexDirection: 'row', marginTop: 20, gap: 12 },
  button: { borderRadius: 8, padding: 12, minHeight: 44, minWidth: 100, alignItems: 'center', justifyContent: 'center' },
  cancelButton: { backgroundColor: '#f3f4f6' },
  cancelText: { color: '#666', fontSize: 16, fontWeight: '600' },
  submitButton: { backgroundColor: '#3B82F6' },
  submitDisabled: { opacity: 0.4 },
  submitText: { color: '#fff', fontSize: 16, fontWeight: '600' },
})
