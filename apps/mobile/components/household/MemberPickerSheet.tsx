import { usePresented } from '../../hooks/usePresented'
import React, { useEffect, useMemo, useState } from 'react'
import { View, Modal, TouchableOpacity, ScrollView, StyleSheet, Platform, ActivityIndicator } from 'react-native'
import { Text } from '../ui/Text'
import { Ionicons } from '@expo/vector-icons'
import { useHousehold } from '../../contexts/HouseholdContext'
import { memberPickerItems } from '../../lib/household/member-picker'
import { MemberAvatar } from './MemberAvatar'
import { createAfterDismiss } from '../../lib/after-dismiss'
import { useAppTheme, readableOnLoose, MIN_TAP_TARGET, type Palette } from '../../theme'

interface MemberPickerSheetProps {
  visible: boolean
  onClose: () => void
}

/**
 * "Who is using the iPad?" Switches this device's current member through
 * HouseholdContext.setCurrentMember. Switching never asks for the parental
 * PIN (issue #96). The sheet still closes FIRST and the switch runs after it
 * has been dismissed, so a switch guard (if one is ever installed) could show
 * its own modal: iOS presents one modal at a time.
 */
export function MemberPickerSheet({ visible, onClose }: MemberPickerSheetProps) {
  const modalVisible = usePresented(visible)
  const { members, currentMember, currentMemberStored, setCurrentMember } = useHousehold()
  const { accent, colors } = useAppTheme()
  const styles = useMemo(() => makeStyles(colors), [colors])
  const [switchingTo, setSwitchingTo] = useState<string | null>(null)
  const items = useMemo(
    () => memberPickerItems(members, currentMember?.id, colors.textTertiary),
    [members, currentMember?.id, colors.textTertiary],
  )
  const [afterDismiss] = useState(() => createAfterDismiss())
  useEffect(() => () => afterDismiss.cancel(), [afterDismiss])

  const choose = (id: string) => {
    if (switchingTo) return
    // The first-member fallback is shown as current but nobody chose it: tapping it is a choice, and is stored (#498).
    if (id === currentMember?.id && currentMemberStored) {
      onClose()
      return
    }
    setSwitchingTo(id)
    afterDismiss.arm(() => {
      void (async () => {
        try {
          await setCurrentMember(id)
        } catch {
          // setCurrentMember reports its own errors; nothing to undo here.
        } finally {
          setSwitchingTo(null)
        }
      })()
    })
    onClose()
  }

  const close = () => {
    if (!switchingTo) onClose()
  }

  return (
    <Modal
      visible={modalVisible}
      animationType="slide"
      presentationStyle="pageSheet"
      onRequestClose={close}
      onDismiss={() => afterDismiss.dismissed()}
    >
      <View style={styles.container}>
        <View style={styles.header}>
          <View style={styles.headerSide} />
          <Text style={styles.headerTitle} accessibilityRole="header">
            Switch profile
          </Text>
          <TouchableOpacity
            onPress={close}
            style={[styles.headerSide, styles.headerRight]}
            accessibilityRole="button"
            accessibilityLabel="Done"
          >
            <Text style={[styles.doneText, { color: accent }]}>Done</Text>
          </TouchableOpacity>
        </View>
        <ScrollView contentContainerStyle={styles.list}>
          {items.length === 0 ? <Text style={styles.empty}>No members yet.</Text> : null}
          {items.map((item) => (
            <TouchableOpacity
              key={item.id}
              style={[styles.row, item.isCurrent && { borderColor: accent, backgroundColor: colors.primaryLight }]}
              onPress={() => choose(item.id)}
              disabled={!!switchingTo}
              accessibilityRole="radio"
              accessibilityLabel={`${item.name}, ${item.roleLabel}`}
              accessibilityState={{ selected: item.isCurrent, checked: item.isCurrent, busy: switchingTo === item.id }}
            >
              <MemberAvatar
                avatar={item.avatar_url}
                initial={item.initial}
                size={40}
                fill={item.color}
                textColor={readableOnLoose(item.color)}
                textStyle={styles.avatarText}
              />
              <View style={styles.rowText}>
                <Text style={styles.name}>{item.name}</Text>
                <Text style={styles.role}>{item.roleLabel}</Text>
              </View>
              {switchingTo === item.id ? (
                <ActivityIndicator size="small" color={accent} />
              ) : item.isCurrent ? (
                <Ionicons name="checkmark-circle" size={22} color={accent} />
              ) : null}
            </TouchableOpacity>
          ))}
        </ScrollView>
      </View>
    </Modal>
  )
}

const makeStyles = (colors: Palette) => StyleSheet.create({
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
  headerRight: { alignItems: 'flex-end' },
  headerTitle: { fontSize: 17, fontWeight: '600', color: colors.textPrimary },
  doneText: { fontSize: 16, fontWeight: '600' },
  list: { padding: 16, width: '100%', maxWidth: 560, alignSelf: 'center' },
  empty: { fontSize: 15, color: colors.textSecondary, textAlign: 'center', marginTop: 24 },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    backgroundColor: colors.surface,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: colors.border,
    padding: 12,
    marginBottom: 8,
    minHeight: MIN_TAP_TARGET + 12,
  },
  avatarText: { fontSize: 18, fontWeight: '700' },
  rowText: { flex: 1 },
  name: { fontSize: 16, fontWeight: '600', color: colors.textPrimary },
  role: { fontSize: 13, color: colors.textSecondary, marginTop: 2 },
})
