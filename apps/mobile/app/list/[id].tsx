import React, { useState, useCallback } from 'react';
import {
  View,
  Text,
  FlatList,
  TextInput,
  TouchableOpacity,
  StyleSheet,
  Alert,
  RefreshControl,
  Platform,
} from 'react-native';
import { useLocalSearchParams, useRouter, Stack } from 'expo-router';
import { useListDetailQuery } from '../../hooks/queries/useListsQuery';
import {
  useAddItem,
  useDeleteList,
  useUpdateList,
  useReorderItems,
} from '../../hooks/mutations/useListMutations';
import { ListItemRow } from '../../components/lists/ListItemRow';
import { useAppTheme } from '../../theme';
import type { ListItem } from '@skylite/shared';

export default function ListDetailScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const router = useRouter();
  const { accent } = useAppTheme();
  const { data: list, isLoading, refetch } = useListDetailQuery(id);
  const addItem = useAddItem();
  const deleteList = useDeleteList();
  const updateList = useUpdateList();
  const reorderItems = useReorderItems();

  const [newItemText, setNewItemText] = useState('');
  const [editingName, setEditingName] = useState(false);
  const [listName, setListName] = useState('');

  const handleAddItem = async () => {
    if (!newItemText.trim() || !id) return;
    const nextOrder = (list?.items.length ?? 0) + 1;
    await addItem.mutateAsync({ listId: id, text: newItemText.trim(), sortOrder: nextOrder });
    setNewItemText('');
  };

  const handleDeleteList = () => {
    Alert.alert('Delete List', `Are you sure you want to delete "${list?.name}"?`, [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Delete',
        style: 'destructive',
        onPress: async () => {
          if (id) {
            await deleteList.mutateAsync(id);
            router.back();
          }
        },
      },
    ]);
  };

  const handleEditName = () => {
    setListName(list?.name ?? '');
    setEditingName(true);
  };

  const handleSaveName = async () => {
    if (!listName.trim() || !id) return;
    await updateList.mutateAsync({ id, name: listName.trim() });
    setEditingName(false);
  };

  const handleMoveItem = useCallback(
    (index: number, direction: 'up' | 'down') => {
      if (!list || !id) return;
      const items = [...list.items];
      const targetIndex = direction === 'up' ? index - 1 : index + 1;
      if (targetIndex < 0 || targetIndex >= items.length) return;

      // Swap
      [items[index], items[targetIndex]] = [items[targetIndex], items[index]];
      const reordered = items.map((item, i) => ({ id: item.id, sort_order: i }));
      reorderItems.mutate({ items: reordered, listId: id });
    },
    [list, id, reorderItems]
  );

  // `onMove` must stay referentially stable or React.memo on ListItemRow is a
  // no-op — the previous inline `onMoveUp`/`onMoveDown` arrows changed every render.
  const renderItem = useCallback(
    ({ item, index }: { item: ListItem; index: number }) => (
      <ListItemRow
        item={item}
        listId={id!}
        index={index}
        isFirst={index === 0}
        isLast={index === (list?.items.length ?? 0) - 1}
        onMove={handleMoveItem}
      />
    ),
    [id, list?.items.length, handleMoveItem]
  );

  return (
    <View style={styles.container}>
      <Stack.Screen
        options={{
          headerTitle: () =>
            editingName ? (
              <TextInput
                style={[styles.headerInput, { borderBottomColor: accent }]}
                value={listName}
                onChangeText={setListName}
                onSubmitEditing={handleSaveName}
                onBlur={handleSaveName}
                autoFocus
                accessibilityLabel="Edit list name"
              />
            ) : (
              <TouchableOpacity
                onPress={handleEditName}
                accessibilityRole="button"
                accessibilityLabel={`List name: ${list?.name}. Tap to edit`}
              >
                <Text style={styles.headerTitle}>{list?.name ?? 'List'}</Text>
              </TouchableOpacity>
            ),
          headerRight: () => (
            <TouchableOpacity
              onPress={handleDeleteList}
              style={styles.deleteButton}
              accessibilityRole="button"
              accessibilityLabel="Delete list"
            >
              <Text style={styles.deleteButtonText}>Delete</Text>
            </TouchableOpacity>
          ),
        }}
      />

      <FlatList
        data={list?.items ?? []}
        renderItem={renderItem}
        keyExtractor={(item) => item.id}
        contentContainerStyle={(list?.items ?? []).length === 0 ? styles.emptyContainer : undefined}
        ListEmptyComponent={
          isLoading ? null : (
            <View style={styles.empty}>
              <Text style={styles.emptyText}>No items</Text>
              <Text style={styles.emptySubtext}>Add an item below</Text>
            </View>
          )
        }
        refreshControl={<RefreshControl refreshing={isLoading} onRefresh={refetch} />}
      />

      {/* Add item input */}
      <View style={styles.addBar}>
        <TextInput
          style={styles.addInput}
          value={newItemText}
          onChangeText={setNewItemText}
          placeholder="Add item..."
          accessibilityLabel="Add item to list"
          onSubmitEditing={handleAddItem}
          returnKeyType="done"
        />
        <TouchableOpacity
          style={[styles.addButton, { backgroundColor: accent }, !newItemText.trim() && styles.addButtonDisabled]}
          onPress={handleAddItem}
          accessibilityRole="button"
          accessibilityLabel="Add item"
          disabled={!newItemText.trim()}
        >
          <Text style={styles.addButtonText}>Add</Text>
        </TouchableOpacity>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#F8F9FA',
  },
  headerTitle: {
    fontSize: 17,
    fontWeight: '600',
    color: '#1A1A1A',
  },
  headerInput: {
    fontSize: 17,
    fontWeight: '600',
    color: '#1A1A1A',
    borderBottomWidth: 1,
    paddingVertical: 2,
    minWidth: 150,
    textAlign: 'center',
  },
  deleteButton: {
    paddingHorizontal: 12,
    paddingVertical: 6,
    minHeight: 44,
    justifyContent: 'center',
  },
  deleteButtonText: {
    fontSize: 15,
    color: '#FF3B30',
    fontWeight: '500',
  },
  emptyContainer: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
  },
  empty: {
    alignItems: 'center',
    padding: 32,
  },
  emptyText: {
    fontSize: 18,
    fontWeight: '600',
    color: '#999',
  },
  emptySubtext: {
    fontSize: 14,
    color: '#BBB',
    marginTop: 4,
  },
  addBar: {
    flexDirection: 'row',
    padding: 12,
    backgroundColor: '#FFF',
    borderTopWidth: 1,
    borderTopColor: '#E0E0E0',
    paddingBottom: Platform.OS === 'ios' ? 28 : 12,
  },
  addInput: {
    flex: 1,
    backgroundColor: '#F0F0F0',
    borderRadius: 10,
    paddingHorizontal: 14,
    paddingVertical: 10,
    fontSize: 16,
    minHeight: 44,
    marginRight: 8,
  },
  addButton: {
    borderRadius: 10,
    paddingHorizontal: 20,
    justifyContent: 'center',
    minHeight: 44,
  },
  addButtonDisabled: {
    opacity: 0.45,
  },
  addButtonText: {
    color: '#FFF',
    fontWeight: '600',
    fontSize: 16,
  },
});
