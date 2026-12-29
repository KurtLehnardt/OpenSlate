import React, { useEffect, useMemo, useState } from 'react'
import { Linking, Modal, ScrollView, StyleSheet, TouchableOpacity, View } from 'react-native'
import { SafeAreaView } from 'react-native-safe-area-context'
import { usePresented } from '../../hooks/usePresented'
import { consentText, examplePreviews, type RequestPreview } from '../../lib/ai/consent'
import { infoOf } from '../../lib/ai/providers'
import type { Receiver } from '../../lib/ai/types'
import { createAfterDismiss } from '../../lib/after-dismiss'
import { logError } from '../../lib/logger'
import { MIN_TAP_TARGET, useAppTheme, type Palette } from '../../theme'
import { Text } from '../ui/Text'

interface AiConsentSheetProps {
  visible: boolean
  /** Who gets the requests. The text names it. */
  to: Receiver
  /** "Agree" in the settings. "Agree and send" where a request follows at once. */
  agreeLabel?: string
  /** The requests that are about to be sent (`previewOf`). Without it, examples with made-up recipes are shown. */
  previews?: readonly RequestPreview[]
  /**
   * Called once the sheet is gone, so that the PIN pad can appear. The sheet stores nothing: ask for the PIN, then
   * call `giveAiConsent`.
   */
  onAgree: () => void
  /** Closes the sheet: Not now, a swipe down, and also right before `onAgree`. */
  onClose: () => void
  /** Only Not now and a swipe down, for a request that waits for the answer. */
  onRefuse?: () => void
}

/** What is sent to an AI provider, and the question whether to agree (docs/specs/recipe-ideas.md, 9.4). */
export function AiConsentSheet({ visible, to, agreeLabel = 'Agree', previews, onAgree, onClose, onRefuse }: AiConsentSheetProps) {
  const modalVisible = usePresented(visible)
  const { accent, colors } = useAppTheme()
  const styles = useMemo(() => makeStyles(colors), [colors])
  const text = useMemo(() => consentText(to), [to])
  const { company, links } = infoOf(to)
  const [previewOpen, setPreviewOpen] = useState(false)
  const shown = useMemo(() => (previewOpen ? (previews ?? examplePreviews(to)) : []), [previewOpen, previews, to])
  const [after] = useState(() => createAfterDismiss())
  useEffect(() => () => after.cancel(), [after])
  useEffect(() => {
    if (visible) setPreviewOpen(false)
  }, [visible])

  const agree = () => {
    after.arm(onAgree)
    onClose()
  }
  const refuse = () => {
    onClose()
    onRefuse?.()
  }

  return (
    <Modal
      visible={modalVisible}
      animationType="slide"
      presentationStyle="pageSheet"
      onRequestClose={refuse}
      onDismiss={after.dismissed}
      supportedOrientations={['portrait', 'landscape']}
    >
      <SafeAreaView style={styles.container} edges={['bottom', 'left', 'right']}>
        <ScrollView contentContainerStyle={styles.content}>
          <Text style={styles.title} accessibilityRole="header">
            {text.title}
          </Text>
          <Text style={styles.body}>{text.intro}</Text>
          {text.sections.map((section) => (
            <View key={section.heading}>
              <Text style={styles.heading} accessibilityRole="header">
                {section.heading}
              </Text>
              {section.lines.map((line) => (
                <Text key={line.text} style={[styles.line, line.strong && styles.strong]}>{`• ${line.text}`}</Text>
              ))}
              {section.after ? <Text style={styles.body}>{section.after}</Text> : null}
            </View>
          ))}
          <View style={styles.notes}>
            {text.notes.map((note) => (
              <Text key={note} style={styles.body}>
                {note}
              </Text>
            ))}
          </View>
          <TouchableOpacity
            style={styles.link}
            onPress={() => setPreviewOpen(!previewOpen)}
            accessibilityRole="button"
            accessibilityLabel="See exactly what is sent"
            accessibilityState={{ expanded: previewOpen }}
          >
            <Text style={[styles.linkText, { color: accent }]}>See exactly what is sent</Text>
          </TouchableOpacity>
          {previewOpen ? (
            <View>
              <Text style={styles.body}>
                {previews ? 'This is the whole text of the request.' : 'This is the whole text of a request, with made-up recipes.'} The key, the name of the model
                and the form the answer must have are sent with it.
              </Text>
              {shown.map((p) => (
                <View key={p.heading} style={styles.preview}>
                  <Text style={styles.previewHeading}>{p.heading}</Text>
                  <Text selectable style={styles.previewText}>
                    {p.text}
                  </Text>
                </View>
              ))}
            </View>
          ) : null}
          {links ? (
            <TouchableOpacity
              style={styles.link}
              onPress={() => void Linking.openURL(links.data).catch((err) => logError('ai-consent', err))}
              accessibilityRole="link"
              accessibilityLabel={`How long ${company} keeps data`}
              accessibilityHint="Opens in your browser"
            >
              <Text style={[styles.linkText, { color: accent }]}>{`How long ${company} keeps data`}</Text>
            </TouchableOpacity>
          ) : null}
        </ScrollView>
        {/* Both have the same size: neither answer is pushed. */}
        <View style={styles.buttons}>
          <TouchableOpacity style={[styles.button, styles.no]} onPress={refuse} accessibilityRole="button" accessibilityLabel="Not now">
            <Text style={styles.noText}>Not now</Text>
          </TouchableOpacity>
          <TouchableOpacity style={[styles.button, { backgroundColor: accent }]} onPress={agree} accessibilityRole="button" accessibilityLabel={agreeLabel}>
            <Text style={styles.yesText}>{agreeLabel}</Text>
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
    heading: { fontSize: 16, fontWeight: '700', color: colors.textPrimary, marginTop: 16, marginBottom: 4 },
    body: { fontSize: 15, lineHeight: 21, color: colors.textPrimary, marginBottom: 8 },
    line: { fontSize: 15, lineHeight: 21, color: colors.textPrimary, marginBottom: 4, paddingLeft: 8 },
    strong: { fontWeight: '700' },
    notes: { marginTop: 16 },
    link: { minHeight: MIN_TAP_TARGET, justifyContent: 'center' },
    linkText: { fontSize: 16, fontWeight: '600' },
    preview: { backgroundColor: colors.surface, borderRadius: 12, padding: 12, marginBottom: 12 },
    previewHeading: { fontSize: 14, fontWeight: '700', color: colors.textPrimary, marginBottom: 6 },
    previewText: { fontSize: 13, color: colors.textSecondary },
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
