/**
 * Choosing a member's picture (#257): a fixed grid of friendly animals and
 * faces, and "No picture". A tap chooses and closes.
 *
 * AvatarPickerSheet is its own page sheet (the profile screen). Inside a form
 * that is a sheet already, AvatarPickerPanel covers that sheet instead: iOS
 * presents one modal at a time reliably.
 */
import React, { useMemo } from 'react'
import { Modal, Platform, ScrollView, StyleSheet, TouchableOpacity, View, type StyleProp, type ViewStyle } from 'react-native'
import { Text } from '../ui/Text'
import { Ionicons } from '@expo/vector-icons'
import { usePresented } from '../../hooks/usePresented'
import { AVATAR_CHOICES } from '../../lib/member-avatar'
import { MIN_TAP_TARGET, useAppTheme, type Palette } from '../../theme'

/** The emoji in a cell. Cells keep their size at every text size: a picture does not need to grow. */
const EMOJI_SIZE = 28

interface PanelProps {
  /** The chosen emoji, or null for no picture. */
  value: string | null
  onPick: (emoji: string | null) => void
  onClose: () => void
  /** What the button that leaves without choosing is called. */
  closeLabel?: string
  /** Placement over the sheet it covers. The panel must be a sibling of the form, so VoiceOver stays on it. */
  style?: StyleProp<ViewStyle>
}

export function AvatarPickerPanel({ value, onPick, onClose, closeLabel = 'Cancel', style }: PanelProps) {
  const { accent, colors } = useAppTheme()
  const styles = useMemo(() => makeStyles(colors), [colors])
  const choose = (emoji: string | null) => {
    onPick(emoji)
    onClose()
  }
  const marked = (selected: boolean) => selected && { borderColor: accent, backgroundColor: colors.primaryLight }

  return (
    <View style={[styles.container, style]} accessibilityViewIsModal onAccessibilityEscape={onClose}>
      <View style={styles.header}>
        <TouchableOpacity onPress={onClose} style={styles.headerSide} accessibilityRole="button" accessibilityLabel={closeLabel}>
          <Text style={[styles.close, { color: accent }]}>{closeLabel}</Text>
        </TouchableOpacity>
        <Text style={styles.headerTitle} accessibilityRole="header">
          Choose a picture
        </Text>
        <View style={styles.headerSide} />
      </View>
      <ScrollView contentContainerStyle={styles.content} accessibilityRole="radiogroup" accessibilityLabel="Pictures">
        <TouchableOpacity
          style={[styles.none, marked(value === null)]}
          onPress={() => choose(null)}
          accessibilityRole="radio"
          accessibilityLabel="No picture"
          accessibilityState={{ selected: value === null, checked: value === null }}
        >
          <Ionicons name="person-circle-outline" size={24} color={colors.textSecondary} />
          <Text style={styles.noneText}>No picture</Text>
        </TouchableOpacity>
        <View style={styles.grid}>
          {AVATAR_CHOICES.map((c) => {
            const selected = c.emoji === value
            return (
              <TouchableOpacity
                key={c.emoji}
                style={[styles.cell, marked(selected)]}
                onPress={() => choose(c.emoji)}
                accessibilityRole="radio"
                accessibilityLabel={c.name}
                accessibilityState={{ selected, checked: selected }}
              >
                <Text
                  style={styles.emoji}
                  numberOfLines={1}
                  allowFontScaling={false}
                  maxTextScale={1}
                  accessible={false}
                  accessibilityElementsHidden
                  importantForAccessibility="no-hide-descendants"
                >
                  {c.emoji}
                </Text>
              </TouchableOpacity>
            )
          })}
        </View>
      </ScrollView>
    </View>
  )
}

export function AvatarPickerSheet({ visible, ...panel }: PanelProps & { visible: boolean }) {
  const modalVisible = usePresented(visible)
  return (
    <Modal visible={modalVisible} animationType="slide" presentationStyle="pageSheet" onRequestClose={panel.onClose}>
      <AvatarPickerPanel {...panel} />
    </Modal>
  )
}

const makeStyles = (colors: Palette) =>
  StyleSheet.create({
    container: { flex: 1, backgroundColor: colors.background },
    header: {
      flexDirection: 'row',
      justifyContent: 'space-between',
      alignItems: 'center',
      paddingHorizontal: 16,
      paddingTop: Platform.OS === 'ios' ? 16 : 12,
      paddingBottom: 12,
      borderBottomWidth: 1,
      borderBottomColor: colors.border,
      backgroundColor: colors.surface,
    },
    headerSide: { minWidth: 72, minHeight: MIN_TAP_TARGET, justifyContent: 'center' },
    headerTitle: { flexShrink: 1, textAlign: 'center', fontSize: 17, fontWeight: '600', color: colors.textPrimary },
    close: { fontSize: 16, fontWeight: '600' },
    content: { padding: 16, paddingBottom: 40, width: '100%', maxWidth: 560, alignSelf: 'center' },
    none: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'center',
      gap: 8,
      minWidth: MIN_TAP_TARGET,
      minHeight: MIN_TAP_TARGET,
      paddingVertical: 8,
      marginBottom: 12,
      borderRadius: 12,
      borderWidth: 3,
      borderColor: colors.border,
      backgroundColor: colors.surface,
    },
    noneText: { fontSize: 16, color: colors.textPrimary },
    grid: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'center', gap: 8 },
    cell: {
      width: MIN_TAP_TARGET + 8,
      height: MIN_TAP_TARGET + 8,
      borderRadius: 12,
      borderWidth: 3,
      borderColor: 'transparent',
      backgroundColor: colors.surface,
      alignItems: 'center',
      justifyContent: 'center',
    },
    emoji: { fontSize: EMOJI_SIZE, lineHeight: Math.round(EMOJI_SIZE * 1.2), textAlign: 'center', color: colors.textPrimary },
  })
