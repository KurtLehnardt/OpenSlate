import React, { useEffect, useMemo, useRef, useState } from 'react'
import { Alert, Modal, ScrollView, StyleSheet, TouchableOpacity, View } from 'react-native'
import { Text, TextInput } from '../ui/Text'
import { SafeAreaView } from 'react-native-safe-area-context'
import { Ionicons } from '@expo/vector-icons'
import { useChangeSections, type SectionChange } from '../../hooks/mutations/useListMutations'
import { usePresented } from '../../hooks/usePresented'
import type { ListSection } from '../../lib/db/repos/types'
import type { ListItemRecord } from '../../lib/db/rows'
import { deleteSectionPrompt } from '../../lib/list-sections'
import { createSubmitGuard } from '../../lib/submit-guard'
import { MIN_TAP_TARGET, useAppTheme, type Palette } from '../../theme'
import { makeSheetStyles } from './sheetStyles'

const MAX_NAME_CHARS = 100

interface SectionsSheetProps {
  visible: boolean
  listId: string | undefined
  sections: readonly ListSection[]
  items: readonly ListItemRecord[]
  onClose: () => void
}

/**
 * The sections of a list (#250): add, rename in place, reorder and delete. Each
 * change is saved at once. Closing the sheet also saves a name still being
 * typed, a new one included.
 */
