import React, { useCallback, useMemo, useRef, useState } from 'react'
import {
  Alert,
  findNodeHandle,
  Platform,
  ScrollView,
  Share,
  StyleSheet,
  TouchableOpacity,
  View,
} from 'react-native'
import { Text, TextInput } from '../../components/ui/Text'
import { useAppTheme } from '../../theme'
import { ScreenContainer } from '../../components/layout/ScreenContainer'
import { getAppVersionInfo } from '../../lib/app-info'
import { openIssueUrl } from '../../lib/open-issue'
import { SCHEMA_VERSION } from '../../lib/db/migrations'
import {
  buildDiagnostics,
  buildIssueBody,
  buildIssueUrl,
  buildShareText,
} from '../../lib/report-issue'

/** iOS only reports the idiom, not the model name, without a native module. */
function deviceModel(): string {
  if (Platform.OS === 'ios') return Platform.isPad ? 'iPad' : 'iPhone'
  return 'Android device'
}

export default function ReportIssueScreen() {
  const { accent, colors, themeName } = useAppTheme()
  const shareRef = useRef<View>(null)

  const happenedRef = useRef<TextInput>(null)
  const openingRef = useRef(false)

  const initialDiagnostics = useMemo(() => {
    const { version, build, sha } = getAppVersionInfo()
    return buildDiagnostics({
        appVersion: version,
        // A script build's commit helps tell sideloaded builds apart (app.config.ts, buildIdentity).
        build: sha ? `${build} ${sha}`.trim() : build,
        os: Platform.OS,
        osVersion: Platform.Version,
        deviceModel: deviceModel(),
        schemaVersion: SCHEMA_VERSION,
        theme: themeName,
        // The app has no AI, calendar sync or grocery provider settings: all off.
        features: {},
      })
  }, [themeName])

  const [title, setTitle] = useState('')
  const [happened, setHappened] = useState('')
  const [expected, setExpected] = useState('')
  const [steps, setSteps] = useState('')
  const [diagnostics, setDiagnostics] = useState(initialDiagnostics)

  const body = buildIssueBody({ happened, expected, steps, diagnostics })

  const openIssue = useCallback(async () => {
    if (openingRef.current) return
    openingRef.current = true
    try {
      await openIssueUrl(buildIssueUrl({ title, body }))
    } catch {
      Alert.alert('Could not open GitHub', 'Use Share instead.')
    } finally {
      openingRef.current = false
    }
  }, [title, body])

  const share = useCallback(async () => {
    const content = { message: buildShareText(title, body) }
    try {
      // iPad: anchor the share popover to the button. Falls back to no anchor.
      const anchor = shareRef.current ? findNodeHandle(shareRef.current) : null
      try {
        await Share.share(content, anchor ? ({ anchor } as object) : undefined)
      } catch {
        await Share.share(content)
      }
    } catch {
      Alert.alert('Could not share', 'Try again.')
    }
  }, [title, body])

  const field = [
    styles.input,
    { backgroundColor: colors.surface, borderColor: colors.borderInput, color: colors.textPrimary },
  ]

  return (
    <ScreenContainer variant="form">
        <ScrollView
          style={styles.flex}
          contentContainerStyle={styles.content}
          keyboardShouldPersistTaps="handled"
          keyboardDismissMode="interactive"
          automaticallyAdjustKeyboardInsets
        >
          <Text style={[styles.note, { color: colors.textSecondary }]}>
            Opens GitHub in your browser with your report filled in. Your text goes to GitHub when the page opens; check the details first. If the GitHub app opens without your text, come back and tap Share or copy details.
          </Text>

          <Text style={[styles.label, { color: colors.textPrimary }]}>Title</Text>
          <TextInput
            style={field}
            value={title}
            onChangeText={setTitle}
            placeholder="Short summary"
            placeholderTextColor={colors.placeholder}
            accessibilityLabel="Title"
            returnKeyType="next"
            blurOnSubmit={false}
            onSubmitEditing={() => happenedRef.current?.focus()}
          />

          <Text style={[styles.label, { color: colors.textPrimary }]}>What happened</Text>
          <TextInput
            ref={happenedRef}
            style={[field, styles.multiline]}
            value={happened}
            onChangeText={setHappened}
            multiline
            textAlignVertical="top"
            placeholderTextColor={colors.placeholder}
            accessibilityLabel="What happened"
          />

          <Text style={[styles.label, { color: colors.textPrimary }]}>What did you expect</Text>
          <TextInput
            style={[field, styles.multiline]}
            value={expected}
            onChangeText={setExpected}
            multiline
            textAlignVertical="top"
            placeholderTextColor={colors.placeholder}
            accessibilityLabel="What did you expect"
          />

          <Text style={[styles.label, { color: colors.textPrimary }]}>Steps</Text>
          <TextInput
            style={[field, styles.multiline]}
            value={steps}
            onChangeText={setSteps}
            multiline
            textAlignVertical="top"
            placeholderTextColor={colors.placeholder}
            accessibilityLabel="Steps"
          />

          <Text style={[styles.label, { color: colors.textPrimary }]}>Diagnostics (editable)</Text>
          <TextInput
            style={[field, styles.multiline, styles.mono]}
            value={diagnostics}
            onChangeText={setDiagnostics}
            multiline
            textAlignVertical="top"
            autoCapitalize="none"
            autoCorrect={false}
            accessibilityLabel="Diagnostics, editable. No names, events or recipes are included."
          />
          <Text style={[styles.hint, { color: colors.textTertiary }]}>
            Versions and settings only. No family data.
          </Text>

          <TouchableOpacity
            style={[styles.primary, { backgroundColor: accent }]}
            onPress={openIssue}
            accessibilityRole="button"
            accessibilityLabel="Open GitHub issue"
          >
            <Text style={[styles.primaryText, { color: colors.textOnAccent }]}>Open GitHub issue</Text>
          </TouchableOpacity>

          <View ref={shareRef} collapsable={false}>
            <TouchableOpacity
              style={[styles.secondary, { borderColor: accent }]}
              onPress={share}
              accessibilityRole="button"
              accessibilityLabel="Share or copy details"
            >
              <Text style={[styles.secondaryText, { color: accent }]}>Share or copy details</Text>
            </TouchableOpacity>
          </View>
        </ScrollView>
    </ScreenContainer>
  )
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  content: { paddingVertical: 16, paddingBottom: 32 },
  note: { fontSize: 14, marginBottom: 8 },
  label: { fontSize: 14, fontWeight: '600', marginTop: 16, marginBottom: 6 },
  input: {
    borderWidth: 1,
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 16,
    minHeight: 44,
  },
  multiline: { minHeight: 88 },
  mono: { fontFamily: Platform.OS === 'ios' ? 'Menlo' : 'monospace', fontSize: 13, minHeight: 130 },
  hint: { fontSize: 12, marginTop: 6 },
  primary: {
    marginTop: 24,
    minHeight: 48,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
  primaryText: { fontSize: 16, fontWeight: '600' },
  secondary: {
    marginTop: 12,
    minHeight: 48,
    borderRadius: 12,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  secondaryText: { fontSize: 16, fontWeight: '600' },
})
