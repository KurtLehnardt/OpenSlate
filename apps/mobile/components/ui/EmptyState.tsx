import React from 'react'
import { View, Text, StyleSheet } from 'react-native'
import { colors } from '../../theme/colors'
import { spacing } from '../../theme/spacing'

interface EmptyStateProps {
  /** Main heading, e.g. "No tasks yet" */
  title: string
  /** Secondary description, e.g. "Tap + to create your first task" */
  message?: string
  /** Optional icon character to display above the title */
  icon?: string
}

/**
 * Reusable empty-state placeholder for FlatList / SectionList screens.
 */
export function EmptyState({ title, message, icon }: EmptyStateProps) {
  return (
    <View style={styles.container} accessible accessibilityRole="text">
      {icon ? <Text style={styles.icon}>{icon}</Text> : null}
      <Text style={styles.title}>{title}</Text>
      {message ? <Text style={styles.message}>{message}</Text> : null}
    </View>
  )
}

const styles = StyleSheet.create({
  container: {
    alignItems: 'center',
    paddingVertical: 60,
    paddingHorizontal: spacing.xl,
  },
  icon: {
    fontSize: 48,
    marginBottom: spacing.lg,
    color: colors.textTertiary,
  },
  title: {
    fontSize: 18,
    fontWeight: '600',
    color: colors.textSecondary,
    textAlign: 'center',
    marginBottom: spacing.xs,
  },
  message: {
    fontSize: 14,
    color: colors.textTertiary,
    textAlign: 'center',
    lineHeight: 20,
  },
})
