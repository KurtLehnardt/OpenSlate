import React, { useMemo, useState } from 'react'
import { AccessibilityInfo, Keyboard, StyleSheet, TouchableOpacity, View } from 'react-native'
import { Text, TextInput } from '../ui/Text'
import { Ionicons } from '@expo/vector-icons'
import { MIN_TAP_TARGET, useAppTheme, type Palette } from '../../theme'
import { TASK_PICTURE_GROUPS, pictureFrom, pictureName, pictureOption, suggestPicture, taskPicture } from '../../lib/task-picture'
import { TaskPicture } from './TaskPicture'

/** A picture in the grid: larger than the smallest tap target, so the emoji are easy to tell apart. */
const CELL = 52

interface TaskPictureFieldProps {
  /** The stored picture, or null for none. */
  value: string | null
  onChange: (picture: string | null) => void
  /** The title being typed: a picture that fits it is offered while there is none. */
  title: string
}

/**
 * The task form's picture row (#247). Closed, it takes one line: the picture
 * (or "Add a picture"), and an offer when the title names a common chore.
 * Opened, it shows the pictures in groups, and a field that takes any other
 * emoji from the system keyboard. Choosing a picture closes it again.
 */
export function TaskPictureField({ value, onChange, title }: TaskPictureFieldProps) {
  const { accent, colors } = useAppTheme()
  const styles = useMemo(() => makeStyles(colors), [colors])
  const [open, setOpen] = useState(false)
  // Something was typed that holds no emoji: say how to find them.
  const [notEmoji, setNotEmoji] = useState(false)

  const picture = taskPicture(value)
  const suggestion = picture ? null : suggestPicture(title)
  const custom = picture && !pictureOption(picture) ? picture : ''

  const choose = (next: string) => {
    onChange(next)
    setOpen(false)
    setNotEmoji(false)
    // The grid closes under VoiceOver's cursor, so say what happened.
    AccessibilityInfo.announceForAccessibility(`Picture: ${pictureName(next)}`)
  }

  const toggle = () => {
    // The keyboard of the title would cover the pictures.
    if (!open) Keyboard.dismiss()
    setOpen(!open)
    setNotEmoji(false)
  }

  const onType = (text: string) => {
    if (text === '') {
      setNotEmoji(false)
      if (custom) onChange(null)
      return
    }
    const typed = pictureFrom(text)
    setNotEmoji(!typed)
    // The grid stays open: a skin tone or another emoji may follow.
    if (typed) onChange(typed)
  }

  return (
    <View>
      <View style={styles.row}>
        <TouchableOpacity
          style={styles.toggle}
          onPress={toggle}
          accessibilityRole="button"
          accessibilityLabel={picture ? `Picture: ${pictureName(picture)}. Change picture` : 'Add a picture'}
          accessibilityHint={open ? 'Closes the pictures' : 'Shows pictures to choose from'}
          accessibilityState={{ expanded: open }}
        >
          <View style={styles.preview}>
            {picture ? <TaskPicture icon={picture} size={36} /> : <Ionicons name="happy-outline" size={26} color={colors.textSecondary} />}
          </View>
          <Text style={styles.toggleText}>{picture ? 'Change picture' : 'Add a picture'}</Text>
          <Ionicons name={open ? 'chevron-up' : 'chevron-down'} size={18} color={colors.textSecondary} />
        </TouchableOpacity>
        {picture ? (
          <TouchableOpacity style={styles.action} onPress={() => onChange(null)} accessibilityRole="button" accessibilityLabel="Remove picture">
            <Text style={[styles.actionText, { color: accent }]}>Remove</Text>
          </TouchableOpacity>
        ) : null}
        {suggestion ? (
          <TouchableOpacity
            style={[styles.action, styles.suggestion]}
            onPress={() => choose(suggestion.picture)}
            accessibilityRole="button"
            accessibilityLabel={`Use suggested picture: ${suggestion.name}`}
          >
            <Text style={[styles.actionText, { color: accent }]}>Use</Text>
            <TaskPicture icon={suggestion.picture} size={26} />
          </TouchableOpacity>
        ) : null}
      </View>

      {open ? (
        <View style={styles.panel}>
          {TASK_PICTURE_GROUPS.map((group) => (
            <View key={group.title} accessibilityRole="radiogroup" accessibilityLabel={group.title}>
              <Text style={styles.groupTitle} accessibilityRole="header">
                {group.title}
              </Text>
              <View style={styles.grid}>
                {group.options.map((o) => {
                  const selected = o.picture === picture
                  return (
                    <TouchableOpacity
                      key={o.picture}
                      style={[styles.cell, selected && { borderColor: accent, backgroundColor: colors.primaryLight }]}
                      onPress={() => choose(o.picture)}
                      accessibilityRole="radio"
                      accessibilityLabel={o.name}
                      accessibilityState={{ selected, checked: selected }}
                    >
                      <TaskPicture icon={o.picture} size={30} />
                    </TouchableOpacity>
                  )
                })}
              </View>
            </View>
          ))}
          <Text style={styles.groupTitle} accessibilityRole="header">
            Any other emoji
          </Text>
          <TextInput
            style={styles.input}
            value={custom}
            onChangeText={onType}
            placeholder="Type one with the emoji keyboard"
            placeholderTextColor={colors.placeholder}
            accessibilityLabel="Any other emoji"
            accessibilityHint="Switch to the emoji keyboard and type one emoji"
            autoCorrect={false}
            autoCapitalize="none"
          />
          {notEmoji ? (
            <Text style={styles.hint} accessibilityLiveRegion="polite">
              That is not an emoji. Tap the smiley or globe key on the keyboard to find them.
            </Text>
          ) : null}
        </View>
      ) : null}
    </View>
  )
}

const makeStyles = (colors: Palette) =>
  StyleSheet.create({
    row: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 8 },
    toggle: { flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 56, paddingRight: 8 },
    preview: {
      minWidth: 56,
      minHeight: 56,
      borderRadius: 12,
      borderWidth: 1,
      borderColor: colors.border,
      backgroundColor: colors.surface,
      alignItems: 'center',
      justifyContent: 'center',
    },
    toggleText: { fontSize: 16, color: colors.textPrimary },
    action: { flexDirection: 'row', alignItems: 'center', gap: 6, minHeight: MIN_TAP_TARGET, minWidth: MIN_TAP_TARGET, paddingHorizontal: 12 },
    suggestion: { borderRadius: MIN_TAP_TARGET / 2, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surface },
    actionText: { fontSize: 15, fontWeight: '600' },
    panel: { marginTop: 4 },
    groupTitle: { fontSize: 13, fontWeight: '600', color: colors.textSecondary, marginTop: 12, marginBottom: 6 },
    grid: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
    cell: {
      minWidth: CELL,
      minHeight: CELL,
      borderRadius: 12,
      borderWidth: 2,
      borderColor: 'transparent',
      backgroundColor: colors.surface,
      alignItems: 'center',
      justifyContent: 'center',
    },
    input: {
      backgroundColor: colors.surface,
      borderRadius: 10,
      paddingHorizontal: 14,
      paddingVertical: 12,
      fontSize: 16,
      borderWidth: 1,
      borderColor: colors.border,
      minHeight: MIN_TAP_TARGET,
      color: colors.textPrimary,
    },
    hint: { fontSize: 13, color: colors.textSecondary, marginTop: 6 },
  })
