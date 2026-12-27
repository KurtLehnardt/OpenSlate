import React, { useEffect, useMemo, useState } from 'react'
import { KeyboardAvoidingView, Modal, Platform, StyleSheet, TouchableOpacity, View } from 'react-native'
import { Text, TextInput } from '../ui/Text'
import { usePresented } from '../../hooks/usePresented'
import { MAX_ALBUM_TITLE_CHARS, validateAlbumTitle } from '../../lib/photo-albums'
import { MIN_TAP_TARGET, useAppTheme, type Palette } from '../../theme'

interface AlbumNameModalProps {
  visible: boolean
  /** The album being renamed; null for a new album. */
  album: { id: string; title: string } | null
  /** Titles of the other albums, to refuse a duplicate. */
  existingTitles: readonly string[]
  onSubmit: (title: string) => Promise<void> | void
  onClose: () => void
}

/** Create or rename an album. */
export function AlbumNameModal({ visible, album, existingTitles, onSubmit, onClose }: AlbumNameModalProps) {
  const modalVisible = usePresented(visible)
  const { colors, accent } = useAppTheme()
  const styles = useMemo(() => makeStyles(colors), [colors])
  const [text, setText] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    if (visible) {
      setText(album?.title ?? '')
      setError(null)
      setBusy(false)
    }
  }, [visible, album])

  const save = async () => {
    if (busy) return
    const check = validateAlbumTitle(text, existingTitles, album?.title)
    if (!check.ok) {
      setError(check.error)
      return
    }
    setBusy(true)
    try {
      await onSubmit(check.title)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save the album.')
      setBusy(false)
    }
  }

  return (
    <Modal visible={modalVisible} transparent animationType="fade" onRequestClose={onClose}>
      <KeyboardAvoidingView style={styles.backdrop} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <View style={styles.card} accessibilityViewIsModal>
          <Text style={styles.title} accessibilityRole="header">
            {album ? 'Rename album' : 'New album'}
          </Text>
          <TextInput
            style={styles.input}
            value={text}
            onChangeText={(t) => {
              setText(t)
              setError(null)
            }}
            placeholder="Album name"
            placeholderTextColor={colors.placeholder}
            maxLength={MAX_ALBUM_TITLE_CHARS + 20}
            autoFocus
            returnKeyType="done"
            onSubmitEditing={save}
            accessibilityLabel="Album name"
          />
          {error ? (
            <Text style={styles.error} accessibilityRole="alert">
              {error}
            </Text>
          ) : null}
          <View style={styles.buttons}>
            <TouchableOpacity style={styles.button} onPress={onClose} accessibilityRole="button" accessibilityLabel="Cancel">
              <Text style={styles.buttonText}>Cancel</Text>
            </TouchableOpacity>
            <TouchableOpacity
              style={[styles.button, { backgroundColor: accent }]}
              onPress={save}
              disabled={busy}
              accessibilityRole="button"
              accessibilityLabel={album ? 'Save name' : 'Create album'}
              accessibilityState={{ disabled: busy }}
            >
              <Text style={[styles.buttonText, { color: colors.textOnAccent }]}>{album ? 'Save' : 'Create'}</Text>
            </TouchableOpacity>
          </View>
        </View>
      </KeyboardAvoidingView>
    </Modal>
  )
}

const makeStyles = (colors: Palette) =>
  StyleSheet.create({
    backdrop: { flex: 1, backgroundColor: colors.overlay, alignItems: 'center', justifyContent: 'center', padding: 24 },
    card: { width: '100%', maxWidth: 420, backgroundColor: colors.surface, borderRadius: 14, padding: 20 },
    title: { color: colors.textPrimary, fontSize: 18, fontWeight: '700', marginBottom: 12 },
    input: {
      minHeight: MIN_TAP_TARGET,
      borderWidth: 1,
      borderColor: colors.borderInput,
      borderRadius: 10,
      paddingHorizontal: 12,
      fontSize: 16,
      color: colors.textPrimary,
      backgroundColor: colors.background,
    },
    error: { color: colors.dangerText, fontSize: 13, marginTop: 8 },
    buttons: { flexDirection: 'row', justifyContent: 'flex-end', gap: 8, marginTop: 16 },
    button: {
      minHeight: MIN_TAP_TARGET,
      minWidth: 88,
      paddingHorizontal: 16,
      borderRadius: 10,
      alignItems: 'center',
      justifyContent: 'center',
    },
    buttonText: { color: colors.textPrimary, fontSize: 16, fontWeight: '600' },
  })
