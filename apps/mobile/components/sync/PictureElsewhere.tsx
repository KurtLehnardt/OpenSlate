import React from 'react'
import { StyleSheet, Text, View, type StyleProp, type ViewStyle } from 'react-native'
import { Ionicons } from '@expo/vector-icons'
import { useAppTheme } from '../../theme'
import { PICTURE_ELSEWHERE } from '../../lib/picture-elsewhere'

/**
 * The labelled placeholder for a picture whose file is on another device
 * (lib/picture-elsewhere.ts). The caller sizes it: a square for a reward, the
 * thumbnail's own style for a recipe.
 */
export function PictureElsewhere({ style, compact = false }: { style: StyleProp<ViewStyle>; compact?: boolean }) {
  const { colors } = useAppTheme()
  return (
    <View
      style={[styles.box, { backgroundColor: colors.surfaceSecondary, borderColor: colors.border }, style]}
      accessible
      accessibilityRole="image"
      accessibilityLabel={PICTURE_ELSEWHERE}
    >
      <Ionicons name="cloud-outline" size={compact ? 18 : 24} color={colors.textSecondary} />
      {compact ? null : (
        <Text style={[styles.label, { color: colors.textSecondary }]} numberOfLines={2}>
          {PICTURE_ELSEWHERE}
        </Text>
      )}
    </View>
  )
}

const styles = StyleSheet.create({
  box: { alignItems: 'center', justifyContent: 'center', borderRadius: 8, borderWidth: StyleSheet.hairlineWidth, padding: 4, gap: 2, overflow: 'hidden' },
  label: { fontSize: 11, textAlign: 'center' },
})
