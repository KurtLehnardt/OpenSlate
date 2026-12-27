import React, { useEffect, useMemo, useRef } from 'react'
import { AccessibilityInfo, View, StyleSheet, ScrollView } from 'react-native'
import { Text } from '../../components/ui/Text'
import { useContentStyle } from '../../components/layout/ScreenContainer'
import { useGuidedAccess } from '../../hooks/useGuidedAccess'
import { isPadDevice } from '../../hooks/useDeviceMode'
import { guidedAccessGuide, guidedAccessStatusLabel, stepLabel } from '../../lib/wall-display/guide'
import { useAppTheme, type Palette } from '../../theme'

/**
 * "Lock this iPad to OpenSlate" (issue #180): the steps for Guided Access, which only a person can turn on. The
 * words are in lib/wall-display/guide.ts. Instructions only, so no PIN.
 */
export default function GuidedAccessScreen() {
  const { colors } = useAppTheme()
  const styles = useMemo(() => makeStyles(colors), [colors])
  const contentStyle = useContentStyle('form')
  const guide = guidedAccessGuide(isPadDevice())
  const status = guidedAccessStatusLabel(useGuidedAccess())

  // Say a change out loud (VoiceOver); the first reading is just part of the screen.
  const lastStatus = useRef(status)
  useEffect(() => {
    if (status && lastStatus.current && status !== lastStatus.current) AccessibilityInfo.announceForAccessibility(status)
    lastStatus.current = status
  }, [status])

  return (
    <ScrollView style={styles.container} contentContainerStyle={[contentStyle, styles.content]}>
      <Text style={styles.title} accessibilityRole="header">
        {guide.title}
      </Text>
      {status ? (
        <Text style={styles.status}>{status}</Text>
      ) : null}
      <Text style={styles.body}>{guide.intro}</Text>

      <View style={styles.card}>
        {guide.steps.map((step, i) => (
          // One stop for VoiceOver per step: "Step 1 of 5. ...".
          <View key={step} style={styles.step} accessible accessibilityLabel={stepLabel(i, guide.steps.length, step)}>
            <Text style={styles.number}>{`${i + 1}.`}</Text>
            <Text style={styles.stepText}>{step}</Text>
          </View>
        ))}
      </View>

      {guide.notes.map((note) => (
        <View key={note.id} style={styles.note}>
          <Text style={styles.noteTitle} accessibilityRole="header">
            {note.title}
          </Text>
          <Text style={styles.body}>{note.text}</Text>
          {note.items?.map((item) => (
            // The dot is for the eye: VoiceOver reads the words.
            <View key={item} style={styles.item} accessible accessibilityLabel={item}>
              <Text style={styles.bullet}>•</Text>
              <Text style={styles.itemText}>{item}</Text>
            </View>
          ))}
          {note.after ? <Text style={[styles.body, styles.after]}>{note.after}</Text> : null}
        </View>
      ))}
    </ScrollView>
  )
}

// The step number has a minimum width, not a width: larger text widens it.
const makeStyles = (colors: Palette) =>
  StyleSheet.create({
    container: { flex: 1, backgroundColor: colors.background },
    content: { paddingVertical: 20, paddingBottom: 40 },
    title: { fontSize: 20, fontWeight: '700', color: colors.textPrimary, marginBottom: 8 },
    status: { fontSize: 16, fontWeight: '600', color: colors.textPrimary, marginBottom: 8 },
    body: { fontSize: 15, color: colors.textSecondary },
    card: { backgroundColor: colors.surface, borderRadius: 12, padding: 16, gap: 16, marginTop: 16 },
    step: { flexDirection: 'row', alignItems: 'flex-start', gap: 8 },
    number: { minWidth: 24, fontSize: 16, fontWeight: '700', color: colors.textPrimary },
    stepText: { flex: 1, fontSize: 16, color: colors.textPrimary },
    note: { marginTop: 24 },
    noteTitle: { fontSize: 16, fontWeight: '700', color: colors.textPrimary, marginBottom: 6 },
    item: { flexDirection: 'row', alignItems: 'flex-start', gap: 8, marginTop: 4 },
    bullet: { minWidth: 12, fontSize: 15, color: colors.textSecondary },
    itemText: { flex: 1, fontSize: 15, color: colors.textSecondary },
    after: { marginTop: 8 },
  })