export function SectionsSheet({ visible, listId, sections, items, onClose }: SectionsSheetProps) {
  const modalVisible = usePresented(visible)
  const { accent, colors } = useAppTheme()
  const shared = useMemo(() => makeSheetStyles(colors), [colors])
  const styles = useMemo(() => makeStyles(colors), [colors])
  const changeSections = useChangeSections()
  const [guard] = useState(createSubmitGuard)
  const [name, setName] = useState('')
  /** The names being edited, by section. */
  const [drafts, setDrafts] = useState<Readonly<Record<string, string>>>({})

  const wasVisible = useRef(false)
  useEffect(() => {
    if (visible && !wasVisible.current) {
      setName('')
      setDrafts({})
    }
    wasVisible.current = visible
  }, [visible])

  /** false when what it changes is gone, null when it was not saved and the person has been told. */
  const save = async (change: SectionChange, failed: string): Promise<boolean | null> => {
    if (!listId) return null
    try {
      return (await changeSections.mutateAsync({ listId, change })) !== false
    } catch (err) {
      Alert.alert(failed, err instanceof Error ? err.message : 'Please try again.')
      return null
    }
  }

  // One at a time: a double tap, or a tap with the return key, adds one section.
  const add = () =>
    guard.run(async () => {
      const text = name.trim()
      if (text && (await save({ type: 'add', name: text }, 'Could not add the section'))) setName((now) => (now === name ? '' : now))
    })

  // The end of editing can come together with Done or with Delete, before the drafts are drawn again.
  const saving = useRef(new Map<string, string>())
  const deletedHere = useRef(new Set<string>())

  const rename = async (id: string) => {
    const draft = drafts[id]
    if (draft === undefined || !listId || deletedHere.current.has(id) || saving.current.get(id) === draft) return
    const text = draft.trim()
    // A blank name is not saved: the old one comes back.
    if (text && text !== sections.find((s) => s.id === id)?.name) {
      saving.current.set(id, draft)
      const found = await save({ type: 'rename', id, name: text }, 'Could not rename the section')
      if (saving.current.get(id) === draft) saving.current.delete(id)
      if (found === null) return
      if (!found) Alert.alert('Could not rename the section', 'The section no longer exists.')
    }
    setDrafts(({ [id]: now, ...rest }) => (now === undefined || now === draft ? rest : { ...rest, [id]: now }))
  }

  const close = () => {
    // Also one that another device deleted while its name was being typed.
    for (const id of Object.keys(drafts)) void rename(id)
    void add()
    onClose()
  }

  const removeNow = async (id: string) => {
    deletedHere.current.add(id)
    // Still there when it could not be deleted: its name can be edited again.
    if ((await save({ type: 'remove', id }, 'Could not delete the section')) === null) deletedHere.current.delete(id)
    else setDrafts(({ [id]: _, ...rest }) => rest)
  }

  const remove = (section: ListSection) => {
    const { title, message } = deleteSectionPrompt(section, sections, items)
    Alert.alert(title, message, [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Delete', style: 'destructive', onPress: () => void removeNow(section.id) },
    ])
  }

  const arrow = (section: ListSection, direction: 'up' | 'down', possible: boolean) => (
    <TouchableOpacity
      style={shared.icon}
      onPress={() => void save({ type: 'shift', id: section.id, direction }, 'Could not move the section')}
      disabled={!possible}
      accessibilityRole="button"
      accessibilityLabel={`Move section ${section.name} ${direction}`}
      accessibilityState={{ disabled: !possible }}
    >
      <Ionicons name={direction === 'up' ? 'chevron-up' : 'chevron-down'} size={20} color={possible ? colors.textSecondary : colors.textDisabled} />
    </TouchableOpacity>
  )

  return (
    <Modal
      visible={modalVisible}
      animationType="slide"
      presentationStyle="pageSheet"
      onRequestClose={close}
      supportedOrientations={['portrait', 'landscape']}
    >
      <SafeAreaView style={shared.container} edges={['bottom', 'left', 'right']}>
        <View style={shared.header}>
          <Text style={[shared.title, { color: colors.textPrimary }]} accessibilityRole="header">
            Sections
          </Text>
          <TouchableOpacity style={shared.done} onPress={close} accessibilityRole="button" accessibilityLabel="Done">
            <Text style={[shared.doneText, { color: accent }]}>Done</Text>
          </TouchableOpacity>
        </View>
        <ScrollView contentContainerStyle={shared.content} keyboardShouldPersistTaps="handled" automaticallyAdjustKeyboardInsets>
          {/* First, so that the keyboard never covers it and several can be added in a row. */}
          <View style={styles.addRow}>
            <TextInput
              style={styles.addInput}
              value={name}
              onChangeText={setName}
              placeholder="New section, for example Dairy"
              placeholderTextColor={colors.placeholder}
              accessibilityLabel="New section name"
              maxLength={MAX_NAME_CHARS}
              onSubmitEditing={add}
              submitBehavior="submit"
              returnKeyType="done"
            />
            <TouchableOpacity
              style={[styles.addButton, { backgroundColor: accent }, !name.trim() && styles.dim]}
              onPress={add}
              disabled={!name.trim()}
              accessibilityRole="button"
              accessibilityLabel="Add section"
            >
              <Text style={styles.addText}>Add</Text>
            </TouchableOpacity>
          </View>
          {sections.length === 0 ? (
            <Text style={styles.hint}>Sections divide a list into named parts. Items without a section stay at the top.</Text>
          ) : null}
          {sections.map((s, i) => (
            <View key={s.id} style={shared.row}>
              <TextInput
                style={styles.name}
                value={drafts[s.id] ?? s.name}
                onChangeText={(text) => setDrafts((d) => ({ ...d, [s.id]: text }))}
                onEndEditing={() => void rename(s.id)}
                accessibilityLabel={`Name of section ${s.name}`}
                maxLength={MAX_NAME_CHARS}
                returnKeyType="done"
              />
              {arrow(s, 'up', i > 0)}
              {arrow(s, 'down', i < sections.length - 1)}
              <TouchableOpacity style={shared.icon} onPress={() => remove(s)} accessibilityRole="button" accessibilityLabel={`Delete section ${s.name}`}>
                <Ionicons name="trash-outline" size={20} color={colors.dangerText} />
              </TouchableOpacity>
            </View>
          ))}
        </ScrollView>
      </SafeAreaView>
    </Modal>
  )
}

const makeStyles = (colors: Palette) =>
  StyleSheet.create({
    addRow: { flexDirection: 'row', gap: 8, marginBottom: 16 },
    addInput: {
      flex: 1,
      minHeight: MIN_TAP_TARGET,
      paddingHorizontal: 14,
      paddingVertical: 10,
      borderRadius: 10,
      borderWidth: 1,
      borderColor: colors.borderInput,
      backgroundColor: colors.surface,
      color: colors.textPrimary,
      fontSize: 17,
    },
    addButton: { minHeight: MIN_TAP_TARGET, paddingHorizontal: 20, borderRadius: 10, justifyContent: 'center' },
    addText: { fontSize: 16, fontWeight: '600', color: colors.textOnAccent },
    dim: { opacity: 0.45 },
    hint: { fontSize: 15, color: colors.textSecondary },
    name: { flex: 1, minHeight: MIN_TAP_TARGET, paddingHorizontal: 14, paddingVertical: 10, fontSize: 17, fontWeight: '600', color: colors.textPrimary },
  })
