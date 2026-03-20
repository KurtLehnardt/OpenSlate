import React, { useState } from 'react'
import {
  View, Text, TextInput, TouchableOpacity, Modal,
  StyleSheet, Alert, ActivityIndicator,
} from 'react-native'
import { supabase } from '../lib/supabase'
import { useHousehold } from '../contexts/HouseholdContext'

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
    if (pin.length < 4) {
      Alert.alert('Error', 'Please enter your PIN')
      return
    }

    setLoading(true)

    // In a real implementation, you'd hash the PIN client-side
    // and compare with the stored hash. For now, we call an RPC.
    // This is a simplified version.
    try {
      // Compare PIN hash (simplified — in production, hash client-side with salt)
      const { data, error } = await supabase.rpc('verify_parental_pin', {
        p_household_id: household?.id,
        p_pin: pin,
      })

      if (error || !data) {
        Alert.alert('Incorrect PIN', 'Please try again')
        setPin('')
      } else {
        onUnlock()
        setPin('')
      }
    } catch {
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
          <Text style={styles.subtitle}>Enter PIN to continue</Text>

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
              style={[styles.button, styles.submitButton]}
              onPress={handleSubmit}
              disabled={loading}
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
  submitText: { color: '#fff', fontSize: 16, fontWeight: '600' },
})
