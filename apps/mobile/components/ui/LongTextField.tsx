/**
 * A field for long text (a pasted recipe, its ingredients, a school newsletter). A tall multiline input on a
 * scrolling page catches the finger that wants to scroll the page, so the page shows only a short preview that
 * cannot scroll, and a tap opens the whole text in a full screen editor with Cancel and Save.
 *
 * The editor keeps its own copy of the text until Save, so rotating, leaving the app or a change to the form
 * underneath does not touch what is being typed.
 */
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Alert, Keyboard, KeyboardAvoidingView, Modal, Platform, StyleSheet, TouchableOpacity, View } from 'react-native'
import { SafeAreaView } from 'react-native-safe-area-context'
import { Ionicons } from '@expo/vector-icons'
import { Text, TextInput } from './Text'
import { usePresented } from '../../hooks/usePresented'
import { maxContentWidth } from '../../lib/layout'
import { MIN_TAP_TARGET, spacing, useAppTheme, type Palette } from '../../theme'

/** How many lines of the text the page shows. */
export const PREVIEW_LINES = 7

/** The header grows with large text only this far, as the system's own bars do, so it always fits. */
const HEADER_MAX_SCALE = 1.4

interface LongTextFieldProps {
  /** Names the field to VoiceOver, on the page and in the editor. */
  label: string
  /** The short name in the header of the editor. */
  title: string
  value: string
  onChange: (text: string) => void
  /** Shown in the empty box on the page. */
  placeholder: string
  /** Shown in the empty editor, when the words for the page do not fit there. */
  editorPlaceholder?: string
  disabled?: boolean
  autoCorrect?: boolean
}

export function LongTextField({ label, title, value, onChange, placeholder, editorPlaceholder, disabled = false, autoCorrect }: LongTextFieldProps) {
  const { accent, colors } = useAppTheme()
  const styles = useMemo(() => makeStyles(colors), [colors])
  const [open, setOpen] = useState(false)
  // The text in the editor, and the text of the field it started from.
  const [draft, setDraft] = useState('')
  const [base, setBase] = useState('')
  const visible = usePresented(open)
  const input = useRef<TextInput>(null)

  // Where the top of the keyboard view's parent is in the window: what the keyboard is measured against.
  const frame = useRef<View>(null)
  const [frameTop, setFrameTop] = useState(0)
  const measureFrame = useCallback(() => {
    frame.current?.measureInWindow((_x, y) => {
      if (Number.isFinite(y)) setFrameTop(y)
    })
  }, [])

  // Whether the text goes on below the preview. A second, invisible copy with one line more says so once it is
  // laid out (it follows the width and the text size); until then the line breaks do.
  const [laidOut, setLaidOut] = useState(false)
  const [measured, setMeasured] = useState<boolean | null>(null)
  if (value === '' && measured !== null) setMeasured(null)
  const more = value !== '' && (measured ?? value.split('\n').length > PREVIEW_LINES)

  // A change from outside (a photo that was read) is shown in an editor in which nothing has been typed.
  useEffect(() => {
    if (!open || draft !== base || value === base) return
    setDraft(value)
    setBase(value)
  }, [open, draft, base, value])

  const openEditor = () => {
    Keyboard.dismiss()
    setDraft(value)
    setBase(value)
    setOpen(true)
  }

  const close = () => setOpen(false)

  const cancel = () => {
    if (!open) return
    if (draft === base) {
      close()
      return
    }
    Alert.alert('Discard changes?', 'The text has edits that are not saved.', [
      { text: 'Keep editing', style: 'cancel' },
      { text: 'Discard', style: 'destructive', onPress: close },
    ])
  }

  const save = () => {
    if (!open) return
    const put = () => {
      onChange(draft)
      close()
    }
    // Nothing typed: the field is left as it is, with whatever arrived in it meanwhile.
    if (draft === base) close()
    else if (value === base || value === draft) put()
    else
      Alert.alert('Replace the new text?', 'The text changed while you were editing.', [
        { text: 'Keep editing', style: 'cancel' },
        { text: 'Replace', style: 'destructive', onPress: put },
      ])
  }

  return (
    <>
      <TouchableOpacity
        style={[styles.box, disabled && styles.disabled]}
        onPress={openEditor}
        disabled={disabled}
        accessibilityRole="button"
        accessibilityLabel={label}
        accessibilityValue={value ? { text: value } : undefined}
        accessibilityHint={value ? 'Opens the whole text' : placeholder}
        accessibilityState={{ disabled }}
      >
        <View onLayout={() => setLaidOut(true)}>
          <Text style={[styles.text, !value && styles.placeholder]} numberOfLines={PREVIEW_LINES}>
            {value || placeholder}
          </Text>
          {value && laidOut ? (
            <Text
              style={[styles.text, styles.measure]}
              numberOfLines={PREVIEW_LINES + 1}
              onTextLayout={(e) => setMeasured(e.nativeEvent.lines.length > PREVIEW_LINES)}
              accessibilityElementsHidden
              importantForAccessibility="no-hide-descendants"
            >
              {value}
            </Text>
          ) : null}
        </View>
        <View style={styles.footer}>
          <Text style={styles.more}>{more ? 'More text' : ''}</Text>
          <Ionicons name={more ? 'expand-outline' : 'create-outline'} size={18} color={accent} />
          <Text style={[styles.action, { color: accent }]}>{more ? 'Expand' : 'Edit'}</Text>
        </View>
      </TouchableOpacity>

      <Modal
        visible={visible}
        animationType="slide"
        presentationStyle="fullScreen"
        // Without this a full screen Modal is portrait only.
        supportedOrientations={['portrait', 'portrait-upside-down', 'landscape', 'landscape-left', 'landscape-right']}
        onRequestClose={cancel}
        // An empty box was tapped to paste or type: the keyboard comes up. Text that is there is shown to be read first.
        onShow={() => {
          if (base === '') input.current?.focus()
        }}
      >
        <SafeAreaView ref={frame} onLayout={measureFrame} style={styles.screen}>
          <View style={styles.header} onAccessibilityEscape={cancel}>
            <TouchableOpacity style={styles.headerButton} onPress={cancel} accessibilityRole="button" accessibilityLabel="Cancel">
              <Text style={styles.cancelText} maxFontSizeMultiplier={HEADER_MAX_SCALE}>
                Cancel
              </Text>
            </TouchableOpacity>
            <Text style={styles.title} numberOfLines={1} accessibilityRole="header" maxFontSizeMultiplier={HEADER_MAX_SCALE}>
              {title}
            </Text>
            <TouchableOpacity style={[styles.headerButton, styles.headerRight]} onPress={save} accessibilityRole="button" accessibilityLabel="Save">
              <Text style={[styles.saveText, { color: accent }]} maxFontSizeMultiplier={HEADER_MAX_SCALE}>
                Save
              </Text>
            </TouchableOpacity>
          </View>
          {/*
            The keyboard view compares its place in its parent with where the keyboard is in the window, so its offset
            is the top of its parent in the window. The parent is the safe area view itself, with no view in between:
            the place in it already holds the top inset and the header and ends above the bottom inset, so neither is
            counted twice. Its top does not move in a rotation, so the offset is not out of date after one.
          */}
          <KeyboardAvoidingView
            style={styles.screen}
            behavior={Platform.OS === 'ios' ? 'padding' : undefined}
            keyboardVerticalOffset={frameTop}
            onAccessibilityEscape={cancel}
          >
            <TextInput
              ref={input}
              style={[styles.text, styles.editor]}
              value={draft}
              onChangeText={setDraft}
              placeholder={editorPlaceholder ?? placeholder}
              placeholderTextColor={colors.placeholder}
              accessibilityLabel={label}
              multiline
              autoFocus={base === ''}
              autoCorrect={autoCorrect}
              textAlignVertical="top"
            />
          </KeyboardAvoidingView>
        </SafeAreaView>
      </Modal>
    </>
  )
}

