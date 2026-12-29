import React, { useEffect, useMemo, useState } from 'react'
import { Modal, ScrollView, StyleSheet, TouchableOpacity, View } from 'react-native'
import { SafeAreaView } from 'react-native-safe-area-context'
import { usePresented } from '../../hooks/usePresented'
import { createAfterDismiss } from '../../lib/after-dismiss'
import { MIN_TAP_TARGET, useAppTheme, type Palette } from '../../theme'
import { Text } from '../ui/Text'

export interface AskSheetProps {
  visible: boolean
  title: string
  yesLabel: string
  /** Called once the sheet is gone, so that the PIN pad or another sheet can appear. */
  onYes: () => void
  /** Closes the sheet: Not now, a swipe down, and also right before `onYes`. */
  onClose: () => void
  /** Only Not now and a swipe down. */
  onNo?: () => void
  children: React.ReactNode
}

/** The sheet that asks a parent before something is sent to an AI service. */
export function AskSheet({ visible, title, yesLabel, onYes, onClose, onNo, children }: AskSheetProps) {
  const modalVisible = usePresented(visible)
  const { accent, colors } = useAppTheme()
  const styles = useMemo(() => makeStyles(colors), [colors])
  const [after] = useState(() => createAfterDismiss())
  useEffect(() => () => after.cancel(), [after])

  const yes = () => {
    after.arm(onYes)
    onClose()
  }
  const no = () => {
    onClose()
    onNo?.()
  }

  return (
    <Modal
      visible={modalVisible}
      animationType="slide"
      presentationStyle="pageSheet"
      onRequestClose={no}
      onDismiss={after.dismissed}
      supportedOrientations={['portrait', 'landscape']}
    >
      <SafeAreaView style={styles.container} edges={['bottom', 'left', 'right']}>
        <ScrollView contentContainerStyle={styles.content}>
          <Text style={styles.title} accessibilityRole="header">
            {title}
          </Text>
          {children}
        </ScrollView>
        {/* Both have the same size: neither answer is pushed. */}
        <View style={styles.buttons}>
          <TouchableOpacity style={[styles.button, styles.no]} onPress={no} accessibilityRole="button" accessibilityLabel="Not now">
            <Text style={styles.noText}>Not now</Text>
          </TouchableOpacity>
          <TouchableOpacity style={[styles.button, { backgroundColor: accent }]} onPress={yes} accessibilityRole="button" accessibilityLabel={yesLabel}>
            <Text style={styles.yesText}>{yesLabel}</Text>
          </TouchableOpacity>
        </View>
      </SafeAreaView>
    </Modal>
  )
}

const makeStyles = (colors: Palette) =>
  StyleSheet.create({
    container: { flex: 1, backgroundColor: colors.background },
    content: { padding: 20, width: '100%', maxWidth: 640, alignSelf: 'center' },
    title: { fontSize: 22, fontWeight: '700', color: colors.textPrimary, marginBottom: 12 },
    buttons: {
      flexDirection: 'row',
      gap: 12,
      padding: 16,
      width: '100%',
      maxWidth: 640,
      alignSelf: 'center',
      borderTopWidth: 1,
      borderTopColor: colors.border,
    },
    button: { flex: 1, minHeight: MIN_TAP_TARGET + 4, borderRadius: 10, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 12 },
    no: { backgroundColor: colors.surfaceSecondary },
    noText: { fontSize: 16, fontWeight: '600', color: colors.textPrimary },
    yesText: { fontSize: 16, fontWeight: '600', color: colors.textOnAccent },
  })
