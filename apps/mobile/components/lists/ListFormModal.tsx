import React, { useMemo } from 'react'
import { KeyboardAvoidingView, Modal, Platform, ScrollView, StyleSheet, Text, TextInput, TouchableOpacity, View } from 'react-native'
import { usePresented } from '../../hooks/usePresented'
import { MIN_TAP_TARGET, useAppTheme, type Palette } from '../../theme'
import { LIST_TYPES, LIST_TYPE_LABELS, listTypeFromLabel, type ListType } from '../../lib/list-types'
import { ChipSelect } from '../ui/ChipSelect'
import { ColorSwatchRow } from '../ui/ColorSwatchRow'

const TYPE_OPTIONS = LIST_TYPES.map((t) => LIST_TYPE_LABELS[t])

interface ListFormModalProps {
  visible: boolean
  title: string
  name: string
  onChangeName: (name: string) => void
  color: string | null
  onChangeColor: (color: string | null) => void
  /** Given for a new list only: an existing list changes its type from the header. */
  type?: { value: ListType; onChange: (type: ListType) => void }
  submitText: string
  submitLabel: string
  onSubmit: () => void
  onCancel: () => void
}

/** The dialog that creates a list or edits its name and color. */
export function ListFormModal({
  visible,
  title,
  name,
  onChangeName,
  color,
  onChangeColor,
  type,
  submitText,
  submitLabel,
  onSubmit,
  onCancel,
}: ListFormModalProps) {
  const modalVisible = usePresented(visible)
  const { accent, colors } = useAppTheme()
  const styles = useMemo(() => makeStyles(colors), [colors])
  const empty = !name.trim()

  return (
    <Modal
      visible={modalVisible}
      transparent
      animationType="fade"
      onRequestClose={onCancel}
      supportedOrientations={['portrait', 'landscape']}
    >
      {/*
        The keyboard is up while the name is edited. The card stays above it (this view overrides its own bottom
        padding, so the gap is on the view inside) and scrolls as a whole: on a landscape iPhone little room is left.
      */}
      <KeyboardAvoidingView style={styles.overlay} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <View style={styles.space} testID="list-dialog-space">
          <View style={styles.content} accessibilityViewIsModal>
            <ScrollView style={styles.scroll} contentContainerStyle={styles.fields} keyboardShouldPersistTaps="handled">
              <Text style={styles.title} accessibilityRole="header">
                {title}
              </Text>
              <TextInput
                style={styles.input}
                value={name}
                onChangeText={onChangeName}
                placeholder="List name"
                placeholderTextColor={colors.placeholder}
                accessibilityLabel="List name"
                autoFocus
                onSubmitEditing={onSubmit}
              />
              {type ? (
                <>
                  <Text style={styles.label}>Type</Text>
                  <ChipSelect
                    options={TYPE_OPTIONS}
                    selected={[LIST_TYPE_LABELS[type.value]]}
                    multi={false}
                    // A list always has a type: tapping the chosen chip keeps it.
                    onChange={(next) => type.onChange(listTypeFromLabel(next[0]) ?? type.value)}
                    allowAdd={false}
                    addLabel="Add list type"
                    groupLabel="List type"
                  />
                </>
              ) : null}
              <Text style={styles.label}>Color</Text>
              <ColorSwatchRow
                value={color}
                onChange={onChangeColor}
                groupLabel="List color"
                none={{ text: 'No color', label: 'No color' }}
                wrap
              />
              <View style={styles.buttons}>
                <TouchableOpacity style={styles.button} onPress={onCancel} accessibilityRole="button" accessibilityLabel="Cancel">
                  <Text style={styles.cancelText}>Cancel</Text>
                </TouchableOpacity>
                <TouchableOpacity
                  style={[styles.button, { backgroundColor: accent }, empty && styles.dim]}
                  onPress={onSubmit}
                  accessibilityRole="button"
                  accessibilityLabel={submitLabel}
                  disabled={empty}
                >
                  <Text style={[styles.submitText, { color: colors.textOnAccent }]}>{submitText}</Text>
                </TouchableOpacity>
              </View>
            </ScrollView>
          </View>
        </View>
      </KeyboardAvoidingView>
    </Modal>
  )
}

const makeStyles = (colors: Palette) =>
  StyleSheet.create({
    overlay: { flex: 1, backgroundColor: colors.overlay },
    space: { flex: 1, justifyContent: 'center', alignItems: 'center', paddingVertical: 16 },
    content: {
      backgroundColor: colors.surface,
      borderRadius: 16,
      width: '85%',
      maxWidth: 400,
      maxHeight: '100%',
      overflow: 'hidden',
    },
    scroll: { flexGrow: 0, flexShrink: 1 },
    fields: { padding: 24 },
    title: { fontSize: 18, fontWeight: '600', color: colors.textPrimary, marginBottom: 16 },
    input: {
      backgroundColor: colors.background,
      borderRadius: 10,
      paddingHorizontal: 14,
      paddingVertical: 12,
      fontSize: 16,
      borderWidth: 1,
      borderColor: colors.border,
      color: colors.textPrimary,
      minHeight: MIN_TAP_TARGET,
    },
    label: { fontSize: 14, fontWeight: '600', color: colors.textPrimary, marginTop: 16, marginBottom: 8 },
    buttons: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'flex-end', marginTop: 20, gap: 12 },
    button: {
      paddingHorizontal: 20,
      paddingVertical: 10,
      borderRadius: 10,
      minHeight: MIN_TAP_TARGET,
      justifyContent: 'center',
    },
    cancelText: { fontSize: 16, color: colors.textSecondary },
    submitText: { fontSize: 16, fontWeight: '600' },
    dim: { opacity: 0.5 },
  })