const makeStyles = (colors: Palette) =>
  StyleSheet.create({
    box: {
      backgroundColor: colors.surface,
      borderRadius: 10,
      borderWidth: 1,
      borderColor: colors.border,
      paddingHorizontal: 14,
      paddingTop: 12,
      paddingBottom: spacing.xs,
    },
    disabled: { opacity: 0.5 },
    text: { fontSize: 16, color: colors.textPrimary },
    placeholder: { color: colors.placeholder },
    measure: { position: 'absolute', top: 0, left: 0, right: 0, opacity: 0 },
    footer: { flexDirection: 'row', alignItems: 'center', gap: spacing.xs, minHeight: MIN_TAP_TARGET },
    more: { flex: 1, fontSize: 13, color: colors.textSecondary },
    action: { fontSize: 15, fontWeight: '600' },
    screen: { flex: 1, backgroundColor: colors.background },
    header: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: spacing.sm,
      paddingHorizontal: spacing.lg,
      paddingVertical: spacing.sm,
      borderBottomWidth: 1,
      borderBottomColor: colors.border,
      backgroundColor: colors.surface,
    },
    headerButton: { minWidth: 64, minHeight: MIN_TAP_TARGET, justifyContent: 'center' },
    headerRight: { alignItems: 'flex-end' },
    title: { flex: 1, textAlign: 'center', fontSize: 17, fontWeight: '600', color: colors.textPrimary },
    cancelText: { fontSize: 17, color: colors.textSecondary },
    saveText: { fontSize: 17, fontWeight: '600' },
    editor: { flex: 1, width: '100%', maxWidth: maxContentWidth('form'), alignSelf: 'center', padding: spacing.lg },
  })
