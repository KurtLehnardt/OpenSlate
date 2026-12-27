import React, { useRef, useCallback, useMemo } from 'react';
import { View, TouchableOpacity, StyleSheet } from 'react-native';
import { Text, useTextSize } from '../ui/Text';
import { Swipeable } from 'react-native-gesture-handler';
import { Ionicons } from '@expo/vector-icons';
import { useToggleItem, useDeleteItem } from '../../hooks/mutations/useListMutations';
import { useAppTheme, MIN_TAP_TARGET, type Palette } from '../../theme';
import type { ListItemRecord as ListItem } from '../../lib/db/rows';

interface ListItemRowProps {
  item: ListItem;
  listId: string;
  /** Row position, passed back to `onMove` so the parent can keep one stable callback. */
  index: number;
  onMove?: (index: number, direction: 'up' | 'down') => void;
  isFirst?: boolean;
  isLast?: boolean;
  /**
   * In a list with sections (#250): one button in place of the two arrows, for
   * everything that moves the item. Must be referentially stable, like `onMove`.
   */
  onMore?: (itemId: string) => void;
}

function ListItemRowComponent({ item, listId, index, onMove, isFirst, isLast, onMore }: ListItemRowProps) {
  const toggleItem = useToggleItem();
  const deleteItem = useDeleteItem();
  const { accent, colors } = useAppTheme();
  const { roomy } = useTextSize();
  const styles = useMemo(() => roomy(makeStyles(colors), ['row']), [colors, roomy]);
  const swipeableRef = useRef<Swipeable>(null);

  const handleToggle = useCallback(() => {
    toggleItem.mutate({ itemId: item.id, checked: !item.checked, listId });
  }, [toggleItem, item.id, item.checked, listId]);

  const handleDelete = useCallback(() => {
    deleteItem.mutate({ itemId: item.id, listId });
    swipeableRef.current?.close();
  }, [deleteItem, item.id, listId]);

  const renderLeftActions = useCallback(
    () => (
      <TouchableOpacity
        style={styles.deleteAction}
        onPress={handleDelete}
        accessibilityRole="button"
        accessibilityLabel="Delete item"
      >
        <Text style={styles.deleteActionText}>Delete</Text>
      </TouchableOpacity>
    ),
    [handleDelete, styles]
  );

  return (
    <Swipeable ref={swipeableRef} renderLeftActions={renderLeftActions}>
      <View style={styles.row}>
        <TouchableOpacity
          style={styles.checkbox}
          onPress={handleToggle}
          accessibilityRole="checkbox"
          accessibilityState={{ checked: item.checked }}
          accessibilityLabel={`${item.text}, ${item.checked ? 'checked' : 'unchecked'}`}
        >
          <View
            style={[
              styles.checkboxInner,
              item.checked && { backgroundColor: accent, borderColor: accent },
            ]}
          >
            {item.checked && <Ionicons name="checkmark" size={14} color={colors.textOnAccent} />}
          </View>
        </TouchableOpacity>

        <Text style={[styles.text, item.checked && styles.textChecked]} numberOfLines={2}>
          {item.text}
        </Text>

        <View style={styles.reorderButtons}>
          {onMore && (
            <TouchableOpacity
              onPress={() => onMore(item.id)}
              style={styles.reorderButton}
              accessibilityRole="button"
              accessibilityLabel={`Move ${item.text}`}
              accessibilityHint="Move it to a section, or up or down"
            >
              <Ionicons name="ellipsis-horizontal" size={20} color={colors.textSecondary} />
            </TouchableOpacity>
          )}
          {!isFirst && onMove && (
            <TouchableOpacity
              onPress={() => onMove(index, 'up')}
              style={styles.reorderButton}
              accessibilityRole="button"
              accessibilityLabel="Move up"
            >
              <Ionicons name="chevron-up" size={16} color={colors.textTertiary} />
            </TouchableOpacity>
          )}
          {!isLast && onMove && (
            <TouchableOpacity
              onPress={() => onMove(index, 'down')}
              style={styles.reorderButton}
              accessibilityRole="button"
              accessibilityLabel="Move down"
            >
              <Ionicons name="chevron-down" size={16} color={colors.textTertiary} />
            </TouchableOpacity>
          )}
        </View>
      </View>
    </Swipeable>
  );
}

/** Memoised so a keystroke in the list's "add item" field doesn't re-render every row. */
export const ListItemRow = React.memo(ListItemRowComponent);

const makeStyles = (colors: Palette) => StyleSheet.create({
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 10,
    paddingHorizontal: 16,
    backgroundColor: colors.surface,
    borderBottomWidth: 1,
    borderBottomColor: colors.borderLight,
    minHeight: 48,
  },
  checkbox: {
    width: MIN_TAP_TARGET,
    height: MIN_TAP_TARGET,
    justifyContent: 'center',
    alignItems: 'center',
  },
  checkboxInner: {
    width: 22,
    height: 22,
    borderRadius: 6,
    borderWidth: 2,
    borderColor: colors.borderInput,
    justifyContent: 'center',
    alignItems: 'center',
  },
  text: {
    flex: 1,
    fontSize: 16,
    color: colors.textPrimary,
    marginLeft: 4,
  },
  textChecked: {
    textDecorationLine: 'line-through',
    color: colors.textTertiary,
  },
  reorderButtons: {
    flexDirection: 'row',
    marginLeft: 8,
  },
  reorderButton: {
    // Was 32x22 — below the 44pt minimum, and stacked vertically the two
    // arrows were nearly impossible to hit apart.
    width: MIN_TAP_TARGET,
    height: MIN_TAP_TARGET,
    justifyContent: 'center',
    alignItems: 'center',
  },
  deleteAction: {
    backgroundColor: colors.danger,
    justifyContent: 'center',
    alignItems: 'center',
    width: 80,
  },
  deleteActionText: {
    color: colors.textOnDanger,
    fontWeight: '600',
    fontSize: 14,
  },
});
