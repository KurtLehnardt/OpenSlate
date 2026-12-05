import React from 'react'
import { View, Text, TouchableOpacity, StyleSheet, ScrollView } from 'react-native'
import { Ionicons } from '@expo/vector-icons'
import { useTheme } from '../../contexts/ThemeContext'
import { useContentStyle } from '../../components/layout/ScreenContainer'

export default function AppearanceScreen() {
  const { accent, setAccent, THEME_COLORS } = useTheme()
  const contentStyle = useContentStyle('form')

  return (
    <ScrollView style={styles.container} contentContainerStyle={contentStyle}>
      <Text style={styles.sectionTitle}>Accent Color</Text>
      <View style={styles.swatchGrid}>
        {THEME_COLORS.map((color) => {
          const isSelected = accent === color.hex
          return (
            <TouchableOpacity
              key={color.hex}
              style={styles.swatchItem}
              onPress={() => setAccent(color.hex)}
              accessibilityRole="button"
              accessibilityLabel={`${color.name} accent color`}
              accessibilityState={{ selected: isSelected }}
            >
              <View style={[styles.swatch, { backgroundColor: color.hex }]}>
                {isSelected && (
                  <Ionicons name="checkmark" size={24} color="#FFF" />
                )}
              </View>
              <Text style={styles.swatchLabel}>{color.name}</Text>
            </TouchableOpacity>
          )
        })}
      </View>
    </ScrollView>
  )
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#F8F9FA',
  },
  sectionTitle: {
    fontSize: 14,
    fontWeight: '600',
    color: '#6B7280',
    textTransform: 'uppercase',
    letterSpacing: 0.5,
    paddingTop: 24,
    paddingBottom: 12,
  },
  swatchGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 16,
  },
  swatchItem: {
    alignItems: 'center',
    width: 64,
  },
  swatch: {
    width: 48,
    height: 48,
    borderRadius: 24,
    alignItems: 'center',
    justifyContent: 'center',
  },
  swatchLabel: {
    fontSize: 12,
    color: '#6B7280',
    marginTop: 6,
  },
})
