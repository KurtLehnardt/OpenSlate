import React, { useEffect, useMemo, useRef } from 'react'
import { AccessibilityInfo, Modal, ScrollView, StyleSheet, TouchableOpacity, View } from 'react-native'
import { Text } from '../ui/Text'
import { SafeAreaView } from 'react-native-safe-area-context'
import { Ionicons } from '@expo/vector-icons'
import { usePresented } from '../../hooks/usePresented'
import type { ListSection } from '../../lib/db/repos/types'
import type { ListItemRecord } from '../../lib/db/rows'
import { itemPlace, sectionOf, type Direction } from '../../lib/list-sections'
import { useAppTheme, type Palette } from '../../theme'
import { makeSheetStyles } from './sheetStyles'

interface MoveItemSheetProps {
  /** The item to move; null while closed, also when it was deleted on another device. */
  item: ListItemRecord | null
  sections: readonly ListSection[]
  items: readonly ListItemRecord[]
  /** One place within its section. The sheet stays open. */
  onShift: (direction: Direction) => void
  onPick: (section: ListSection | null) => void
  onClose: () => void
}

/** Moves one item of a list with sections (#250): to a section, or one place up or down within its own. */
export function MoveItemSheet({ item, sections, items, onShift, onPick, onClose }: MoveItemSheetProps) {
  const modalVisible = usePresented(item !== null)
  const { accent, colors } = useAppTheme()
  const shared = useMemo(() => makeSheetStyles(colors), [colors])
  const styles = useMemo(() => makeStyles(colors), [colors])
  // Keep showing the item while the sheet slides out.
  const last = useRef(item)
  if (item) last.current = item
  const shown = item ?? last.current
  const place = shown ? itemPlace(sections, items, shown.id) : ''
  const current = shown ? sectionOf(shown, sections) : null
  const own = shown ? items.filter((i) => sectionOf(i, sections) === current) : []

  // Say the new place after a move up or down.
  const said = useRef({ id: item?.id, place })
  useEffect(() => {
    if (item && said.current.id === item.id && said.current.place !== place) AccessibilityInfo.announceForAccessibility(place)
    said.current = { id: item?.id, place }
  }, [item, place])

  const arrow = (direction: Direction, possible: boolean) => (
    <TouchableOpacity
      style={shared.icon}
      onPress={() => onShift(direction)}
      disabled={!possible}
      accessibilityRole="button"
      accessibilityLabel={direction === 'up' ? 'Move up' : 'Move down'}
      accessibilityState={{ disabled: !possible }}
    >
      <Ionicons name={direction === 'up' ? 'chevron-up' : 'chevron-down'} size={24} color={possible ? accent : colors.textDisabled} />
    </TouchableOpacity>
  )

  return (
    <Modal
      visible={modalVisible}
      animationType="slide"
      presentationStyle="pageSheet"
      onRequestClose={onClose}
      supportedOrientations={['portrait', 'landscape']}
    >
      <SafeAreaView style={shared.container} edges={['bottom', 'left', 'right']}>
        <View style={shared.header}>
          <Text style={[shared.title, { color: colors.textPrimary }]} accessibilityRole="header" numberOfLines={2}>
            {shown?.text}
          </Text>
          <TouchableOpacity style={shared.done} onPress={onClose} accessibilityRole="button" accessibilityLabel="Done">
            <Text style={[shared.doneText, { color: accent }]}>Done</Text>
          </TouchableOpacity>
        </View>
        <ScrollView contentContainerStyle={shared.content}>
          <Text style={styles.label} accessibilityRole="header">
            Move to
          </Text>
          {[null, ...sections].map((s) => {
            const selected = s === current
            return (
              <TouchableOpacity
                key={s?.id ?? 'none'}
                style={[shared.row, styles.choice, selected && { borderColor: accent }]}
                onPress={() => onPick(s)}
                accessibilityRole="radio"
                accessibilityState={{ checked: selected }}
                accessibilityLabel={s?.name ?? 'No section'}
              >
                <Text style={[styles.choiceText, selected && styles.chosen]}>{s?.name ?? 'No section'}</Text>
                {selected ? <Ionicons name="checkmark" size={22} color={accent} /> : null}
              </TouchableOpacity>
            )
          })}
          <Text style={[styles.label, styles.later]} accessibilityRole="header">
            Place
          </Text>
          <View style={[shared.row, styles.choice]}>
            <Text style={styles.choiceText}>{place}</Text>
            {arrow('up', own.length > 0 && own[0].id !== shown?.id)}
            {arrow('down', own.length > 0 && own[own.length - 1].id !== shown?.id)}
          </View>
        </ScrollView>
      </SafeAreaView>
    </Modal>
  )
}

const makeStyles = (colors: Palette) =>
  StyleSheet.create({
    label: { fontSize: 15, fontWeight: '600', color: colors.textSecondary, marginBottom: 8 },
    later: { marginTop: 16 },
    choice: { paddingHorizontal: 16, paddingVertical: 4 },
    choiceText: { flex: 1, fontSize: 17, color: colors.textPrimary },
    chosen: { fontWeight: '700' },
  })
