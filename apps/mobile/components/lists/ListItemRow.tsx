import React, { useRef } from 'react';
import { View, Text, TouchableOpacity, StyleSheet } from 'react-native';
import { Swipeable } from 'react-native-gesture-handler';
import { useToggleItem, useDeleteItem } from '../../hooks/mutations/useListMutations';
import type { ListItem } from '../../../../src/types/database';

interface ListItemRowProps {
  item: ListItem;
  listId: string;
  onMoveUp?: () => void;
  onMoveDown?: () => void;
  isFirst?: boolean;
  isLast?: boolean;
}

export function ListItemRow({ item, listId, onMoveUp, onMoveDown, isFirst, isLast }: ListItemRowProps) {
  const toggleItem = useToggleItem();
  const deleteItem = useDeleteItem();
  const swipeableRef = useRef<Swipeable>(null);

  const handleToggle = () => {
    toggleItem.mutate({ itemId: item.id, checked: !item.checked, listId });
  };

  const handleDelete = () => {
    deleteItem.mutate({ itemId: item.id, listId });
    swipeableRef.current?.close();
  };

  const renderLeftActions = () => (
    <TouchableOpacity
      style={styles.deleteAction}
      onPress={handleDelete}
      accessibilityRole="button"
      accessibilityLabel="Delete item"
    >
      <Text style={styles.deleteActionText}>Delete</Text>
    </TouchableOpacity>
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
          <View style={[styles.checkboxInner, item.checked && styles.checkboxChecked]}>
            {item.checked && <Text style={styles.checkmark}>{'v'}</Text>}
          </View>
        </TouchableOpacity>

        <Text style={[styles.text, item.checked && styles.textChecked]} numberOfLines={2}>
          {item.text}
        </Text>

        <View style={styles.reorderButtons}>
          {!isFirst && onMoveUp && (
            <TouchableOpacity
              onPress={onMoveUp}
              style={styles.reorderButton}
              accessibilityRole="button"
              accessibilityLabel="Move up"
            >
              <Text style={styles.reorderText}>^</Text>
            </TouchableOpacity>
          )}
          {!isLast && onMoveDown && (
            <TouchableOpacity
              onPress={onMoveDown}
              style={styles.reorderButton}
              accessibilityRole="button"
              accessibilityLabel="Move down"
            >
              <Text style={styles.reorderText}>v</Text>
            </TouchableOpacity>
          )}
        </View>
      </View>
    </Swipeable>
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 10,
    paddingHorizontal: 16,
    backgroundColor: '#FFF',
    borderBottomWidth: 1,
    borderBottomColor: '#F0F0F0',
    minHeight: 48,
  },
  checkbox: {
    width: 44,
    height: 44,
    justifyContent: 'center',
    alignItems: 'center',
  },
  checkboxInner: {
    width: 22,
    height: 22,
    borderRadius: 6,
    borderWidth: 2,
    borderColor: '#CCC',
    justifyContent: 'center',
    alignItems: 'center',
  },
  checkboxChecked: {
    backgroundColor: '#3B82F6',
    borderColor: '#3B82F6',
  },
  checkmark: {
    color: '#FFF',
    fontSize: 14,
    fontWeight: '700',
  },
  text: {
    flex: 1,
    fontSize: 16,
    color: '#1A1A1A',
    marginLeft: 4,
  },
  textChecked: {
    textDecorationLine: 'line-through',
    color: '#AAA',
  },
  reorderButtons: {
    flexDirection: 'column',
    marginLeft: 8,
  },
  reorderButton: {
    width: 32,
    height: 22,
    justifyContent: 'center',
    alignItems: 'center',
  },
  reorderText: {
    fontSize: 14,
    color: '#999',
  },
  deleteAction: {
    backgroundColor: '#FF3B30',
    justifyContent: 'center',
    alignItems: 'center',
    width: 80,
  },
  deleteActionText: {
    color: '#FFF',
    fontWeight: '600',
    fontSize: 14,
  },
});
