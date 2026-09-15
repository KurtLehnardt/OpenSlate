import React, { useCallback, useState } from 'react';
import {
  View,
  Text,
  FlatList,
  TouchableOpacity,
  StyleSheet,
  RefreshControl,
  TextInput,
  Modal,
  Platform,
} from 'react-native';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import { useListsQuery, type ListWithItems } from '../../../hooks/queries/useListsQuery';
import { useCreateList } from '../../../hooks/mutations/useListMutations';
import { ListCard } from '../../../components/lists/ListCard';
import { useTheme } from '../../../contexts/ThemeContext';

const TAB_BAR_HEIGHT = 49;

export default function ListsScreen() {
  const { data: lists, isLoading, refetch } = useListsQuery();
  const createList = useCreateList();
  const { accent } = useTheme();
  const [showNewList, setShowNewList] = useState(false);
  const [newListName, setNewListName] = useState('');
  const insets = useSafeAreaInsets();
  // On iOS the tab bar is absolutely positioned, so FAB must sit above it
  const fabBottom = Platform.OS === 'ios' ? TAB_BAR_HEIGHT + insets.bottom + 16 : 24;

  const handleCreateList = async () => {
    if (!newListName.trim()) return;
    await createList.mutateAsync(newListName.trim());
    setNewListName('');
    setShowNewList(false);
  };

  const renderItem = useCallback(
    ({ item }: { item: ListWithItems }) => <ListCard list={item} />,
    []
  );

  const renderEmpty = () => (
    <View style={styles.empty}>
      <Text style={styles.emptyText}>No lists yet</Text>
      <Text style={styles.emptySubtext}>Tap + to create your first list</Text>
    </View>
  );

  return (
    <SafeAreaView style={{flex: 1}} edges={['top']}>
    <View style={styles.container}>
      <FlatList
        data={lists ?? []}
        renderItem={renderItem}
        keyExtractor={(item) => item.id}
        contentContainerStyle={(lists ?? []).length === 0 ? styles.emptyContainer : styles.listContent}
        ListEmptyComponent={isLoading ? null : renderEmpty}
        refreshControl={<RefreshControl refreshing={isLoading} onRefresh={refetch} />}
      />

      {/* FAB */}
      <TouchableOpacity
        style={[styles.fab, { bottom: fabBottom, backgroundColor: accent }]}
        onPress={() => setShowNewList(true)}
        accessibilityRole="button"
        accessibilityLabel="Create new list"
      >
        <Text style={styles.fabText}>+</Text>
      </TouchableOpacity>

      {/* New list modal */}
      <Modal visible={showNewList} transparent animationType="fade" onRequestClose={() => setShowNewList(false)}>
        <View style={styles.modalOverlay}>
          <View style={styles.modalContent}>
            <Text style={styles.modalTitle}>New List</Text>
            <TextInput
              style={styles.modalInput}
              value={newListName}
              onChangeText={setNewListName}
              placeholder="List name"
              accessibilityLabel="List name"
              autoFocus
              onSubmitEditing={handleCreateList}
            />
            <View style={styles.modalButtons}>
              <TouchableOpacity
                style={styles.modalButton}
                onPress={() => {
                  setShowNewList(false);
                  setNewListName('');
                }}
                accessibilityRole="button"
                accessibilityLabel="Cancel"
              >
                <Text style={styles.modalButtonCancel}>Cancel</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={[styles.modalButton, styles.modalButtonPrimary, { backgroundColor: accent }]}
                onPress={handleCreateList}
                accessibilityRole="button"
                accessibilityLabel="Create list"
                disabled={!newListName.trim()}
              >
                <Text style={styles.modalButtonPrimaryText}>Create</Text>
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>
    </View>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#F8F9FA',
  },
  listContent: {
    paddingVertical: 8,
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
  fab: {
    position: 'absolute',
    right: 20,
    bottom: 24, // overridden inline with fabBottom
    width: 56,
    height: 56,
    borderRadius: 28,
    backgroundColor: '#3B82F6',
    justifyContent: 'center',
    alignItems: 'center',
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 3 },
    shadowOpacity: 0.25,
    shadowRadius: 5,
    elevation: 6,
    zIndex: 10,
  },
  fabText: {
    fontSize: 28,
    color: '#FFF',
    fontWeight: '300',
    marginTop: -2,
  },
  modalOverlay: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.4)',
    justifyContent: 'center',
    alignItems: 'center',
  },
  modalContent: {
    backgroundColor: '#FFF',
    borderRadius: 16,
    padding: 24,
    width: '85%',
    maxWidth: 400,
  },
  modalTitle: {
    fontSize: 18,
    fontWeight: '600',
    color: '#1A1A1A',
    marginBottom: 16,
  },
  modalInput: {
    backgroundColor: '#F8F9FA',
    borderRadius: 10,
    paddingHorizontal: 14,
    paddingVertical: 12,
    fontSize: 16,
    borderWidth: 1,
    borderColor: '#E0E0E0',
    minHeight: 44,
  },
  modalButtons: {
    flexDirection: 'row',
    justifyContent: 'flex-end',
    marginTop: 20,
    gap: 12,
  },
  modalButton: {
    paddingHorizontal: 20,
    paddingVertical: 10,
    borderRadius: 10,
    minHeight: 44,
    justifyContent: 'center',
  },
  modalButtonCancel: {
    fontSize: 16,
    color: '#666',
  },
  modalButtonPrimary: {
    backgroundColor: '#3B82F6',
  },
  modalButtonPrimaryText: {
    fontSize: 16,
    fontWeight: '600',
    color: '#FFF',
  },
});
