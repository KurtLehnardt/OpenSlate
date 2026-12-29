import React, { useMemo, useState } from 'react'
import { StyleSheet, TouchableOpacity, View } from 'react-native'
import type { OwnAddress } from '../../lib/ai/address'
import { MIN_TAP_TARGET, useAppTheme, type Palette } from '../../theme'
import { Text, TextInput } from '../ui/Text'

/**
 * The address of the family's own AI service. It only takes what is typed: `lib/ai/address.ts` decides whether it can be
 * used, and the screen says why not.
 */
export function OwnAddressField({ saved, disabled, onSave, onRemove }: { saved: OwnAddress | null; disabled?: boolean; onSave: (typed: string) => void; onRemove: () => void }) {
  const { accent, colors } = useAppTheme()
  const styles = useMemo(() => makeStyles(colors), [colors])
  const [typed, setTyped] = useState(saved?.base ?? '')
  const unchanged = typed.trim() === (saved?.base ?? '')
  const off = !!disabled || unchanged
  return (
    <View style={styles.group}>
      <Text style={styles.hint}>Copy the base address from the documentation of the service. It often ends in /v1. A computer at home can have an address with http://.</Text>
      <TextInput
        style={styles.input}
        value={typed}
        onChangeText={setTyped}
        keyboardType="url"
        autoCapitalize="none"
        autoCorrect={false}
        autoComplete="off"
        spellCheck={false}
        placeholder="https://ai.example.org/v1"
        placeholderTextColor={colors.placeholder}
        accessibilityLabel="Address"
      />
      <TouchableOpacity
        style={[styles.button, { backgroundColor: accent }, off && styles.dim]}
        onPress={() => onSave(typed)}
        disabled={off}
        accessibilityRole="button"
        accessibilityLabel="Save address"
        accessibilityState={{ disabled: off }}
      >
        <Text style={styles.buttonText}>Save address</Text>
      </TouchableOpacity>
      {saved ? (
        <TouchableOpacity style={styles.remove} onPress={onRemove} disabled={disabled} accessibilityRole="button" accessibilityLabel="Remove address" accessibilityState={{ disabled: !!disabled }}>
          <Text style={styles.removeText}>Remove address</Text>
        </TouchableOpacity>
      ) : null}
    </View>
  )
}

const makeStyles = (colors: Palette) =>
  StyleSheet.create({
    group: { marginTop: 12 },
    hint: { fontSize: 13, color: colors.textSecondary, marginBottom: 8 },
    input: {
      minHeight: MIN_TAP_TARGET,
      borderWidth: 1,
      borderColor: colors.borderInput,
      borderRadius: 10,
      paddingHorizontal: 12,
      fontSize: 16,
      color: colors.textPrimary,
      backgroundColor: colors.background,
    },
    button: { minHeight: MIN_TAP_TARGET, borderRadius: 10, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 16, marginTop: 12 },
    buttonText: { fontSize: 16, fontWeight: '600', color: colors.textOnAccent },
    remove: { minHeight: MIN_TAP_TARGET, alignItems: 'center', justifyContent: 'center', marginTop: 4 },
    removeText: { fontSize: 16, fontWeight: '600', color: colors.dangerText },
    dim: { opacity: 0.5 },
  })
