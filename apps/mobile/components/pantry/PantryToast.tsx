import React from 'react';
import { View, TouchableOpacity, StyleSheet } from 'react-native';
import { Text } from '../ui/Text';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useAppTheme, spacing, MIN_TAP_TARGET } from '../../theme';

export interface ToastMessage {
  text: string;
  /** When set the toast shows an Undo button. */
  undo?: () => void;
  /** Another button than Undo. `label` is what VoiceOver says. */
  action?: { text: string; label: string; onPress: () => void };
}

interface PantryToastProps {
  toast: ToastMessage | null;
  onDismiss: () => void;
  /** The height of what stands at the bottom of the screen and must stay uncovered. */
  bottomOffset?: number;
}

/**
 * A message that floats over the screen (not inside the list, where it would
 * scroll away before Undo could be tapped). Sits above the bottom safe area,
 * or above `bottomOffset` where that is higher (a bar already holds the inset),
 * and is a polite live region; the owner times it out and announces it.
 */
export function PantryToast({ toast, onDismiss, bottomOffset = 0 }: PantryToastProps) {
  const { colors } = useAppTheme();
  const insets = useSafeAreaInsets();
  if (!toast) return null;
  const action = toast.undo ? { text: 'Undo', label: 'Undo', onPress: toast.undo } : toast.action;
  return (
    <View
      style={[
        styles.toast,
        {
          bottom: Math.max(insets.bottom, bottomOffset) + spacing.md,
          backgroundColor: colors.surface,
          borderColor: colors.border,
          shadowColor: colors.black,
        },
      ]}
      accessibilityLiveRegion="polite"
      accessibilityRole="alert"
      pointerEvents="box-none"
    >
      <Text style={[styles.text, { color: colors.textPrimary }]}>{toast.text}</Text>
      {action ? (
        <TouchableOpacity
          style={styles.action}
          onPress={action.onPress}
          accessibilityRole="button"
          accessibilityLabel={action.label}
        >
          <Text style={[styles.actionText, styles.underline, { color: colors.textPrimary }]}>{action.text}</Text>
        </TouchableOpacity>
      ) : null}
      <TouchableOpacity
        style={styles.action}
        onPress={onDismiss}
        accessibilityRole="button"
        accessibilityLabel="Dismiss message"
      >
        <Text style={[styles.actionText, { color: colors.textSecondary }]}>Dismiss</Text>
      </TouchableOpacity>
    </View>
  );
}

const styles = StyleSheet.create({
  toast: {
    position: 'absolute',
    left: spacing.lg,
    right: spacing.lg,
    alignSelf: 'center',
    maxWidth: 560,
    flexDirection: 'row',
    alignItems: 'center',
    borderWidth: 1,
    borderRadius: 12,
    paddingLeft: spacing.lg,
    shadowOpacity: 0.2,
    shadowRadius: 8,
    shadowOffset: { width: 0, height: 2 },
    elevation: 6,
  },
  text: { flex: 1, fontSize: 14, fontWeight: '600', paddingVertical: spacing.md },
  action: { minHeight: MIN_TAP_TARGET, minWidth: MIN_TAP_TARGET, paddingHorizontal: spacing.sm, justifyContent: 'center' },
  actionText: { fontSize: 14, fontWeight: '600' },
  underline: { textDecorationLine: 'underline' },
});
