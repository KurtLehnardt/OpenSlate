import React, { useCallback, useRef } from 'react';
import { View, TouchableOpacity, StyleSheet } from 'react-native';
import { Text } from '../ui/Text';
import { Swipeable } from 'react-native-gesture-handler';
import { Ionicons } from '@expo/vector-icons';
import { useAppTheme, spacing, MIN_TAP_TARGET } from '../../theme';
import type { PantryItemRecord } from '../../lib/db/rows';
import { expiryLabel, expiryStatus, itemAmount, plusOneQuantity } from '../../lib/pantry-view';

interface PantryRowProps {
  item: PantryItemRecord;
  today: string;
  selected: boolean;
  onOpen: (item: PantryItemRecord) => void;
  onPlusOne: (item: PantryItemRecord) => void;
  onUsedUp: (item: PantryItemRecord) => void;
  /** Asks for confirmation before deleting. */
  onDelete: (item: PantryItemRecord) => void;
}

/**
 * One pantry item: tap to edit, +1 and Used up buttons (44pt), swipe to delete
 * (with a confirmation). Expired items are highlighted red, items expiring
 * within the window amber.
 */
function PantryRowComponent({ item, today, selected, onOpen, onPlusOne, onUsedUp, onDelete }: PantryRowProps) {
  const { accent, colors } = useAppTheme();
  const swipeRef = useRef<Swipeable>(null);
  const status = expiryStatus(item.expires_on, today);
  const amount = itemAmount(item);
  const canPlusOne = plusOneQuantity(item) !== null;

  const background =
    status === 'expired' ? colors.dangerLight : status === 'soon' || status === 'today' ? colors.warningLight : colors.surface;
  // Only pairs the contrast test guarantees in every theme: textPrimary and dangerText on the
  // tinted rows (textSecondary and the accent fall below 4.5 on dangerLight and warningLight).
  const expiryColor = status === 'expired' ? colors.dangerText : colors.textPrimary;
  const label = expiryLabel(item.expires_on, today);

  const renderRight = useCallback(
    () => (
      <TouchableOpacity
        style={[styles.deleteAction, { backgroundColor: colors.danger }]}
        onPress={() => {
          swipeRef.current?.close();
          onDelete(item);
        }}
        accessibilityRole="button"
        accessibilityLabel={`Delete ${item.name}`}
      >
        <Text style={[styles.deleteText, { color: colors.textOnDanger }]}>Delete</Text>
      </TouchableOpacity>
    ),
    [colors.danger, colors.textOnDanger, item, onDelete]
  );

  return (
    <Swipeable ref={swipeRef} renderRightActions={renderRight} overshootRight={false}>
      <View
        style={[
          styles.row,
          { backgroundColor: background, borderColor: selected ? accent : colors.border },
          selected && styles.selected,
        ]}
      >
        <TouchableOpacity
          style={styles.body}
          onPress={() => onOpen(item)}
          accessibilityRole="button"
          accessibilityLabel={`Edit ${item.name}${amount ? `, ${amount}` : ''}${label ? `, ${label}` : ''}${item.is_staple ? ', staple' : ''}`}
          accessibilityState={{ selected }}
        >
          <View style={styles.titleRow}>
            <Text style={[styles.name, { color: colors.textPrimary }]} numberOfLines={1}>
              {item.name}
            </Text>
            {item.is_staple ? (
              <Ionicons name="star" size={14} color={status === 'expired' ? colors.dangerText : colors.goldText} style={styles.star} />
            ) : null}
          </View>
          {amount ? <Text style={[styles.meta, { color: colors.textPrimary }]}>{amount}</Text> : null}
          {label ? (
            <Text style={[styles.meta, { color: expiryColor }, status === 'expired' && styles.bold]}>{label}</Text>
          ) : null}
        </TouchableOpacity>
        <TouchableOpacity
          style={[styles.action, !canPlusOne && styles.disabled]}
          onPress={() => onPlusOne(item)}
          disabled={!canPlusOne}
          accessibilityRole="button"
          accessibilityLabel={`Add one to ${item.name}`}
          accessibilityState={{ disabled: !canPlusOne }}
        >
          <Text style={[styles.actionText, { color: colors.textPrimary }]}>+1</Text>
        </TouchableOpacity>
        <TouchableOpacity
          style={styles.action}
          onPress={() => onUsedUp(item)}
          accessibilityRole="button"
          accessibilityLabel={`${item.name}: used up`}
        >
          <Ionicons name="checkmark-done" size={22} color={colors.textPrimary} />
        </TouchableOpacity>
      </View>
    </Swipeable>
  );
}

/** Memoised: the list can be long and a keystroke in the search box must not re-render every row. */
export const PantryRow = React.memo(PantryRowComponent);

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    borderWidth: 1,
    borderRadius: 12,
    marginBottom: spacing.sm,
    paddingLeft: spacing.md,
    minHeight: MIN_TAP_TARGET + spacing.md,
  },
  selected: { borderWidth: 2 },
  body: { flex: 1, minHeight: MIN_TAP_TARGET, justifyContent: 'center', paddingVertical: spacing.sm },
  titleRow: { flexDirection: 'row', alignItems: 'center' },
  name: { fontSize: 16, fontWeight: '600', flexShrink: 1 },
  star: { marginLeft: spacing.xs },
  meta: { fontSize: 13, marginTop: 2 },
  bold: { fontWeight: '700' },
  action: { width: MIN_TAP_TARGET, minHeight: MIN_TAP_TARGET, justifyContent: 'center', alignItems: 'center' },
  actionText: { fontSize: 16, fontWeight: '700' },
  disabled: { opacity: 0.35 },
  deleteAction: {
    width: 88,
    marginBottom: spacing.sm,
    borderRadius: 12,
    justifyContent: 'center',
    alignItems: 'center',
  },
  deleteText: { fontSize: 15, fontWeight: '600' },
});
