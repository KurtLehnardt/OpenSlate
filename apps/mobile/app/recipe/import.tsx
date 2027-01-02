import { detectPinterestLink, isPinterestLinkOnly, pinterestPasteNotice } from '@skylite/shared'
import React, { useEffect, useMemo, useRef, useState } from 'react'
import { Alert, ScrollView, StyleSheet, TouchableOpacity, View } from 'react-native'
import { Text } from '../../components/ui/Text'
import { LongTextField } from '../../components/ui/LongTextField'
import { Stack, useLocalSearchParams, useRouter } from 'expo-router'
import { spacing, useAppTheme, type Palette } from '../../theme'
import { useContentStyle } from '../../components/layout/ScreenContainer'
import { useSharedItem } from '../../hooks/useSharedItem'
import { clearPendingDraft, hasPendingDraft, setPendingDraft } from '../../lib/recipe-import/draft'
import { receiveText } from '../../lib/recipe-import/batch'
import { addressInText } from '../../lib/share/item'
import { moveContent } from '../../lib/share/move'
import { PinterestGuidance } from '../../components/recipes/PinterestGuidance'
import { ImportSwitch } from '../../components/share/ImportSwitch'

const KINDS = ['text'] as const

/**
 * Paste text import. The paste itself uses the system menu (touch and hold in
 * the editor that the box opens, then Paste): no clipboard module is installed.
 * Continue parses the text and opens the recipe form filled in; nothing is
 * saved here. Text that was shared from another app goes on by itself, and can
 * go to the event import instead.
 */
export default function ImportPasteScreen() {
  const { host } = useLocalSearchParams<{ host?: string }>()
  const router = useRouter()
  const { accent, colors } = useAppTheme()
  const styles = useMemo(() => makeStyles(colors), [colors])
  const contentStyle = useContentStyle('form')
  const [text, setText] = useState('')
  // Only a bare Pinterest link blocks Continue (nothing can be read from it). A recipe that
  // merely mentions or links to Pinterest still imports, with a notice.
  const pinterestOnly = isPinterestLinkOnly(text)
  const pinterestInside = !pinterestOnly && detectPinterestLink(text) !== null
  const canContinue = text.trim().length > 0 && !pinterestOnly
  const continued = useRef(false)

  // Leaving without Continue must not leave a draft behind for a later screen.
  useEffect(
    () => () => {
      if (!continued.current) clearPendingDraft()
    },
    []
  )

  const handleContinue = () => {
    if (!canContinue) return
    const draft = receiveText(text)
    if (!draft) {
      router.replace({ pathname: '/recipe/import-list', params: { host } })
      return
    }
    if (draft.empty) {
      Alert.alert('No recipe found', 'Could not find a title, ingredients or steps in that text.')
      return
    }
    continued.current = true
    // The parser takes the address of a page for noise. In what was shared it says where the recipe is from.
    const source = shared ? addressInText(text) : null
    setPendingDraft({ ...draft, ...(source === null ? {} : { sourceUrl: source }), ...(shared ? { sharedText: text } : {}) })
    // From the form, the form is open underneath and takes the draft at once.
    // If nobody took it (this screen was opened by a link), open the review.
    if (host === 'form' && !hasPendingDraft()) router.back()
    else router.replace('/recipe/new?import=1')
  }

  const shared = useSharedItem(KINDS, {
    arrived: ({ text: given }) => setText(given),
    settled: handleContinue,
    unchanged: ({ text: given }) => text === given,
    running: () => false,
  })

  const toEvents = () => router.replace({ pathname: '/event/import', params: { shared: moveContent({ text, pages: [], applied: null }) } })

  return (
    <View style={styles.container}>
      <Stack.Screen
        options={{
          title: 'Paste recipe',
          headerRight: () => (
            <TouchableOpacity
              style={styles.headerButton}
              onPress={handleContinue}
              disabled={!canContinue}
              accessibilityRole="button"
              accessibilityLabel="Continue to review"
              accessibilityState={{ disabled: !canContinue }}
            >
              <Text style={[styles.headerButtonText, { color: canContinue ? accent : colors.textDisabled }]}>Continue</Text>
            </TouchableOpacity>
          ),
        }}
      />
      <ScrollView
        contentContainerStyle={[contentStyle, styles.content]}
        keyboardShouldPersistTaps="handled"
        automaticallyAdjustKeyboardInsets
      >
        {shared ? <ImportSwitch side="recipe" disabled={false} onSwitch={toEvents} /> : null}
        <Text style={styles.help}>
          Tap the box, then touch and hold and choose Paste. You can edit everything on the next screen before saving.
        </Text>
        <LongTextField
          label="Recipe text to import"
          title="Recipe text"
          value={text}
          onChange={setText}
          placeholder="Tap to paste the recipe text"
          editorPlaceholder="Paste the recipe text here"
        />
        {pinterestOnly ? <PinterestGuidance message={pinterestPasteNotice(true)} /> : null}
        {pinterestInside ? <PinterestGuidance notice message={pinterestPasteNotice(false)} /> : null}
      </ScrollView>
    </View>
  )
}

const makeStyles = (colors: Palette) =>
  StyleSheet.create({
    container: { flex: 1, backgroundColor: colors.background },
    content: { paddingVertical: spacing.lg, paddingBottom: spacing.xxl, gap: spacing.md },
    help: { fontSize: 14, color: colors.textSecondary },
    headerButton: { minHeight: 44, minWidth: 44, alignItems: 'center', justifyContent: 'center', paddingHorizontal: spacing.sm },
    headerButtonText: { fontSize: 17, fontWeight: '600' },
  })
