import React, { useMemo } from 'react'
import { StyleSheet, TouchableOpacity, View } from 'react-native'
import { Text, useTextSize } from '../ui/Text'
import { Ionicons } from '@expo/vector-icons'
import { MIN_TAP_TARGET, useAppTheme, type Palette } from '../../theme'
import type { ListSection } from '../../lib/db/repos/types'

interface SectionHeadingProps {
  section: ListSection
  /** Must be referentially stable, or the memo below is a no-op. */
  onAdd: (sectionId: string) => void
}

/** The heading of a section in a list (#250): large enough to find from across a room, with one button. */
export const SectionHeading = React.memo(function SectionHeading({ section, onAdd }: SectionHeadingProps) {
  const { accent, colors } = useAppTheme()
  const { roomy } = useTextSize()
  const styles = useMemo(() => roomy(makeStyles(colors), ['name']), [colors, roomy])
  return (
    <View style={styles.row}>
      <Text style={styles.name} accessibilityRole="header" numberOfLines={2}>
        {section.name}
      </Text>
      <TouchableOpacity
        style={styles.add}
        onPress={() => onAdd(section.id)}
        accessibilityRole="button"
        accessibilityLabel={`Add item to ${section.name}`}
      >
        <Ionicons name="add" size={26} color={accent} />
      </TouchableOpacity>
    </View>
  )
})

const makeStyles = (colors: Palette) =>
  StyleSheet.create({
    row: {
      flexDirection: 'row',
      alignItems: 'flex-end',
      paddingTop: 16,
      paddingLeft: 20,
      // In line with the buttons of the items.
      paddingRight: 16,
      backgroundColor: colors.background,
      borderBottomWidth: 1,
      borderBottomColor: colors.border,
    },
    name: { flex: 1, fontSize: 22, fontWeight: '700', color: colors.textPrimary, paddingVertical: 8 },
    add: { width: MIN_TAP_TARGET, height: MIN_TAP_TARGET, alignItems: 'center', justifyContent: 'center' },
  })
