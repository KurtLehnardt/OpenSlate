import React, { useMemo } from 'react'
import { View, TouchableOpacity, StyleSheet } from 'react-native'
import { Text } from '../ui/Text'
import { Ionicons } from '@expo/vector-icons'
import { useAppTheme, type Palette } from '../../theme'

export interface SettingsMenuRow {
  /** Stable React key (a route, a category id). */
  key: string
  label: string
  subtitle?: string
  /** Leading icon, hidden from VoiceOver. */
  icon?: React.ComponentProps<typeof Ionicons>['name']
  onPress?: () => void
  /** Trailing chevron: the row opens another screen. */
  chevron?: boolean
  /** Set only for rows that select a pane in the split layout; it is their VoiceOver selected state. */
  selected?: boolean
  destructive?: boolean
  /** Shown but not tappable. */
  placeholder?: boolean
}

export type SettingsRowHandle = React.ComponentRef<typeof TouchableOpacity>

/**
 * One card of settings rows with an optional section title, the row style the
 * More screen has always used. VoiceOver reads the rows in order: label, then
 * the subtitle as the hint.
 */
export function SettingsMenuSection({
  title,
  rows,
  rowRefs,
}: {
  title?: string
  rows: SettingsMenuRow[]
  /** Filled with each row's handle by key, so a caller can move VoiceOver focus back to a row. */
  rowRefs?: React.RefObject<Record<string, SettingsRowHandle | null>>
}) {
  const { colors } = useAppTheme()
  const styles = useMemo(() => makeStyles(colors), [colors])
  if (rows.length === 0) return null

  return (
    <View style={styles.section}>
      {title ? (
        <Text style={styles.sectionTitle} accessibilityRole="header">
          {title}
        </Text>
      ) : null}
      <View style={styles.sectionCard}>
        {rows.map((row, index) => (
          <TouchableOpacity
            key={row.key}
            ref={
              rowRefs
                ? (el: SettingsRowHandle | null) => {
                    rowRefs.current[row.key] = el
                  }
                : undefined
            }
            style={[
              styles.menuItem,
              index < rows.length - 1 && styles.menuItemBorder,
              row.selected && { backgroundColor: colors.primaryLight },
              row.placeholder && styles.placeholderItem,
            ]}
            disabled={row.placeholder}
            onPress={row.placeholder ? undefined : row.onPress}
            accessibilityLabel={row.label}
            accessibilityHint={row.subtitle}
            accessibilityRole="button"
            accessibilityState={
              row.placeholder ? { disabled: true } : row.selected !== undefined ? { selected: row.selected } : undefined
            }
          >
            {row.icon ? (
              <Ionicons
                name={row.icon}
                size={22}
                color={colors.primary}
                style={styles.menuItemIcon}
                accessibilityElementsHidden
                importantForAccessibility="no"
              />
            ) : null}
            <View style={styles.menuItemContent}>
              <Text style={[styles.menuItemLabel, row.destructive && styles.destructiveLabel]}>{row.label}</Text>
              {row.subtitle ? (
                <Text style={styles.menuItemSubtitle} numberOfLines={1}>
                  {row.subtitle}
                </Text>
              ) : null}
            </View>
            {row.chevron ? (
              <Ionicons
                name="chevron-forward"
                size={16}
                color={colors.textDisabled}
                accessibilityElementsHidden
                importantForAccessibility="no"
              />
            ) : null}
          </TouchableOpacity>
        ))}
      </View>
    </View>
  )
}

const makeStyles = (colors: Palette) =>
  StyleSheet.create({
    section: {
      marginBottom: 20,
    },
    sectionTitle: {
      fontSize: 13,
      fontWeight: '600',
      color: colors.textSecondary,
      textTransform: 'uppercase',
      letterSpacing: 0.5,
      marginBottom: 8,
      marginLeft: 4,
    },
    sectionCard: {
      backgroundColor: colors.surface,
      borderRadius: 12,
      overflow: 'hidden',
      shadowColor: colors.black,
      shadowOffset: { width: 0, height: 1 },
      shadowOpacity: 0.05,
      shadowRadius: 4,
      elevation: 2,
    },
    menuItem: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      paddingHorizontal: 16,
      paddingVertical: 14,
      minHeight: 52,
    },
    menuItemBorder: {
      borderBottomWidth: 1,
      borderBottomColor: colors.borderLight,
    },
    menuItemIcon: {
      marginRight: 12,
    },
    menuItemContent: {
      flex: 1,
    },
    menuItemLabel: {
      fontSize: 16,
      fontWeight: '500',
      color: colors.textPrimary,
    },
    destructiveLabel: {
      color: colors.dangerText,
    },
    menuItemSubtitle: {
      fontSize: 13,
      color: colors.textSecondary,
      marginTop: 2,
    },
    placeholderItem: {
      opacity: 0.5,
    },
  })
